"""Many mazes played side by side for PPO (`ppo.py`), in pieces that carry on where the last one stopped.

A piece is a fixed number of *decisions* per maze. The mouse decides only at forks, cells with three or more
openings, where its move is sampled. Everywhere else it takes its best move. What happens until the next fork
counts as the result of the last decision, so nothing in between has to be stored. One corridor cell per
decision is kept all the same, so that `ppo.py` can check that the mouse still walks corridors as it used to.

* A step towards the exit costs nothing and a step away costs 2 / shortest route. A solved run's total is then
  minus its wasted steps, as a share of the shortest route.
* A run that the app would stop, by its loop guard or its step cap, pays `stuck_penalty` on top.
"""

from __future__ import annotations

import numpy as np
from numba import njit, prange

from mauze_env import DX, DY, _carve, _next_int, _pick_exit, bfs, encode, hash_seed, obs_dim
from rollout import CAPPED, LOOP_THRESHOLD, LOOPED, SOLVED, STEP_CAP, forward

PRIVILEGED_DIM = 7  # see `_privileged`


@njit(cache=True)
def step_cap(total: int) -> int:
    return min(STEP_CAP, max(300, total * 4))


@njit(cache=True)
def stuck_penalty(total: int, explored: int, shortest: int) -> float:
    """Walking every cell the mouse never saw, there and back, and never less than one shortest route."""
    return max(1.0, 2.0 * (total - explored) / shortest)


@njit(cache=True)
def survey(walls, width, start, exit_cell, to_exit, branch):
    """Fill the distance to the exit and the size of the wrong branch around each cell, 0 on the route."""
    dist, parent, order = bfs(walls, width, start)
    to_exit[:] = bfs(walls, width, exit_cell)[0]
    shortest = dist[exit_cell]
    size = np.ones(walls.shape[0], dtype=np.int32)
    for i in range(order.shape[0] - 1, 0, -1):
        size[parent[order[i]]] += size[order[i]]
    for cell in order:
        if dist[cell] + to_exit[cell] == shortest:
            branch[cell] = 0
        elif branch[parent[cell]] > 0:  # parents come first in `order`
            branch[cell] = branch[parent[cell]]
        else:
            branch[cell] = size[cell]
    return shortest


@njit(cache=True)
def _privileged(out, distance, branch, shortest, steps, explored, seen, repeats) -> None:
    """What only the critic may see: the way to the exit, the current wrong branch, steps and loop guard."""
    out[0] = distance / shortest
    out[1] = distance / 1000.0
    out[2] = 1.0 if branch == 0 else 0.0
    out[3] = branch / shortest
    out[4] = steps / shortest
    stagnant = 0
    total = 0
    for d in range(4):
        if seen[d] == explored:
            stagnant = max(stagnant, repeats[d])
            total += repeats[d]
    out[5] = stagnant / LOOP_THRESHOLD
    out[6] = total / LOOP_THRESHOLD


@njit(cache=True)
def _store(obs, visit_layer, header, window) -> None:
    """Split an observation the way `rollout.collect` does."""
    header[:] = obs[:12]
    for i in range(12, obs.shape[0]):
        window[i - 12] = np.uint8(obs[i] * (4 if i >= visit_layer else 1))


class Mazes:
    """`count` mazes of one size and the state of the mouse in each."""

    def __init__(self, width: int, count: int, seed: str):
        total = width * width
        self.width = width
        self.arrays = {
            "rng": np.array([[hash_seed(f"{seed}-{width}-{i}")] for i in range(count)], dtype=np.uint32),
            "walls": np.zeros((count, total), dtype=np.uint8),
            "to_exit": np.zeros((count, total), dtype=np.int32),
            "branch": np.zeros((count, total), dtype=np.int32),
            "visits": np.zeros((count, total), dtype=np.int64),
            "edge_seen": np.zeros((count, total, 4), dtype=np.int32),
            "edge_repeats": np.zeros((count, total, 4), dtype=np.uint8),
            # cell, previous cell, exit, shortest route, steps, cells explored; a cell of -1 asks for a new maze
            "mouse": np.full((count, 6), -1, dtype=np.int64),
        }

    def play(self, net, decisions: int, seed: int):
        return play_piece(self.width, *self.arrays.values(), net, decisions, seed)


CELL, PREV, EXIT, SHORTEST, STEPS, EXPLORED = range(6)


@njit(cache=True)
def _new_maze(width, rng, walls, to_exit, branch, visits, edge_seen, edge_repeats, mouse) -> None:
    walls[:] = _carve(width, width, rng)
    start = _next_int(rng, width * width)
    exit_cell = _pick_exit(walls, bfs(walls, width, start)[0], start, rng)
    visits[:] = 0
    visits[start] = 1
    edge_seen[:] = -1
    edge_repeats[:] = 0
    mouse[CELL], mouse[PREV], mouse[EXIT] = start, -1, exit_cell
    mouse[SHORTEST] = survey(walls, width, start, exit_cell, to_exit, branch)
    mouse[STEPS], mouse[EXPLORED] = 0, 1


