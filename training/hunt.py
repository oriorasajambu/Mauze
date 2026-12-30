"""Train the network that picks where a `mauze-ai-v4` mouse explores next.

    npm run mazes -- --prefix train-hunt --size small --count 6000      # and medium 4000, big 1000
    npm run mazes -- --prefix validation-hunt --size small --count 1000 # and medium 400, big 120, massive 30
    python training/hunt.py --name trial

No teacher knows the best opening, so the training finds out by trying. It stops a game at some of its choices, sends
the mouse through several of the openings, lets the current network finish the maze each time, and counts every step up
to the walk back. The network then learns to give the cheaper openings the lower scores. The better mouse plays the next
round.

The score starts as flood fill's own, and the network only adds to it. Without that base, a trial learned to run back and
forth between far openings. The saved file holds one plain network: `merge` builds the base into it.

Every round is saved to `training/runs/<name>-<round>.safetensors`. `<name>.safetensors` is the best one so far on the
validation mazes. A run that was stopped goes on where it left off.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import torch
from numba import njit, prange, set_num_threads
from safetensors.numpy import load_file, save_file
from torch import nn

import hunt_env as env

CONTRACT = "mauze-ai-v4"
MAZES = Path(__file__).parent / "mazes"
RUNS = Path(__file__).parent / "runs"
TRAIN_MAZES = {"small": 6000, "medium": 4000, "big": 200}  # per round
CHOICES_PER_MAZE = {"small": 6, "medium": 8, "big": 8}
VALIDATION_SIZES = ("small", "medium", "big", "massive")
OPENINGS_TRIED = 6
ROUNDS_KEPT = 8  # Older choices were finished by a worse mouse, but more of them settle the noise.


# --- Trying openings --------------------------------------------------------------------------


@njit(cache=True)
def _is_among(values, count, value):
    for i in range(count):
        if values[i] == value:
            return True
    return False


@njit(cache=True)
def _openings_to_try(table, game, scratch, worth, count, chosen, tried):
    """The network's choice, flood fill's, the nearest opening, and random ones after that."""
    nearest = 0
    for i in range(count):
        if scratch[4, worth[i] >> 2] < scratch[4, worth[nearest] >> 2]:
            nearest = i
    used = 0
    for candidate in (chosen, env.choose_by_flood_fill(table, game, scratch, worth, count), nearest):
        if not _is_among(tried, used, candidate):
            tried[used] = candidate
            used += 1
    while used < min(count, tried.shape[0]):
        candidate = np.random.randint(count)
        if not _is_among(tried, used, candidate):
            tried[used] = candidate
            used += 1
    return used


@njit(cache=True)
def _try_choices(maze, width, start, exit_, weights, sizes, seed, features_out, costs_out):
    """Fill one row per sampled choice. Returns how many choices were sampled."""
    np.random.seed(seed)
    total = maze.shape[0]
    scratch, tried_scratch = env.new_scratch(total), env.new_scratch(total)
    worth, tried_worth = np.empty(total, dtype=np.int32), np.empty(total, dtype=np.int32)
    features = np.empty((total, env.FEATURES), dtype=np.float32)
    tried_features = np.empty_like(features)
    tried = np.empty(costs_out.shape[1], dtype=np.int64)
    picked = np.empty(0, dtype=np.int64)
    choices = sampled = 0
    for is_sampling in (False, True):  # The first game only counts the choices.
        if is_sampling:
            picked = np.random.permutation(choices)[: costs_out.shape[0]]
        choices = 0
        table, game = env.new_game(maze, width, start, exit_, scratch)
        while True:
            count = env.openings_worth_trying(table, game, scratch, worth)
            if count == 0:
                break
            choice = 0
            if count > 1:
                env.describe(table, game, scratch, worth, count, features)
                if weights.shape[0] == 0:
                    choice = env.choose_by_flood_fill(table, game, scratch, worth, count)
                else:
                    choice = env.choose_by_score(features, count, weights, sizes)
                if is_sampling and _is_among(picked, picked.shape[0], choices):
                    used = _openings_to_try(table, game, scratch, worth, count, choice, tried)
                    for i in range(used):
                        tried_table, tried_game = table.copy(), game.copy()
                        tried_scratch[4] = scratch[4]
                        env.walk_through(maze, tried_table, tried_game, tried_scratch, worth[tried[i]])
                        steps = env.finish(
                            maze, tried_table, tried_game, tried_scratch, weights, sizes, tried_worth, tried_features
                        )
                        features_out[sampled, i] = features[tried[i]]
                        costs_out[sampled, i] = steps - game[env.STEPS]
                    sampled += 1
                choices += 1
            env.walk_through(maze, table, game, scratch, worth[choice])
    return sampled


@njit(parallel=True, cache=True)
def _try_mazes(walls, width, starts, exits, weights, sizes, seeds, features_out, costs_out, sampled):
    for m in prange(walls.shape[0]):
        sampled[m] = _try_choices(
            walls[m], width, starts[m], exits[m], weights, sizes, seeds[m], features_out[m], costs_out[m]
        )


@njit(parallel=True, cache=True)
def _play_mazes(walls, width, starts, exits, weights, sizes, steps):
    for m in prange(walls.shape[0]):
        explored, walked_back, fast_run = env.play(walls[m], width, starts[m], exits[m], weights, sizes)
        steps[m, 0], steps[m, 1], steps[m, 2] = explored, walked_back, fast_run


class Mazes:
    """All mazes of one file, as arrays"""

    def __init__(self, name: str):
        mazes = env.read_mazes(MAZES / f"{name}.bin")
        self.width = mazes[0].width
        self.walls = np.stack([maze.walls for maze in mazes])
        self.starts = np.array([maze.start for maze in mazes])
        self.exits = np.array([maze.exit for maze in mazes])
        self.shortest = np.array([maze.shortest for maze in mazes])

    def play(self, policy) -> np.ndarray:
        """Steps explored, steps walked back and steps of the fast run, for each maze"""
        steps = np.zeros((len(self.walls), 3), dtype=np.int64)
        _play_mazes(self.walls, self.width, self.starts, self.exits, *policy, steps)
        if (steps[:, 2] != self.shortest).any():
            raise SystemExit("A fast run was not the shortest route.")
        return steps

    def search_steps(self, policy) -> np.ndarray:
        return self.play(policy)[:, :2].sum(axis=1)

    def try_openings(self, policy, count: int, choices_per_maze: int, rng: np.random.Generator):
        """Features and costs of sampled choices. A cost is NaN where there were fewer openings."""
        picked = rng.permutation(len(self.walls))[:count]
        shape = (len(picked), choices_per_maze, OPENINGS_TRIED)
        features = np.zeros((*shape, env.FEATURES), dtype=np.float32)
        costs = np.full(shape, np.nan, dtype=np.float32)
        sampled = np.zeros(len(picked), dtype=np.int64)
        seeds = rng.integers(1 << 31, size=len(picked))
        _try_mazes(
            self.walls[picked], self.width, self.starts[picked], self.exits[picked], *policy, seeds, features, costs, sampled
        )
        is_sampled = np.arange(choices_per_maze) < sampled[:, None]
        return features[is_sampled], costs[is_sampled]


# --- The network ------------------------------------------------------------------------------


def flood_fill_base(features: torch.Tensor) -> torch.Tensor:
    """Steps to the opening plus hopeful steps on to the exit. The first count for a touch more, to settle ties."""
    return 1.001 * features[..., 0] + features[..., 1]


def new_network(hidden: tuple[int, ...]) -> nn.Sequential:
    layers: list[nn.Module] = []
    for inputs, outputs in zip((env.FEATURES, *hidden), (*hidden, 1)):
        layers += [nn.Linear(inputs, outputs), nn.ReLU()]
    network = nn.Sequential(*layers[:-1])
    nn.init.zeros_(network[-1].weight)
    nn.init.zeros_(network[-1].bias)
    return network


def merge(network: nn.Sequential) -> list[tuple[np.ndarray, np.ndarray]]:
    """The layers of one network whose score is the base plus `network`'s.

    The base is never negative, so one extra unit per hidden layer carries it through the ReLUs unchanged.
    """
    merged = []
    linear = [layer for layer in network if isinstance(layer, nn.Linear)]
    for i, layer in enumerate(linear):
        weight, bias = (tensor.detach().numpy().astype(np.float32) for tensor in (layer.weight, layer.bias))
        is_first, is_last = i == 0, i == len(linear) - 1
        rows, columns = weight.shape
        wider = np.zeros((rows + (not is_last), columns + (not is_first)), dtype=np.float32)
        wider[:rows, :columns] = weight
        carry = 0 if is_last else rows
        if is_first:
            wider[carry, :2] = (1.001, 1)
        else:
            wider[carry, columns] = 1
        merged.append((wider, bias if is_last else np.append(bias, np.float32(0))))
    return merged


def to_policy(layers) -> tuple[np.ndarray, np.ndarray]:
    """The layers as the two arrays that `hunt_env.score` reads"""
    sizes = [layers[0][0].shape[1], *(len(bias) for _, bias in layers)]
    flat = [part for weight, bias in layers for part in (weight.T.ravel(), bias)]
    return np.concatenate(flat).astype(np.float32), np.array(sizes)


def save_layers(layers, path: Path, codename: str = "trial") -> None:
    tensors = {}
    for i, (weight, bias) in enumerate(layers):
        tensors[f"net.{i * 2}.weight"], tensors[f"net.{i * 2}.bias"] = weight, bias
    save_file(tensors, path, metadata={"contract": CONTRACT, "activation": "relu", "codename": codename})


def load_layers(path: Path):
    tensors = load_file(path)
    names = sorted((name for name in tensors if name.endswith(".weight")), key=lambda name: int(name.split(".")[1]))
    return [(tensors[name], tensors[name.replace("weight", "bias")]) for name in names]


def fit(network: nn.Sequential, features, costs, epochs: int, temperature: float, rate: float) -> dict:
    """Lower the expected extra steps of a mouse that follows the scores only loosely.

    What a choice cost says little by itself, because it hangs on walls the mouse could not know. At a low `temperature`
    or with more `epochs` the network learns those accidents by heart and plays worse.
    """
    features, costs = torch.from_numpy(features), torch.from_numpy(costs)
    is_tried = ~torch.isnan(costs)
    cheapest = torch.where(is_tried, costs, torch.inf).min(dim=1, keepdim=True).values
    extra = torch.where(is_tried, costs - cheapest, 0.0)
    held_out = len(features) // 20
    order = torch.randperm(len(features))
    validation, train = order[:held_out], order[held_out:]

    def scores(rows):
        batch = features[rows]
        return torch.where(is_tried[rows], flood_fill_base(batch) + network(batch).squeeze(-1), torch.inf)

    batch_size = 1024
    steps = epochs * (len(train) // batch_size)
    optimizer = torch.optim.AdamW(network.parameters(), rate, weight_decay=1e-4)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, rate, total_steps=steps)
    for _ in range(epochs):
        shuffled = train[torch.randperm(len(train))]
        for i in range(len(train) // batch_size):
            rows = shuffled[i * batch_size : (i + 1) * batch_size]
            chance = torch.softmax(-scores(rows) / temperature, dim=1)
            loss = (chance * extra[rows]).sum(dim=1).mean()
            optimizer.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(network.parameters(), 1.0)
            optimizer.step()
            schedule.step()
    with torch.no_grad():
        rows = validation
        taken = extra[rows].gather(1, scores(rows).argmin(dim=1, keepdim=True)).mean()
        return {"before": extra[rows, 0].mean().item(), "after": taken.item()}


# --- The rounds -------------------------------------------------------------------------------


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--name", default="trial")
    parser.add_argument("--rounds", type=int, default=15)
    parser.add_argument("--codename", default="trial", help="for a model that ships, see training/README.md")
    parser.add_argument("--hidden", type=int, nargs="+", default=[64, 64])
    parser.add_argument("--temperature", type=float, default=3.0)
    parser.add_argument("--rate", type=float, default=1e-3)
    parser.add_argument("--scale", type=float, default=1.0, help="play this share of the mazes, for a quick try")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--threads", type=int, default=torch.get_num_threads())
    args = parser.parse_args()
    set_num_threads(args.threads)
    torch.set_num_threads(args.threads)
    RUNS.mkdir(exist_ok=True)

    train = {size: Mazes(f"train-hunt-{size}") for size in TRAIN_MAZES}
    validation = {size: Mazes(f"validation-hunt-{size}") for size in VALIDATION_SIZES}
    flood = {size: mazes.search_steps(env.FLOOD_FILL) for size, mazes in validation.items()}
    policy, rounds, best = env.FLOOD_FILL, [], 0.0

    checkpoint = RUNS / f"{args.name}.checkpoint.pt"
    first = 0
    if checkpoint.exists():
        saved = torch.load(checkpoint, weights_only=False)
        first, rounds, best = saved["round"] + 1, saved["rounds"], saved["best"]
        policy = to_policy(saved["layers"])

    for number in range(first, args.rounds):
        rng = np.random.default_rng((args.seed, number))
        torch.manual_seed(args.seed * 1000 + number)
        started = time.time()
        gathered = []
        for size, mazes in train.items():
            count = max(4, round(TRAIN_MAZES[size] * args.scale))
            features, costs = mazes.try_openings(policy, count, CHOICES_PER_MAZE[size], rng)
            gathered.append((features, costs / (2 * mazes.width)))
        rounds = [*rounds, tuple(np.concatenate(parts) for parts in zip(*gathered))][-ROUNDS_KEPT:]
        gathering = time.time() - started

        data = tuple(np.concatenate(parts) for parts in zip(*rounds))
        network = new_network(tuple(args.hidden))  # Starting over beats going on: an old network clings to old noise.
        report = fit(network, *data, epochs=10, temperature=args.temperature, rate=args.rate)
        layers = merge(network)
        policy = to_policy(layers)
        fitting = time.time() - started - gathering
        change = {size: mazes.search_steps(policy).mean() / flood[size].mean() - 1 for size, mazes in validation.items()}
        average = float(np.mean(list(change.values())))
        save_layers(layers, RUNS / f"{args.name}-{number}.safetensors", args.codename)
        if average < best:
            best = average
            save_layers(layers, RUNS / f"{args.name}.safetensors", args.codename)
        torch.save({"layers": layers, "round": number, "rounds": rounds, "best": best}, checkpoint)
        described = "  ".join(f"{size} {100 * value:+.2f}%" for size, value in change.items())
        print(
            f"round {number}: {len(data[0])} choices, regret {report['before']:.4f} to {report['after']:.4f}  |  "
            f"{described}  |  average {100 * average:+.2f}% (best {100 * best:+.2f}%)  |  "
            f"{gathering:.0f}s + {fitting:.0f}s + {time.time() - started - gathering - fitting:.0f}s",
            flush=True,
        )


if __name__ == "__main__":
    main()
