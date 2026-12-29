"""Train a Mauze AI model and write it as a .safetensors file.

    python training/train.py                  # the full recipe, writes public/models/
    python training/train.py --rounds 60 --out training/runs/try.safetensors
    python training/train.py --rounds 60 --out training/runs/try.safetensors --resume

Each round builds fresh mazes, lets the current network walk them, and labels every state it reached
with the true cost of each move (see `rollout.py`). The loss has two parts:

* Rules: put all probability on legal moves, so the mouse never leaves a branch early and never walks
  back into a finished one. One such slip can trap it in a loop.
* Route: rank each legal move below the cheapest one, by as much as it costs in detours (as a share of
  the shortest route). This logistic ranking keeps a useful slope even when the network is confidently
  wrong. Minimising the expected detour directly does not, and never learned to skip dead ends.

The states come from the network's own walks, so it trains on the situations it really gets into.

Next to the model it keeps a `.checkpoint.pt` file with everything needed to carry on where it stopped.
`--resume` gives the same model as a run that never stopped. `--start` instead gives a finished model more
lessons, with the rules at full weight from the first round. Use a new `--seed` for it, or it sees the same mazes.
"""

from __future__ import annotations

import argparse
import os
import time
from collections import Counter
from contextlib import contextmanager
from pathlib import Path

import numpy as np
import torch
from safetensors.torch import load_file, save_file
from torch import nn
from torch.nn import functional as F

from mauze_env import CONTRACTS, LAYERS, SIZES, WINDOW, make_maze
from network import SymmetricPolicy
from rollout import SOLVED, collect, play

CODENAME = "Axion"  # the next model takes the next name in training/README.md
DEFAULT_OUT = Path(__file__).parent.parent / "public" / "models" / f"mauze-ai-{CODENAME.lower()}.safetensors"

FEATURES = (64, 16)  # shared features per hidden layer; each becomes 8 units, one per orientation
MAZES_PER_ROUND = {"small": 600, "medium": 200, "big": 60, "massive": 16}
STATES_PER_MAZE = {"small": 100, "medium": 300, "big": 1000, "massive": 4000}
VALIDATION_MAZES = {"small": 1000, "medium": 600, "big": 300, "massive": 100}
ROUNDS_KEPT = 8
SLIPS_KEPT = 50_000  # past illegal choices stay in the mix far longer than ordinary states
BATCH = 2048
LEARNING_RATE = 2e-3
ROUTE_WEIGHT = 3.0
RULES_WEIGHT = (1.0, 20.0)  # first to last round: learn good routes, then stamp out the last slips
EXPLORE = 0.03
KEEP_PLAIN = 0.05
AVERAGE_DECAY = 0.9995


class Stopwatch:
    """Seconds spent on each part of the training loop since the last report."""

    def __init__(self):
        self.seconds = Counter()

    @contextmanager
    def time(self, part: str):
        began = time.perf_counter()
        yield
        self.seconds[part] += time.perf_counter() - began

    def report(self) -> str:
        total = sum(self.seconds.values())
        parts = "  ".join(f"{part} {s:.1f}s ({100 * s / total:.0f}%)" for part, s in self.seconds.items())
        self.seconds.clear()
        return parts


def to_arrays(network: SymmetricPolicy):
    """Weights as (input, output) arrays plus biases, the layout `rollout.forward` reads."""
    arrays = []
    with torch.no_grad():
        for weight, bias in network.dense():
            arrays += [np.ascontiguousarray(weight.numpy().T).copy(), bias.numpy().copy()]
    return tuple(arrays)


def build_mazes(prefix: str, size: str, count: int):
    mazes = [make_maze(f"{prefix}-{size}-{i}", SIZES[size]) for i in range(count)]
    return (
        np.stack([m.walls for m in mazes]),
        np.array([m.start for m in mazes]),
        np.array([m.exit for m in mazes]),
        np.array([m.shortest for m in mazes]),
    )


