"""Train the network that picks where a `mauze-ai-v5` mouse looks next.

    npm run mazes -- --prefix train-race --size small --count 4000 --routes 5      # and medium 2400, big 400
    npm run mazes -- --prefix validation-race --size small --count 400 --routes 5  # and medium 160, big 60, massive 12
    python training/race.py --name trial

It learns by whole games, not by single choices as in `hunt.py`. What one choice costs hangs on walls the mouse can't
know, and a network that learned from that searched longer than the rule it started from. So this tries small changes to the
weights (see `evolve.py`) and keeps what makes the searches shorter. The network is a single layer, a weighted sum of the
inputs, and it starts as the close-first rule. NOTES.md says what happened with larger ones.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from numba import get_num_threads, njit, prange, set_num_threads

import race_env as env
from evolve import Evolution
from hunt_env import read_mazes
from scorer import save_layers, to_policy

CONTRACT = "mauze-ai-v5"
MAZES = Path(__file__).parent / "mazes"
RUNS = Path(__file__).parent / "runs"
MAZES_PER_GENERATION = {"small": 1500, "medium": 450, "big": 90}
VALIDATION_SIZES = ("small", "medium", "big", "massive")

# The drive there plus a tenth of the hopeful steps on to the exit, as in `chooseCloseFirst`
CLOSE_FIRST_WEIGHTS = np.array([1, 0.1, *[0] * (env.FEATURES - 2)], dtype=np.float32)
# The first weight stays 1, because it sets the scale. These inputs are the same for all lookouts of a choice.
SAME_FOR_ALL = (17, 19, 20, 21, 23)
EVOLVING = [i for i in range(1, env.FEATURES) if i not in SAME_FOR_ALL]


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

    def search_seconds(self, policy) -> float:
        seconds = np.zeros(len(self.walls))
        _play_mazes(self.walls, self.width, self.starts, self.exits, *policy, seconds)
        return seconds.mean()


def build_network(evolved: np.ndarray):
    """The layers of the network, which is a single one, with these weights in place of the close-first rule's"""
    weights = CLOSE_FIRST_WEIGHTS.copy()
    weights[EVOLVING] = evolved
    return [(weights[None], np.zeros(1, dtype=np.float32))]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--name", default="trial")
    parser.add_argument("--codename", default="trial", help="for a model that ships, see training/README.md")
    parser.add_argument("--generations", type=int, default=60)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--threads", type=int, default=get_num_threads())
    args = parser.parse_args()
    set_num_threads(args.threads)
    RUNS.mkdir(exist_ok=True)
    file = RUNS / f"{args.name}.safetensors"
    rng = np.random.default_rng(args.seed)

    def change(mazes: dict[str, Mazes], usual: dict[str, float], evolved: np.ndarray) -> dict[str, float]:
        policy = to_policy(build_network(evolved))
        return {size: some.search_seconds(policy) / usual[size] - 1 for size, some in mazes.items()}

    train = {size: Mazes.read(f"train-race-{size}") for size in MAZES_PER_GENERATION}
    evolution = Evolution(CLOSE_FIRST_WEIGHTS[EVOLVING], 0.03, rng)
    for generation in range(args.generations):
        mazes = {size: train[size].pick(count, rng) for size, count in MAZES_PER_GENERATION.items()}
        usual = {size: some.search_seconds(env.CLOSE_FIRST) for size, some in mazes.items()}
        costs = [np.mean(list(change(mazes, usual, evolved).values())) for evolved in evolution.ask()]
        evolution.tell(np.array(costs))
        save_layers(build_network(evolution.mean), file, CONTRACT, args.codename)
        print(f"generation {generation}: {100 * np.median(costs):+.2f}% in the middle", flush=True)

    validation = {size: Mazes.read(f"validation-race-{size}") for size in VALIDATION_SIZES}
    usual = {size: mazes.search_seconds(env.CLOSE_FIRST) for size, mazes in validation.items()}
    final = change(validation, usual, evolution.mean)
    described = "  ".join(f"{size} {100 * value:+.2f}%" for size, value in final.items())
    print(f"{described}  |  average {100 * np.mean(list(final.values())):+.2f}% against the close-first rule")


if __name__ == "__main__":
    main()
