"""Python copy of the Mauze maze engine and the mouse's observation.

Everything here mirrors the TypeScript in `src/core` bit for bit: the same seed gives the same
maze, start and exit, and the same state gives the same numbers. `test_parity.py` checks both
against fixtures that the TypeScript engine wrote, because a model trained on a slightly different
observation would fail quietly in the browser.

The window can be any odd size, but the app plays only those in `CONTRACTS`.
"""

from __future__ import annotations

from typing import NamedTuple

import numpy as np
from numba import njit

# Direction order used everywhere: N, E, S, W with wall bits 1, 2, 4, 8.
DX = np.array([0, 1, 0, -1], dtype=np.int64)
DY = np.array([-1, 0, 1, 0], dtype=np.int64)

SIZES = {"small": 15, "medium": 31, "big": 61, "massive": 121}

WINDOW = 7  # the default
# By window size, as in src/core/ai/contract.ts. mauze-ai-v3 has the observation of mauze-ai-v2, but the app also keeps
# a map for it (src/core/ai/mazeMap.ts). There is no copy of that map here, and training for v3 needs one first.
CONTRACTS = {7: "mauze-ai-v1", 11: "mauze-ai-v2"}
HEADER_DIM = 12
LAYERS = 5  # north, east, south and west walls, then visit counts
ACTION_DIM = 4

_M32 = 0xFFFFFFFF


# --- Random numbers (src/core/rng.ts) ---------------------------------------------------------


def hash_seed(seed: str) -> int:
    """FNV-1a with the Murmur3 finaliser, over UTF-16 code units like `charCodeAt`."""
    data = seed.strip().encode("utf-16-le")
    h = 0x811C9DC5
    for i in range(0, len(data), 2):
        h ^= data[i] | (data[i + 1] << 8)
        h = (h * 0x01000193) & _M32
    h ^= h >> 16
    h = (h * 0x85EBCA6B) & _M32
    h ^= h >> 13
    h = (h * 0xC2B2AE35) & _M32
    h ^= h >> 16
    return h


