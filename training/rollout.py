"""Fast rollouts: collect labelled training states, and play mazes exactly like the browser does.

A perfect maze is a tree, so rooted at the start every cell has one parent and every wrong turn has a
known price: the mouse walks the whole wrong branch and back, twice its size. That gives exact labels
for every state, with no need to estimate a value function:

* Moving into an unvisited branch is always legal. It costs nothing if the exit is inside, and twice
  the branch's size otherwise.
* Going back to the parent is legal only once every unvisited branch is a visible dead end, one that
  ends inside the window.
* Re-entering a finished branch is never legal.
"""

from __future__ import annotations

import numpy as np
from numba import njit, prange

from mauze_env import DX, DY, HEADER_DIM, bfs, encode, window_radius

# The exit offset is divided by (size - 1), so a cell can only be ruled out as the exit if it is
# ruled out at every size the app offers.
_SPANS = np.array([14.0, 30.0, 60.0, 120.0])

LOOP_THRESHOLD = 4  # same guards as src/core/solvers/safetensorsSolver.ts
STEP_CAP = 25_000

# How far a branch may reach and still count as a visible dead end. Those that fill the window may be
# skipped, those that stay this many cells inside its edge should be, and the gap spares the network a
# knife-edge rule.
SKIP_GAP = 1

# A short dead end wastes only a few steps, too faint a signal to learn from beside the cost of a wrong
# turn. Skipping one is always right, so this floor speeds up learning without biasing any trade-off.
DEAD_END_COST = 0.3

SOLVED, LOOPED, CAPPED = 0, 1, 2


