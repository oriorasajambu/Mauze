"""Train the network that picks where a `mauze-ai-v5` mouse looks next.

    npm run mazes -- --prefix train-race --size small --count 4000 --routes 5      # and medium 2400, big 400
    npm run mazes -- --prefix validation-race --size small --count 400 --routes 5  # and medium 160, big 60, massive 12
    python training/race.py --name trial

First it evolves a rule, a score that is one weighted sum of the inputs, by whole games: it starts from the close-first
rule and keeps what makes the searches shorter. Then it learns as in `hunt.py`, on top of that rule: it stops a game at some
of its choices, sends the mouse to several of the lookouts, lets the current network finish the maze each time, and takes
the seconds until the mouse is back at the start.
"""

from __future__ import annotations

import argparse
import time
from pathlib import Path

import numpy as np
import torch
from numba import njit, prange, set_num_threads

import race_env as env
from evolve import Evolution
from hunt_env import read_mazes
from scorer import fit, load_layers, merge, new_network, save_layers, to_policy

CONTRACT = "mauze-ai-v5"
# The drive there plus a tenth of the hopeful steps on to the exit, as in `chooseCloseFirst`
CLOSE_FIRST_RULE = np.array([1, 0.1, *[0] * (env.FEATURES - 2)], dtype=np.float32)
# The inputs whose weight can evolve. The first one sets the scale, and these others are the same for all lookouts.
SAME_FOR_ALL = (17, 19, 20, 21, 23)
EVOLVING = [i for i in range(1, env.FEATURES) if i not in SAME_FOR_ALL]
# No rule gives a score as far below zero as this, see `merge`.
LIFT = 8
MAZES = Path(__file__).parent / "mazes"
RUNS = Path(__file__).parent / "runs"
RULE_MAZES = {"small": 1500, "medium": 400, "big": 90}  # per generation
TRAIN_MAZES = {"small": 3000, "medium": 2500, "big": 700}  # per round
CHOICES_PER_MAZE = {"small": 6, "medium": 8, "big": 8}
VALIDATION_SIZES = ("small", "medium", "big", "massive")
LOOKOUTS_TRIED = 6
ROUNDS_KEPT = 12  # Older choices were finished by a worse mouse, but more of them settle the noise.


# --- Trying lookouts --------------------------------------------------------------------------


@njit(cache=True)
def _lookouts_to_try(table, s, places, count, chosen, tried):
    """The network's choice, the close-first rule's, the one it can be at soonest, and random ones after that"""
    used = 0
    for candidate in (chosen, env.choose_close_first(table, s, places, count), 0):
        if not (tried[:used] == candidate).any():
            tried[used] = candidate
            used += 1
    while used < min(count, tried.shape[0]):
        candidate = np.random.randint(count)
        if not (tried[:used] == candidate).any():
            tried[used] = candidate
            used += 1
    return used


@njit(cache=True)
def _try_choices(maze, width, start, exit_, weights, sizes, seed, features_out, costs_out):
    """Fill one row per sampled choice. Returns how many choices were sampled."""
    np.random.seed(seed)
    total = maze.shape[0]
    s, tried_s = env.new_scratch(total, width), env.new_scratch(total, width)
    places, tried_places = np.empty(env.MOST_LOOKOUTS, dtype=np.int64), np.empty(env.MOST_LOOKOUTS, dtype=np.int64)
    features = np.empty((env.MOST_LOOKOUTS, env.FEATURES), dtype=np.float32)
    tried_features = np.empty_like(features)
    tried = np.empty(costs_out.shape[1], dtype=np.int64)
    is_picked = np.zeros(0, dtype=np.bool_)
    choices = sampled = 0
    for is_sampling in (False, True):  # The first game only counts the choices.
        if is_sampling:
            is_picked = np.zeros(choices, dtype=np.bool_)
            is_picked[np.random.permutation(choices)[: costs_out.shape[0]]] = True
        choices = 0
        table, game, clock = env.new_game(maze, width, start, exit_, s)
        while True:
            count = env.lookouts_worth_trying(table, game, s, places)
            if count == 0:
                break
            choice = env.choose(table, game, s, places, count, weights, sizes, features)
            if count > 1:
                if is_sampling and is_picked[choices]:
                    env.describe(table, game, s, places, count, features)
                    used = _lookouts_to_try(table, s, places, count, choice, tried)
                    for i in range(used):
                        tried_table, tried_game, tried_clock = table.copy(), game.copy(), clock.copy()
                        tried_s.came_from[:] = s.came_from
                        tried_s.crossed[:] = s.crossed
                        if game[env.KNOWS_LEAST]:
                            tried_s.least[:] = s.least
                        env.explore(maze, tried_table, tried_game, tried_clock, tried_s, places[tried[i]])
                        features_out[sampled, i] = features[tried[i]]
                        costs_out[sampled, i] = env.finish(
                            maze,
                            tried_table,
                            tried_game,
                            tried_clock,
                            tried_s,
                            weights,
                            sizes,
                            tried_places,
                            tried_features,
                        )
                    sampled += 1
                choices += 1
            env.explore(maze, table, game, clock, s, places[choice])
    return sampled


