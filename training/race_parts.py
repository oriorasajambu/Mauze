"""Train a `mauze-ai-v5` mouse that has weights of its own for each part of the search, on Small and on Medium mazes. Genos is one.

    python training/race_parts.py first                                    # 10 minutes on 2 cores
    python training/race_parts.py evolve --size small --seed 1             # 15 minutes
    python training/race_parts.py evolve --size medium --seed 2            # 25 minutes
    python training/race_parts.py join --small 1 --medium 2 --name genos   # writes training/runs/genos.safetensors

It needs the `train-race-` mazes of `race.py` and Echelon's file.

Echelon has one weight for each input. What is the same for all the lookouts of a choice cancels out there, so it can't play one
way before it knows a way to the exit and another way after. This gives it a row of weights for each part of the search:

    0  until the mouse knows a way to the exit
    1  while it rules out shorter routes from the exit
    2  while it rules them out from the start

`first` evolves a single row for Small, starting as the close-first rule. Only its weights for part 2 are used: they and Echelon's for
the other parts are where `evolve` starts. `join` puts the rows for both sizes into one network, which is Echelon on larger mazes.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
from numba import get_num_threads, njit, prange, set_num_threads

import race_env as env
from evolve import Evolution
from race import CLOSE_FIRST_WEIGHTS, CONTRACT, EVOLVING, RUNS, SAME_FOR_ALL, Mazes
from scorer import load_layers, save_layers

ECHELON = Path(__file__).parents[1] / "public" / "models" / "mauze-ai-echelon.safetensors"
ROUTES = 5  # each seed has a maze with every number of routes, one after the other
PARTS = 3
SPREAD = 0.03
# The mean of so many last guesses is less at the mercy of a few draws than the last one.
AVERAGED = 15

FIRST_SEED, FIRST_GENERATIONS, FIRST_MAZES = 1, 40, 200
# Seeds in a generation. Each is played with every number of routes.
MAZES_PER_GENERATION = {"small": 150, "medium": 45}
CANDIDATES = 28
# How much it costs to be slower than either mouse with any number of routes, next to 1/2 for each percent of the search itself.
# Echelon's is high because gains with several routes would otherwise pay for a loss with one.
OVER_CLOSE_FIRST, OVER_ECHELON = 1.0, 10.0


@njit(cache=True)
def _play(maze, width, start, exit_, rows):
    """The seconds of the search of a whole game with a row of weights for each part, or by the close-first rule without any"""
    s = env.new_scratch(maze.shape[0], width)
    places = np.empty(env.MOST_LOOKOUTS, dtype=np.int64)
    features = np.empty((env.MOST_LOOKOUTS, env.FEATURES), dtype=np.float32)
    table, game, clock = env.new_game(maze, width, start, exit_, s)
    while True:
        count = env.lookouts_worth_trying(table, game, s, places)
        if count == 0:
            return env.drive_back(table, game, clock, s)
        choice = 0
        if count > 1 and rows.shape[0] == 0:
            choice = env.choose_close_first(table, s, places, count)
        elif count > 1:
            env.describe(table, game, s, places, count, features)
            knows_way = table[env.KNOWN_FROM_START, exit_] != env.FAR
            weights = rows[0 if not knows_way else 1 if game[env.PROVES_FROM_EXIT] else 2]
            lowest = np.inf
            for i in range(count):
                value = np.float32(0)
                for f in range(env.FEATURES):
                    value += weights[f] * features[i, f]
                if value < lowest:
                    choice, lowest = i, value
        env.explore(maze, table, game, clock, s, places[choice])


@njit(parallel=True, cache=True)
def _play_mazes(walls, width, starts, exits, rows, seconds):
    for m in prange(walls.shape[0]):
        seconds[m] = _play(walls[m], width, starts[m], exits[m], rows)


NO_ROWS = np.zeros((0, env.FEATURES), dtype=np.float32)


def seconds_by_routes(mazes: Mazes, rows: np.ndarray) -> np.ndarray:
    """The mean search with each number of routes"""
    seconds = np.zeros(len(mazes.walls))
    _play_mazes(mazes.walls, mazes.width, mazes.starts, mazes.exits, rows, seconds)
    return seconds.reshape(-1, ROUTES).mean(0)


def pick_seeds(mazes: Mazes, count: int, rng: np.random.Generator) -> Mazes:
    seeds = rng.choice(len(mazes.walls) // ROUTES, count, replace=False)
    rows = (seeds[:, None] * ROUTES + np.arange(ROUTES)).ravel()
    return Mazes(mazes.width, mazes.walls[rows], mazes.starts[rows], mazes.exits[rows])


def echelon_rows() -> np.ndarray:
    ((weights, _),) = load_layers(ECHELON)
    return np.tile(weights[0], (PARTS, 1))


def rows_of(evolved: np.ndarray) -> np.ndarray:
    """A row for each part. With the weights of a single one, all of them are the same."""
    rows = np.tile(CLOSE_FIRST_WEIGHTS, (PARTS, 1))
    rows[:, EVOLVING] = evolved.astype(np.float32).reshape(-1, len(EVOLVING))
    return rows


def evolve(evolution: Evolution, generations: int, play_generation) -> np.ndarray:
    """`play_generation` returns what the rows of a candidate cost on the mazes of a new generation."""
    means = []
    for generation in range(generations):
        cost = play_generation()
        costs = np.array([cost(rows_of(evolved)) for evolved in evolution.ask()])
        evolution.tell(costs)
        means.append(evolution.mean.copy())
        print(f"generation {generation}: {100 * np.median(costs):+.2f} in the middle", flush=True)
    return rows_of(np.mean(means[-AVERAGED:], 0))


def evolve_first(generations: int) -> np.ndarray:
    rng = np.random.default_rng(FIRST_SEED)
    train = Mazes.read("train-race-small")

    def play_generation():
        mazes = pick_seeds(train, FIRST_MAZES, rng)
        usual = seconds_by_routes(mazes, NO_ROWS)
        return lambda rows: np.mean(seconds_by_routes(mazes, rows) / usual) - 1

    return evolve(Evolution(CLOSE_FIRST_WEIGHTS[EVOLVING], SPREAD, rng), generations, play_generation)


def evolve_parts(size: str, seed: int, first: np.ndarray, generations: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    train, echelon = Mazes.read(f"train-race-{size}"), echelon_rows()
    start = np.stack([echelon[0], echelon[1], first[2]])

    def play_generation():
        mazes = pick_seeds(train, MAZES_PER_GENERATION[size], rng)
        close_first, usual = seconds_by_routes(mazes, NO_ROWS), seconds_by_routes(mazes, echelon)

        def cost(rows):
            seconds = seconds_by_routes(mazes, rows)
            a, b = seconds / close_first - 1, seconds / usual - 1
            return np.mean((a + b) / 2 + OVER_CLOSE_FIRST * np.maximum(0, a) + OVER_ECHELON * np.maximum(0, b))

        return cost

    return evolve(Evolution(start[:, EVOLVING].ravel(), SPREAD, rng, CANDIDATES), generations, play_generation)


# --- One network for all of it ----------------------------------------------------------------

# Far more than any score, so it shuts a unit off for good
SHUT = 64.0
# Input 21, which is ln(side / 15) / 2, on a Medium maze. It is 0 on a Small one.
MEDIUM = np.log(31 / 15) / 2
# What inputs 17 and 23 and a constant add up to for each part: 0 in that part, and 1 or more in the others
OTHER_PART = (({17: 1.0}, 0.0), ({23: -1.0}, 1.0), ({17: -1.0, 23: 1.0}, 1.0))


def join(small: np.ndarray, medium: np.ndarray, echelon: np.ndarray):
    """The layers of a network that scores by the rows for Small and Medium there, and like Echelon on larger mazes.

    Echelon's weights are always on. For every other row there is a pair of units, relu(u + gate) - relu(gate - u). It adds u
    where the gate is 0, and nothing where the gate is far below. The one for Medium is far above 0 on Small, and there the pair
    adds 2u. The rows for Small make up for that.
    """
    hidden, bias, last = [], [], []

    def add_pair(weights: np.ndarray, gate: dict[int, float], constant: float) -> None:
        for sign in (1, -1):
            unit = sign * weights
            for i, weight in gate.items():
                unit[i] = weight
            hidden.append(unit)
            bias.append(constant)
            last.append(sign)

    base = echelon.astype(np.float64)
    add_pair(base, {}, 0.0)
    for part, (inputs, constant) in enumerate(OTHER_PART):
        on_medium = medium[part] - base
        on_small = small[part] - base - 2 * on_medium
        on_medium[list(SAME_FOR_ALL)] = on_small[list(SAME_FOR_ALL)] = 0
        size = {21: -SHUT / MEDIUM}
        add_pair(on_medium, size | {i: -2 * SHUT * weight for i, weight in inputs.items()}, SHUT - 2 * SHUT * constant)
        add_pair(on_small, size | {i: -SHUT * weight for i, weight in inputs.items()}, -SHUT * constant)
    return [
        (np.array(hidden, dtype=np.float32), np.array(bias, dtype=np.float32)),
        (np.array([last], dtype=np.float32), np.zeros(1, dtype=np.float32)),
    ]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("job", choices=("first", "evolve", "join"))
    parser.add_argument("--size", choices=tuple(MAZES_PER_GENERATION), default="small")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--generations", type=int, help=f"{FIRST_GENERATIONS} for `first` and 60 for `evolve`, unless you say so")
    parser.add_argument("--small", type=int, default=0, help="the seed of the rows for Small to join")
    parser.add_argument("--medium", type=int, default=0, help="the same for Medium")
    parser.add_argument("--name", default="trial")
    parser.add_argument("--codename", default="trial", help="for a model that ships, see training/README.md")
    parser.add_argument("--threads", type=int, default=get_num_threads())
    args = parser.parse_args()
    set_num_threads(args.threads)
    RUNS.mkdir(exist_ok=True)

    def file(name: str) -> Path:
        return RUNS / f"parts-{name}.npy"

    if args.job == "first":
        np.save(file("first"), evolve_first(args.generations or FIRST_GENERATIONS))
    elif args.job == "evolve":
        rows = evolve_parts(args.size, args.seed, np.load(file("first")), args.generations or 60)
        np.save(file(f"{args.size}-{args.seed}"), rows)
    else:
        small, medium = np.load(file(f"small-{args.small}")), np.load(file(f"medium-{args.medium}"))
        save_layers(join(small, medium, echelon_rows()[0]), RUNS / f"{args.name}.safetensors", CONTRACT, args.codename)


if __name__ == "__main__":
    main()