@njit(cache=True)
def is_visible_dead_end(walls, width, cell, d, exit_cell, reach) -> bool:
    """True if the branch behind direction `d` ends within `reach` cells and cannot hold the exit."""
    height = walls.shape[0] // width
    x, y = cell % width, cell // width
    ex = (exit_cell % width - x) / (width - 1)
    ey = (exit_cell // width - y) / (height - 1)
    stack = np.empty(((2 * reach + 1) ** 2 + 4, 2), dtype=np.int64)
    stack[0, 0] = cell + DX[d] + DY[d] * width
    stack[0, 1] = cell
    n = 1
    while n > 0:
        n -= 1
        c, parent = stack[n, 0], stack[n, 1]
        ox, oy = c % width - x, c // width - y
        if abs(ox) > reach or abs(oy) > reach:
            return False
        for span in _SPANS:
            if abs(ox / span - ex) < 1e-9 and abs(oy / span - ey) < 1e-9:
                return False
        for e in range(4):
            if walls[c] & (1 << e):
                continue
            nb = c + DX[e] + DY[e] * width
            if nb != parent:
                stack[n, 0], stack[n, 1] = nb, c
                n += 1
    return True


@njit(cache=True, fastmath=True)
def forward(obs, w0, b0, w1, b1, w2, b2, h0, h1, out) -> None:
    """The inputs -> h0 -> h1 -> 4 ReLU network. It skips zeros, which are about half of the inputs."""
    h0[:] = b0
    for i in range(obs.shape[0]):
        v = obs[i]
        if v != 0:
            row = w0[i]
            for j in range(h0.shape[0]):
                h0[j] += v * row[j]
    h1[:] = b1
    for i in range(h0.shape[0]):
        v = h0[i]
        if v > 0:
            row = w1[i]
            for j in range(h1.shape[0]):
                h1[j] += v * row[j]
    out[:] = b2
    for i in range(h1.shape[0]):
        v = h1[i]
        if v > 0:
            for j in range(4):
                out[j] += v * w2[i, j]


@njit(cache=True)
def _label(walls, width, cell, exit_cell, parent, size, on_path, visits, shortest, radius, costs):
    """Fill `costs` for each direction and return the bitmask of legal ones."""
    legal = 0
    live = False
    cheapest = 1e18
    for d in range(4):
        costs[d] = 0.0
        if walls[cell] & (1 << d):
            continue
        nb = cell + DX[d] + DY[d] * width
        if nb == parent[cell] or visits[nb] > 0:
            continue
        legal |= 1 << d
        dead = is_visible_dead_end(walls, width, cell, d, exit_cell, radius)
        live |= not dead
        if on_path[nb]:
            costs[d] = 0.0
        elif dead or on_path[cell]:
            costs[d] = 2.0 * size[nb] / shortest
        # Otherwise the mouse is already in a wrong branch and has to walk this part of it anyway.
    if not live and parent[cell] >= 0:
        for d in range(4):
            if legal & (1 << d) and is_visible_dead_end(walls, width, cell, d, exit_cell, radius - SKIP_GAP):
                costs[d] = max(costs[d], DEAD_END_COST)
        for d in range(4):
            if cell + DX[d] + DY[d] * width == parent[cell]:
                legal |= 1 << d
    for d in range(4):
        if legal & (1 << d):
            cheapest = min(cheapest, costs[d])
    for d in range(4):
        costs[d] -= cheapest
    return legal


@njit(cache=True)
def _tree(walls, width, start, exit_cell):
    dist, parent, order = bfs(walls, width, start)
    size = np.ones(walls.shape[0], dtype=np.int32)
    for i in range(order.shape[0] - 1, 0, -1):
        size[parent[order[i]]] += size[order[i]]
    on_path = np.zeros(walls.shape[0], dtype=np.uint8)
    c = exit_cell
    while c != -1:
        on_path[c] = 1
        c = parent[c]
    return dist, parent, size, on_path


@njit(cache=True, parallel=True)
def collect(walls, width, starts, exits, net, explore, keep_plain, limit, seed):
    """Walk each maze with the network, correcting illegal moves, and record labelled states.

    Returns observations, legal masks, costs and whether the network slipped, then per maze the number of
    states recorded and moves made. Each observation comes in two parts: the leading values, and the window as
    small integers with visits counted in quarters, because a wide window of floats fills the memory.
    """
    n = starts.shape[0]
    inputs = net[0].shape[0]
    radius = window_radius(inputs)
    cells = (2 * radius + 1) ** 2
    header_out = np.empty((n, limit, HEADER_DIM), dtype=np.float32)
    window_out = np.empty((n, limit, inputs - HEADER_DIM), dtype=np.uint8)
    legal_out = np.empty((n, limit), dtype=np.uint8)
    cost_out = np.empty((n, limit, 4), dtype=np.float32)
    counts = np.zeros(n, dtype=np.int64)
    slip_out = np.empty((n, limit), dtype=np.bool_)
    moves = np.zeros(n, dtype=np.int64)
    w0, b0, w1, b1, w2, b2 = net

    for m in prange(n):
        np.random.seed(seed + m)
        grid = walls[m]
        exit_cell = exits[m]
        dist, parent, size, on_path = _tree(grid, width, starts[m], exit_cell)
        shortest = dist[exit_cell]
        visits = np.zeros(grid.shape[0], dtype=np.int64)
        obs = np.empty(inputs, dtype=np.float32)
        h0 = np.empty(b0.shape[0], dtype=np.float32)
        h1 = np.empty(b1.shape[0], dtype=np.float32)
        logits = np.empty(4, dtype=np.float32)
        costs = np.empty(4, dtype=np.float32)
        cell, prev = starts[m], -1
        visits[cell] = 1
        k = 0
        while cell != exit_cell and k < limit:
            encode(grid, width, cell, prev, exit_cell, visits, obs)
            legal = _label(grid, width, cell, exit_cell, parent, size, on_path, visits, shortest, radius, costs)
            forward(obs, w0, b0, w1, b1, w2, b2, h0, h1, logits)
            open_count, choice, best_legal = 0, -1, -1
            for d in range(4):
                if grid[cell] & (1 << d):
                    continue
                open_count += 1
                if choice < 0 or logits[d] > logits[choice]:
                    choice = d
                if legal & (1 << d) and (best_legal < 0 or logits[d] > logits[best_legal]):
                    best_legal = d
            wrong = not (legal & (1 << choice))
            moves[m] += 1
            # Every fork on the true route matters; the rest is repetitive, so keep a sample.
            if open_count > 1 and (
                wrong or (on_path[cell] and open_count > 2) or np.random.random() < keep_plain * (open_count - 1) ** 2
            ):
                header_out[m, k] = obs[:HEADER_DIM]
                for i in range(inputs - HEADER_DIM):
                    window_out[m, k, i] = np.uint8(obs[HEADER_DIM + i] * (4 if i >= 4 * cells else 1))
                legal_out[m, k] = legal
                cost_out[m, k] = costs
                slip_out[m, k] = wrong
                k += 1
            d = best_legal
            if np.random.random() < explore:
                pick = np.random.randint(0, 4)
                while not legal & (1 << pick):
                    pick = (pick + 1) % 4
                d = pick
            prev = cell
            cell = cell + DX[d] + DY[d] * width
            visits[cell] += 1
        counts[m] = k
    return header_out, window_out, legal_out, cost_out, slip_out, counts, moves


@njit(cache=True, parallel=True)
def play(walls, width, starts, exits, net):
    """Play each maze with no help, under the browser's step cap and loop guard."""
    n = starts.shape[0]
    steps = np.zeros(n, dtype=np.int64)
    result = np.zeros(n, dtype=np.int64)
    w0, b0, w1, b1, w2, b2 = net
    total = walls.shape[1]
    cap = min(STEP_CAP, max(300, total * 4))
    for m in prange(n):
        grid = walls[m]
        visits = np.zeros(total, dtype=np.int64)
        edge_seen = np.full((total, 4), -1, dtype=np.int64)
        edge_repeats = np.zeros((total, 4), dtype=np.int64)
        obs = np.empty(w0.shape[0], dtype=np.float32)
        h0 = np.empty(b0.shape[0], dtype=np.float32)
        h1 = np.empty(b1.shape[0], dtype=np.float32)
        logits = np.empty(4, dtype=np.float32)
        cell, prev = starts[m], -1
        visits[cell] = 1
        explored = 1
        result[m] = CAPPED
        while steps[m] < cap:
            encode(grid, width, cell, prev, exits[m], visits, obs)
            forward(obs, w0, b0, w1, b1, w2, b2, h0, h1, logits)
            choice = -1
            for d in range(4):
                if not grid[cell] & (1 << d) and (choice < 0 or logits[d] > logits[choice]):
                    choice = d
            if edge_seen[cell, choice] == explored:
                edge_repeats[cell, choice] += 1
                if edge_repeats[cell, choice] >= LOOP_THRESHOLD:
                    result[m] = LOOPED
                    break
            else:
                edge_seen[cell, choice] = explored
                edge_repeats[cell, choice] = 1
            prev = cell
            cell = cell + DX[choice] + DY[choice] * width
            explored += visits[cell] == 0
            visits[cell] += 1
            steps[m] += 1
            if cell == exits[m]:
                result[m] = SOLVED
                break
    return steps, result