@njit(parallel=True, cache=True)
def _try_mazes(walls, width, starts, exits, weights, sizes, seeds, features_out, costs_out, sampled):
    for m in prange(walls.shape[0]):
        sampled[m] = _try_choices(
            walls[m], width, starts[m], exits[m], weights, sizes, seeds[m], features_out[m], costs_out[m]
        )


@njit(parallel=True, cache=True)
def _play_mazes(walls, width, starts, exits, weights, sizes, seconds):
    for m in prange(walls.shape[0]):
        seconds[m], _ = env.play(walls[m], width, starts[m], exits[m], weights, sizes)


class Mazes:
    """All mazes of one file, as arrays"""

    def __init__(self, width: int, walls: np.ndarray, starts: np.ndarray, exits: np.ndarray):
        self.width, self.walls, self.starts, self.exits = width, walls, starts, exits

    @classmethod
    def read(cls, name: str) -> Mazes:
        mazes = read_mazes(MAZES / f"{name}.bin")
        starts, exits = np.array([maze.start for maze in mazes]), np.array([maze.exit for maze in mazes])
        return cls(mazes[0].width, np.stack([maze.walls for maze in mazes]), starts, exits)

    def pick(self, count: int, rng: np.random.Generator) -> Mazes:
        rows = rng.choice(len(self.walls), min(count, len(self.walls)), replace=False)
        return Mazes(self.width, self.walls[rows], self.starts[rows], self.exits[rows])

    def search_seconds(self, policy) -> np.ndarray:
        seconds = np.zeros(len(self.walls))
        _play_mazes(self.walls, self.width, self.starts, self.exits, *policy, seconds)
        return seconds

    def try_lookouts(self, policy, count: int, choices_per_maze: int, rng: np.random.Generator):
        """Features and costs of sampled choices. A cost is NaN where there were fewer lookouts."""
        picked = rng.permutation(len(self.walls))[:count]
        shape = (len(picked), choices_per_maze, LOOKOUTS_TRIED)
        features = np.zeros((*shape, env.FEATURES), dtype=np.float32)
        costs = np.full(shape, np.nan)
        sampled = np.zeros(len(picked), dtype=np.int64)
        seeds = rng.integers(1 << 31, size=len(picked))
        _try_mazes(
            self.walls[picked], self.width, self.starts[picked], self.exits[picked], *policy, seeds, features, costs, sampled
        )
        is_sampled = np.arange(choices_per_maze) < sampled[:, None]
        features, costs = features[is_sampled], costs[is_sampled]
        # In the unit of the score. The seconds up to the choice are in all of them, and take digits a float32 needs.
        costs = (costs - np.nanmin(costs, axis=1, keepdims=True)) / (env.STEP_SECONDS * 2 * self.width)
        return features, costs.astype(np.float32)


# --- The rule ---------------------------------------------------------------------------------


def rule_layers(rule: np.ndarray):
    return [(rule[None], np.zeros(1, dtype=np.float32))]