@njit(cache=True, parallel=True)
def play_piece(width, rng, walls, to_exit, branch, visits, edge_seen, edge_repeats, mouse, net, decisions, seed):
    """Play every maze up to its next `decisions` + 1 forks. The extra one is seen but not decided yet.

    Returns, per maze and fork: header, window and open directions of a random corridor cell on the way to the
    next fork (no open directions if there was none); then, for the fork itself, header and window, the critic's
    extra inputs, the open directions as a bitmask, the move and its log-probability, the reward until the next
    fork, and whether the run ended before it. Then the number of runs that ended as solved, looped and capped.
    Headers and windows are stored as in `rollout.collect`.
    """
    n = mouse.shape[0]
    total = width * width
    w0, b0, w1, b1, w2, b2 = net
    inputs = w0.shape[0]
    hall_header_out = np.zeros((n, decisions, 12), dtype=np.float32)
    hall_window_out = np.zeros((n, decisions, inputs - 12), dtype=np.uint8)
    hall_open_out = np.zeros((n, decisions), dtype=np.uint8)
    header_out = np.empty((n, decisions + 1, 12), dtype=np.float32)
    window_out = np.empty((n, decisions + 1, inputs - 12), dtype=np.uint8)
    privileged_out = np.empty((n, decisions + 1, PRIVILEGED_DIM), dtype=np.float32)
    open_out = np.zeros((n, decisions + 1), dtype=np.uint8)
    action_out = np.zeros((n, decisions), dtype=np.int64)
    logp_out = np.zeros((n, decisions), dtype=np.float32)
    reward_out = np.zeros((n, decisions), dtype=np.float32)
    ended_out = np.zeros((n, decisions), dtype=np.bool_)
    endings = np.zeros((n, 3), dtype=np.int64)
    visit_layer = 12 + (inputs - 12) // 5 * 4

    for m in prange(n):
        np.random.seed(seed + m)
        obs = np.empty(inputs, dtype=np.float32)
        h0 = np.empty(b0.shape[0], dtype=np.float32)
        h1 = np.empty(b1.shape[0], dtype=np.float32)
        logits = np.empty(4, dtype=np.float32)
        me = mouse[m]
        k = 0
        last = -1  # the decision that later rewards belong to; none before the first fork of a run
        halls = 0  # corridor cells since that decision
        while True:
            if me[CELL] < 0:
                _new_maze(
                    width, rng[m], walls[m], to_exit[m], branch[m], visits[m], edge_seen[m], edge_repeats[m], me
                )
                last = -1
            cell = me[CELL]
            encode(walls[m], width, cell, me[PREV], me[EXIT], visits[m], obs)
            forward(obs, w0, b0, w1, b1, w2, b2, h0, h1, logits)
            choice, openings = -1, 0
            for d in range(4):
                if not walls[m, cell] & (1 << d):
                    openings += 1
                    if choice < 0 or logits[d] > logits[choice]:
                        choice = d
            if openings >= 3:
                _store(obs, visit_layer, header_out[m, k], window_out[m, k])
                _privileged(
                    privileged_out[m, k], to_exit[m, cell], branch[m, cell], me[SHORTEST], me[STEPS],
                    me[EXPLORED], edge_seen[m, cell], edge_repeats[m, cell],
                )
                open_out[m, k] = ~walls[m, cell] & 15
                if k == decisions:
                    break
                scale = 0.0
                for d in range(4):
                    if open_out[m, k] & (1 << d):
                        scale += np.exp(np.float64(logits[d] - logits[choice]))
                left = np.random.random() * scale
                best = choice
                for d in range(4):
                    if open_out[m, k] & (1 << d):
                        choice = d
                        left -= np.exp(np.float64(logits[d] - logits[best]))
                        if left < 0:
                            break
                action_out[m, k] = choice
                logp_out[m, k] = logits[choice] - logits[best] - np.log(scale)
                last = k
                halls = 0
                k += 1
            elif openings == 2 and last >= 0:
                halls += 1
                if np.random.random() * halls < 1:  # each cell is equally likely to be the one that stays
                    _store(obs, visit_layer, hall_header_out[m, last], hall_window_out[m, last])
                    hall_open_out[m, last] = ~walls[m, cell] & 15

            # From here on exactly what the app does, see src/core/solvers/safetensorsSolver.ts.
            ending = -1
            if edge_seen[m, cell, choice] == me[EXPLORED]:
                edge_repeats[m, cell, choice] += 1
                if edge_repeats[m, cell, choice] >= LOOP_THRESHOLD:
                    ending = LOOPED
            else:
                edge_seen[m, cell, choice] = me[EXPLORED]
                edge_repeats[m, cell, choice] = 1
            if ending < 0:
                there = cell + DX[choice] + DY[choice] * width
                if last >= 0 and to_exit[m, there] > to_exit[m, cell]:
                    reward_out[m, last] -= 2.0 / me[SHORTEST]
                me[EXPLORED] += visits[m, there] == 0
                visits[m, there] += 1
                me[PREV], me[CELL] = cell, there
                me[STEPS] += 1
                if there == me[EXIT]:
                    ending = SOLVED
                elif me[STEPS] >= step_cap(total):
                    ending = CAPPED
            if ending >= 0:
                endings[m, ending] += 1
                if last >= 0:
                    ended_out[m, last] = True
                    if ending != SOLVED:
                        reward_out[m, last] -= stuck_penalty(total, me[EXPLORED], me[SHORTEST])
                me[CELL] = -1
    counts = np.zeros(3, dtype=np.int64)
    for m in range(n):
        counts += endings[m]
    return (
        hall_header_out, hall_window_out, hall_open_out, header_out, window_out, privileged_out, open_out,
        action_out, logp_out, reward_out, ended_out, counts,
    )


@njit(cache=True)
def advantages(rewards, values, ended, trace):
    """Generalised advantage estimates without discounting. `values` has one more column than `rewards`."""
    out = np.zeros(rewards.shape, dtype=np.float32)
    for m in range(rewards.shape[0]):
        running = 0.0
        for k in range(rewards.shape[1] - 1, -1, -1):
            carry_on = 0.0 if ended[m, k] else 1.0
            surprise = rewards[m, k] + carry_on * values[m, k + 1] - values[m, k]
            running = surprise + carry_on * trace * running
            out[m, k] = running
    return out