def gather(network: SymmetricPolicy, round_index: int, seed: int, clock: Stopwatch):
    arrays = to_arrays(network)
    parts = []
    moves = 0
    for size, count in MAZES_PER_ROUND.items():
        with clock.time("mazes"):
            walls, starts, exits, _ = build_mazes(f"train-{seed}-{round_index}", size, count)
        with clock.time("walks"):
            header, window, legal, costs, slips, counts, moved = collect(
                walls, SIZES[size], starts, exits, arrays, EXPLORE, KEEP_PLAIN, STATES_PER_MAZE[size],
                seed * 1_000_003 + round_index * 10_007 + SIZES[size],
            )
        used = np.arange(header.shape[1])[None] < counts[:, None]
        legal_moves = (legal[used][:, None] >> np.arange(4)) & 1 == 1
        parts.append((header[used], window[used], legal_moves, costs[used], slips[used]))
        moves += moved.sum()
    *states, slipped = (torch.from_numpy(np.concatenate(column)) for column in zip(*parts))
    return tuple(states), tuple(column[slipped] for column in states), int(slipped.sum()) / moves


def to_observations(header, window):
    """Join the two stored parts of the observations into the network's input."""
    window = window.float()
    window[:, -(window.shape[1] // LAYERS) :] *= 0.25
    return torch.cat((header, window), dim=1)


def loss_parts(network, obs, legal, costs):
    walled = obs[:, :4] == 1
    logits = network(obs).masked_fill(walled, -1e9)
    log_probs = torch.log_softmax(logits, dim=1)
    rules = -torch.logsumexp(log_probs.masked_fill(~legal, -1e9), dim=1).mean()
    cheapest = logits.masked_fill(~legal | (costs > 0), -1e9).amax(dim=1, keepdim=True)
    route = (F.softplus(logits - cheapest) * costs * legal).sum(dim=1).mean()
    return rules, route


def validate(network, validation):
    """Solve rate and mean optimal ratio per size, playing unaided under the browser's guards."""
    arrays = to_arrays(network)
    scores = {}
    for size, (walls, starts, exits, shortest) in validation.items():
        steps, result = play(walls, SIZES[size], starts, exits, arrays)
        solved = result == SOLVED
        ratio = np.where(solved, shortest / np.maximum(steps, 1), 0.0)
        scores[size] = (solved.mean(), ratio.mean())
    return scores


def overall(scores) -> float:
    """One number to pick the best round by. Unsolved mazes score 0, so it already rewards reliability."""
    return float(np.mean([ratio for _, ratio in scores.values()]))  # sizes count equally


def save_model(network, path: Path, half: bool) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    state = {}
    with torch.no_grad():
        for i, (weight, bias) in enumerate(network.dense()):
            state[f"layers.{2 * i}.weight"] = weight.contiguous()
            state[f"layers.{2 * i}.bias"] = bias.contiguous()
    if half:
        state = {name: tensor.half() for name, tensor in state.items()}
    codename = CODENAME if path == DEFAULT_OUT else "trial"
    metadata = {
        "contract": CONTRACTS.get(network.window, f"trial-{network.window}x{network.window}"),
        "activation": "relu",
        "codename": codename,
        "description": f"Mauze AI ({codename}), a policy MLP ({' -> '.join(map(str, network.sizes))})",
    }
    save_file(state, path, metadata=metadata)


def load_model(path: Path) -> SymmetricPolicy:
    state = load_file(path)
    return SymmetricPolicy.from_dense(
        [(state[f"layers.{i}.weight"].float(), state[f"layers.{i}.bias"].float()) for i in (0, 2, 4)]
    )


def save_checkpoint(path: Path, contents: dict) -> None:
    """Write beside the old file and swap, so that stopping halfway never leaves a broken checkpoint."""
    unfinished = path.with_suffix(".tmp")
    torch.save(contents, unfinished)
    os.replace(unfinished, path)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--rounds", type=int, default=500)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--check-every", type=int, default=20)
    parser.add_argument("--window", type=int, default=WINDOW, help="cells across the mouse's view, an odd number")
    parser.add_argument("--features", type=int, nargs=2, default=FEATURES, help="shared features per hidden layer")
    parser.add_argument("--half", action="store_true", help="write the model in half precision")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--start", type=Path, help="continue from this finished model instead of from scratch")
    parser.add_argument("--learning-rate", type=float, default=LEARNING_RATE, help="in the first round")
    parser.add_argument("--warmup", type=int, default=0, help="learning steps over which the rate climbs from zero")
    parser.add_argument("--resume", action="store_true", help="carry on from the checkpoint next to --out")
    args = parser.parse_args()
    checkpoint_path = args.out.with_suffix(".checkpoint.pt")

    torch.manual_seed(args.seed)
    network = load_model(args.start) if args.start else SymmetricPolicy(args.features, args.window)
    recipe = {
        "rounds": args.rounds, "seed": args.seed, "sizes": network.sizes,
        "start": args.start and args.start.name, "learning_rate": args.learning_rate, "warmup": args.warmup,
    }
    averaged = torch.optim.swa_utils.AveragedModel(
        network, multi_avg_fn=torch.optim.swa_utils.get_ema_multi_avg_fn(AVERAGE_DECAY)
    )
    optimizer = torch.optim.AdamW(network.parameters(), args.learning_rate, weight_decay=1e-5)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, args.rounds, eta_min=1e-5)
    validation = {size: build_mazes("validation", size, n) for size, n in VALIDATION_MAZES.items()}

    clock = Stopwatch()
    recent, lessons = [], None
    best = None
    first_round, seconds_before = 1, 0.0
    if args.resume:
        saved = torch.load(checkpoint_path)
        if saved["recipe"] != recipe:
            raise SystemExit(f"{checkpoint_path} belongs to another run: {saved['recipe']}, not {recipe}.")
        for part, state in zip((network, averaged, optimizer, schedule), saved["states"]):
            part.load_state_dict(state)
        torch.set_rng_state(saved["rng"])
        recent, lessons, best = saved["recent"], saved["lessons"], saved["best"]
        first_round, seconds_before = saved["round"] + 1, saved["seconds"]
    elif args.start:
        best = overall(validate(network, validation))
        save_model(network, args.out, args.half)
    began = time.time() - seconds_before
    for round_index in range(first_round, args.rounds + 1):
        states, slips, mistake_rate = gather(network, round_index, args.seed, clock)
        recent = [*recent[-(ROUNDS_KEPT - 1) :], states]
        lessons = tuple(torch.cat(columns)[-SLIPS_KEPT:] for columns in zip(lessons, slips)) if lessons else slips
        header, window, legal, costs = (torch.cat(column) for column in zip(*recent, lessons))
        progress = 1.0 if args.start else (round_index - 1) / max(1, args.rounds - 1)
        rules_weight = RULES_WEIGHT[0] + progress * (RULES_WEIGHT[1] - RULES_WEIGHT[0])
        totals = np.zeros(2)
        batches = torch.randperm(len(header)).split(BATCH)
        rate = schedule.get_last_lr()[0]
        with clock.time("learning"):
            for batch in batches:
                climb = min(1.0, (int(averaged.n_averaged) + 1) / args.warmup) if args.warmup else 1.0
                optimizer.param_groups[0]["lr"] = rate * climb
                obs = to_observations(header[batch], window[batch])
                rules, route = loss_parts(network, obs, legal[batch], costs[batch])
                optimizer.zero_grad()
                (rules_weight * rules + ROUTE_WEIGHT * route).backward()
                nn.utils.clip_grad_norm_(network.parameters(), 1.0)
                optimizer.step()
                averaged.update_parameters(network)
                totals += [rules.item(), route.item()]
        optimizer.param_groups[0]["lr"] = rate  # the schedule works out the next rate from this one
        schedule.step()

        if round_index % args.check_every == 0 or round_index == args.rounds:
            with clock.time("validation"):
                scores = validate(averaged.module, validation)
            rules, route = totals / len(batches)
            summary = "  ".join(f"{s} {100 * a:.1f}%/{r:.3f}" for s, (a, r) in scores.items())
            print(
                f"round {round_index}  {time.time() - began:.0f}s  rules {rules:.5f}  route {route:.4f}  "
                f"mistakes {mistake_rate:.1e}  solved/ratio: {summary}",
                flush=True,
            )
            print(f"  steps {int(averaged.n_averaged)}  time since the last line: {clock.report()}", flush=True)
            score = overall(scores)
            if best is None or score >= best:
                best = score
                save_model(averaged.module, args.out, args.half)
            save_checkpoint(
                checkpoint_path,
                {
                    "recipe": recipe,
                    "round": round_index,
                    "seconds": time.time() - began,
                    "states": [part.state_dict() for part in (network, averaged, optimizer, schedule)],
                    "rng": torch.get_rng_state(),
                    "recent": recent,
                    "lessons": lessons,
                    "best": best,
                },
            )


if __name__ == "__main__":
    main()