def evolve_rule(train: dict[str, Mazes], generations: int, rng: np.random.Generator) -> np.ndarray:
    """Weights that make the search shorter than the close-first rule's, on average over the sizes"""
    rule = CLOSE_FIRST_RULE.copy()
    evolution = Evolution(rule[EVOLVING], 0.03, rng)
    for _ in range(generations):
        mazes = {size: train[size].pick(count, rng) for size, count in RULE_MAZES.items()}
        usual = {size: some.search_seconds(env.CLOSE_FIRST).mean() for size, some in mazes.items()}
        costs = []
        for weights in evolution.ask():
            rule[EVOLVING] = weights
            policy = to_policy(rule_layers(rule))
            costs.append(np.mean([some.search_seconds(policy).mean() / usual[size] for size, some in mazes.items()]))
        evolution.tell(np.array(costs))
        print(f"generation {evolution.generation}: {100 * np.median(costs) - 100:+.2f}%", flush=True)
    rule[EVOLVING] = evolution.mean
    return rule


# --- The rounds -------------------------------------------------------------------------------


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--name", default="trial")
    parser.add_argument("--generations", type=int, default=45, help="for the rule, made only once for each name")
    parser.add_argument("--rounds", type=int, default=12)
    parser.add_argument("--codename", default="trial", help="for a model that ships, see training/README.md")
    parser.add_argument("--hidden", type=int, nargs="+", default=[64, 64])
    parser.add_argument("--temperature", type=float, default=0.03)
    parser.add_argument("--rate", type=float, default=1e-3)
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--scale", type=float, default=1.0, help="play this share of the mazes, for a quick try")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--threads", type=int, default=torch.get_num_threads())
    args = parser.parse_args()
    set_num_threads(args.threads)
    torch.set_num_threads(args.threads)
    RUNS.mkdir(exist_ok=True)

    train = {size: Mazes.read(f"train-race-{size}") for size in TRAIN_MAZES}
    validation = {size: Mazes.read(f"validation-race-{size}") for size in VALIDATION_SIZES}
    usual = {size: mazes.search_seconds(env.CLOSE_FIRST).mean() for size, mazes in validation.items()}

    def compare(policy) -> tuple[float, str]:
        change = {size: mazes.search_seconds(policy).mean() / usual[size] - 1 for size, mazes in validation.items()}
        average = float(np.mean(list(change.values())))
        described = "  ".join(f"{size} {100 * value:+.2f}%" for size, value in change.items())
        return average, f"{described}  |  average {100 * average:+.2f}%"

    rule_file = RUNS / f"{args.name}-rule.safetensors"
    if not rule_file.exists():
        rule = evolve_rule(train, args.generations, np.random.default_rng(args.seed))
        save_layers(rule_layers(rule), rule_file, CONTRACT)
    layers = load_layers(rule_file)
    rule = layers[0][0][0]
    policy, rounds = to_policy(layers), []
    best, described = compare(policy)
    print(f"rule: {described}", flush=True)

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
        gathered = [
            mazes.try_lookouts(policy, max(4, round(TRAIN_MAZES[size] * args.scale)), CHOICES_PER_MAZE[size], rng)
            for size, mazes in train.items()
        ]
        rounds = [*rounds, tuple(np.concatenate(parts) for parts in zip(*gathered))][-ROUNDS_KEPT:]
        gathering = time.time() - started

        data = tuple(np.concatenate(parts) for parts in zip(*rounds))
        network = new_network(env.FEATURES, tuple(args.hidden))
        report = fit(network, rule, *data, args.epochs, args.temperature, args.rate)
        layers = merge(network, rule, LIFT)
        policy = to_policy(layers)
        fitting = time.time() - started - gathering
        average, described = compare(policy)
        save_layers(layers, RUNS / f"{args.name}-{number}.safetensors", CONTRACT, args.codename)
        if average < best:
            best = average
            save_layers(layers, RUNS / f"{args.name}.safetensors", CONTRACT, args.codename)
        torch.save({"layers": layers, "round": number, "rounds": rounds, "best": best}, checkpoint)
        print(
            f"round {number}: {len(data[0])} choices, regret {report['before']:.4f} to {report['after']:.4f}  |  "
            f"{described} (best {100 * best:+.2f}%)  |  "
            f"{gathering:.0f}s + {fitting:.0f}s + {time.time() - started - gathering - fitting:.0f}s",
            flush=True,
        )


if __name__ == "__main__":
    main()
