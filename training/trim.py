"""Remove the features of a finished model that never switch on.

    python training/trim.py training/runs/c.safetensors training/runs/c-trimmed.safetensors

Training leaves about half of the ReLU features switched off for good, but the app still multiplies every input by
their weights. Without them a model plays the same, from a smaller file and in less time. No bound on the weights
proves that a feature is dead, so this plays many mazes, keeps every feature that switches on even once, and then
checks that both models play the validation mazes in the same number of steps.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import torch
from torch.nn import functional as F

from mauze_env import SIZES
from network import ORDER, SymmetricPolicy
from rollout import collect, play
from train import VALIDATION_MAZES, build_mazes, load_model, save_model, to_arrays, to_observations

MAZES = {"small": 800, "medium": 400, "big": 120, "massive": 30}
STATES_PER_MAZE = {"small": 500, "medium": 2500, "big": 8000, "massive": 30_000}  # nearly always the whole run


def live_features(network: SymmetricPolicy, obs: torch.Tensor):
    """Which shared features of each hidden layer switch on for any of the observations, in any orientation."""
    with torch.no_grad():
        (w0, b0), (w1, b1), _ = network.dense()
        first = F.relu(F.linear(obs, w0, b0))
        second = F.relu(F.linear(first, w1, b1))
    return tuple((layer > 0).any(dim=0).view(-1, ORDER).any(dim=1) for layer in (first, second))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("model", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--codename", default="trial", help="for a model that ships, see training/README.md")
    args = parser.parse_args()

    network = load_model(args.model)
    arrays = to_arrays(network)
    first, second = (torch.zeros(size // ORDER, dtype=torch.bool) for size in network.sizes[1:3])
    states = 0
    for size, count in MAZES.items():
        walls, starts, exits, _ = build_mazes("train-trim", size, count)
        header, window, *_, counts, _ = collect(
            walls, SIZES[size], starts, exits, arrays, 0.03, 1.0, STATES_PER_MAZE[size], SIZES[size]
        )
        for m, used in enumerate(counts):
            live = live_features(network, to_observations(*(torch.from_numpy(a[m, :used]) for a in (header, window))))
            first |= live[0]
            second |= live[1]
            states += int(used)
    trimmed = network.keep(first, second)
    for size, count in VALIDATION_MAZES.items():
        walls, starts, exits, _ = build_mazes("validation", size, count)
        before, after = (play(walls, SIZES[size], starts, exits, to_arrays(n))[0] for n in (network, trimmed))
        if (before != after).any():
            raise SystemExit(f"The trimmed model plays {(before != after).sum()} {size} mazes differently.")
    save_model(trimmed, args.out, half=False, codename=args.codename)
    print(f"{states} states  {network.sizes} -> {trimmed.sizes}")


if __name__ == "__main__":
    main()