@njit(cache=True)
def _next_u32(state: np.ndarray) -> int:
    """One mulberry32 step. `state` is a one-element uint32 array."""
    s = (np.int64(state[0]) + 0x6D2B79F5) & 0xFFFFFFFF
    state[0] = np.uint32(s)
    t = ((s ^ (s >> 15)) * (s | 1)) & 0xFFFFFFFF
    t = ((t + (((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF) ^ t
    return (t ^ (t >> 14)) & 0xFFFFFFFF


@njit(cache=True)
def _next_int(state: np.ndarray, n: int) -> int:
    return int(np.floor(_next_u32(state) / 4294967296.0 * n))


# --- Mazes (src/core/generators/recursiveDfs.ts and src/core/maze.ts) -------------------------


@njit(cache=True)
def _carve(width: int, height: int, state: np.ndarray) -> np.ndarray:
    total = width * height
    walls = np.full(total, 15, dtype=np.uint8)
    visited = np.zeros(total, dtype=np.uint8)
    stack = np.empty(total, dtype=np.int64)
    options = np.empty(4, dtype=np.int64)

    current = _next_int(state, total)
    visited[current] = 1
    stack[0] = current
    top = 1
    while top > 0:
        current = stack[top - 1]
        x, y = current % width, current // width
        count = 0
        for d in range(4):
            nx, ny = x + DX[d], y + DY[d]
            if 0 <= nx < width and 0 <= ny < height and not visited[ny * width + nx]:
                options[count] = d
                count += 1
        if count == 0:
            top -= 1
            continue
        d = options[0] if count == 1 else options[_next_int(state, count)]
        nb = current + DX[d] + DY[d] * width
        walls[current] &= np.uint8(~(1 << d) & 15)
        walls[nb] &= np.uint8(~(1 << ((d + 2) % 4)) & 15)
        visited[nb] = 1
        stack[top] = nb
        top += 1
    return walls


@njit(cache=True)
def bfs(walls: np.ndarray, width: int, root: int):
    """Distances, parents and visiting order from `root`."""
    total = walls.shape[0]
    dist = np.full(total, -1, dtype=np.int32)
    parent = np.full(total, -1, dtype=np.int32)
    order = np.empty(total, dtype=np.int32)
    dist[root] = 0
    order[0] = root
    head, tail = 0, 1
    while head < tail:
        current = order[head]
        head += 1
        for d in range(4):
            if walls[current] & (1 << d):
                continue
            nb = current + DX[d] + DY[d] * width
            if dist[nb] == -1:
                dist[nb] = dist[current] + 1
                parent[nb] = current
                order[tail] = nb
                tail += 1
    return dist, parent, order


@njit(cache=True)
def _pick_exit(walls: np.ndarray, dist: np.ndarray, start: int, state: np.ndarray) -> int:
    total = walls.shape[0]
    # Farthest first, ties by cell index, exactly as the TypeScript sort does.
    keys = np.empty(total - 1, dtype=np.int64)
    k = 0
    for cell in range(total):
        if cell != start:
            keys[k] = -np.int64(dist[cell]) * total + cell
            k += 1
    keys.sort()
    top = max(1, int(np.ceil(k * 0.1)))
    pool = np.empty(top, dtype=np.int64)
    dead_ends = 0
    for i in range(top):
        cell = keys[i] % total
        mask = walls[cell]
        openings = 4 - ((mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1) + ((mask >> 3) & 1))
        if openings == 1:
            pool[dead_ends] = cell
            dead_ends += 1
    if dead_ends == 0:
        return int(keys[_next_int(state, top)] % total)
    return int(pool[_next_int(state, dead_ends)])


class Maze(NamedTuple):
    width: int
    walls: np.ndarray
    start: int
    exit: int
    shortest: int


def make_maze(seed: str, width: int) -> Maze:
    """The maze the app shows for `#seed=<seed>` at a square size of `width`."""
    root = seed.strip()
    state = np.array([hash_seed(root)], dtype=np.uint32)
    generator_salt = _next_u32(state)
    placement_salt = _next_u32(state)
    carve_state = np.array([hash_seed(f"{root}:generator:{generator_salt}")], dtype=np.uint32)
    place_state = np.array([hash_seed(f"{root}:placement:{placement_salt}")], dtype=np.uint32)

    walls = _carve(width, width, carve_state)
    start = _next_int(place_state, width * width)
    dist, _, _ = bfs(walls, width, start)
    exit_cell = _pick_exit(walls, dist, start, place_state)
    return Maze(width, walls, start, exit_cell, int(dist[exit_cell]))


# --- Observation (src/core/ai/contract.ts) ----------------------------------------------------


def obs_dim(window: int) -> int:
    if window < 3 or window % 2 == 0:
        raise ValueError(f"The window must be an odd size of at least 3, not {window}.")
    return HEADER_DIM + LAYERS * window * window


@njit(cache=True)
def window_radius(inputs: int) -> int:
    """How far the window of an observation with this many values reaches from the mouse."""
    return int(round(np.sqrt((inputs - HEADER_DIM) / LAYERS))) // 2


@njit(cache=True)
def encode(walls, width, cell, prev, exit_cell, visits, out) -> None:
    """Write the observation for a square maze into `out`, whose length sets the window size."""
    radius = window_radius(out.shape[0])
    cells = (2 * radius + 1) ** 2
    height = walls.shape[0] // width
    x, y = cell % width, cell // width
    dx, dy = exit_cell % width - x, exit_cell // width - y
    for d in range(4):
        out[d] = (walls[cell] >> d) & 1
        out[8 + d] = 0.0
    out[4] = dx / max(1, width - 1)
    out[5] = dy / max(1, height - 1)
    length = np.sqrt(float(dx * dx + dy * dy))
    out[6] = dx / length if length > 0 else 0.0
    out[7] = dy / length if length > 0 else 0.0
    if prev >= 0:
        for d in range(4):
            if prev == cell + DX[d] + DY[d] * width:
                out[8 + d] = 1.0

    i = HEADER_DIM
    for oy in range(-radius, radius + 1):
        for ox in range(-radius, radius + 1):
            nx, ny = x + ox, y + oy
            if 0 <= nx < width and 0 <= ny < height:
                c = ny * width + nx
                for p in range(4):
                    out[i + p * cells] = (walls[c] >> p) & 1
                out[i + 4 * cells] = min(1.0, visits[c] * 0.25)
            else:
                for p in range(LAYERS):
                    out[i + p * cells] = 1.0
            i += 1
