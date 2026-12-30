"""Python copy of the mouse that explores first and then runs (`mauze-ai-v4`).

It mirrors `src/core/ai/exploreMap.ts`, `src/core/ai/openingFeatures.ts` and `src/core/solvers/huntSolver.ts`: the same
maze and the same scores give the same walk. `test_hunt.py` checks that against fixtures the TypeScript code wrote.

The mazes come from `npm run mazes`, which builds them with the app's own code, so there is no copy of that here.
A game is one table of numbers per cell plus a short list of counters. Copying the two copies the whole game, which is
how the training tries several openings from the same moment.
"""

from __future__ import annotations

from pathlib import Path
from typing import NamedTuple

import numpy as np
from numba import njit

FEATURES = 22

# Rows of the table of a game, one number per cell
WALLS = 0  # known walls, on both sides of each
VISITED = 1
ENTERED_AT = 2  # the step on which the mouse first stood here
TO_EXIT = 3  # steps to the exit if every unseen wall were open
FROM_START = 4  # the same from the start, once the mouse has found the exit
KNOWN_FROM_START = 5  # steps from the start along openings the mouse knows
EXIT_AREA = 6  # 1 if the exit could be reached from here without crossing a visited cell
OPENINGS_AT = 7  # openings that lead out of this cell
WAY_BACK = 8  # for a cell that leads to no opening any more except back the way it is left: that way, else -2
SEEN_NEARBY = 9  # visited cells among those at most 3 columns and 3 rows away
OPENINGS = 10  # not per cell: the openings in the order the mouse came across them, each as cell * 4 + direction
ROWS = 11

IN_USE = -2  # in WAY_BACK
NEARBY = 3

# Counters of a game
CELL = 0
HEADING = 1  # -1 before the first step
STEPS = 2
OPENING_COUNT = 3
EXIT_AREA_CELLS = 4
START = 5
EXIT = 6
WIDTH = 7
COUNTERS = 8

FAR = 0x3FFFFFFF


class Maze(NamedTuple):
    walls: np.ndarray
    width: int
    start: int
    exit: int
    shortest: int
    routes: int


def read_mazes(path: Path | str) -> list[Maze]:
    """The mazes of a file that `npm run mazes` wrote: five little-endian int32 and one byte per cell for each."""
    data = Path(path).read_bytes()
    mazes, at = [], 0
    while at < len(data):
        width, start, exit_, shortest, routes = np.frombuffer(data, "<i4", 5, at).tolist()
        at += 20
        walls = np.frombuffer(data, np.uint8, width * width, at)
        at += width * width
        mazes.append(Maze(walls, width, start, exit_, shortest, routes))
    return mazes


# --- What the mouse knows (src/core/ai/exploreMap.ts) -----------------------------------------


@njit(cache=True)
def _search(steps, walls, target, width, queue):
    """Fill `steps` with the distance to `target` through everything that is not a known wall."""
    offsets = (-width, 1, width, -1)
    steps[:] = FAR
    steps[target] = 0
    queue[0] = target
    head, tail = 0, 1
    while head < tail:
        cell = queue[head]
        head += 1
        for d in range(4):
            if walls[cell] >> d & 1:
                continue
            beyond = cell + offsets[d]
            if steps[beyond] == FAR:
                steps[beyond] = steps[cell] + 1
                queue[tail] = beyond
                tail += 1


@njit(cache=True)
def _lengthen(steps, walls, changed, count, width, scratch):
    """Update `steps` after new walls at the first `count` cells of `changed` (src/core/ai/hopefulDistances.ts)."""
    first, following, waiting, queue = scratch[0], scratch[1], scratch[2], scratch[3]
    offsets = (-width, 1, width, -1)
    total = steps.shape[0]

    # Drop every distance that no neighbour backs up any more.
    nearest, farthest = total, 0
    for i in range(count):
        cell = changed[i]
        at = steps[cell]
        if at == 0 or at == FAR or waiting[cell]:
            continue
        waiting[cell] = 1
        following[cell] = first[at]
        first[at] = cell
        nearest = min(nearest, at)
        farthest = max(farthest, at)
    lost = 0
    distance = nearest
    while distance <= farthest:
        cell = first[distance]
        if cell == -1:
            distance += 1
            continue
        first[distance] = following[cell]
        waiting[cell] = 0
        mask = walls[cell]
        keeps = False
        for d in range(4):
            if not mask >> d & 1 and steps[cell + offsets[d]] == distance - 1:
                keeps = True
                break
        if keeps:
            continue
        steps[cell] = FAR
        queue[lost] = cell
        lost += 1
        for d in range(4):
            if mask >> d & 1:
                continue
            beyond = cell + offsets[d]
            if steps[beyond] != distance + 1 or waiting[beyond]:
                continue
            waiting[beyond] = 1
            following[beyond] = first[distance + 1]
            first[distance + 1] = beyond
            farthest = max(farthest, distance + 1)
    if lost == 0:
        return

    # Search those cells again, from all the cells around them at once.
    nearest, farthest = total, 0
    for i in range(lost):
        cell = queue[i]
        at = FAR
        for d in range(4):
            if not walls[cell] >> d & 1:
                at = min(at, steps[cell + offsets[d]] + 1)
        if at >= FAR:
            continue
        waiting[cell] = 1
        following[cell] = first[at]
        first[at] = cell
        nearest = min(nearest, at)
        farthest = max(farthest, at)
    head = tail = 0
    distance = nearest
    while distance <= farthest or head < tail:
        cell = first[distance]
        while cell != -1:
            first[distance] = following[cell]
            waiting[cell] = 0
            if steps[cell] == FAR:
                steps[cell] = distance
                queue[tail] = cell
                tail += 1
            cell = first[distance]
        end = tail
        while head < end:
            cell = queue[head]
            head += 1
            for d in range(4):
                if walls[cell] >> d & 1:
                    continue
                beyond = cell + offsets[d]
                if steps[beyond] == FAR:
                    steps[beyond] = distance + 1
                    queue[tail] = beyond
                    tail += 1
        distance += 1


@njit(cache=True)
def new_scratch(total):
    """Working space for one game after the other: linked lists, a queue, and distances from the mouse."""
    scratch = np.zeros((5, total + 1), dtype=np.int32)
    scratch[0] = -1
    return scratch


@njit(cache=True)
def _may_cut(area, cell, width):
    """Whether the neighbours of `cell` in the area around the exit are not all joined by way of its corners"""
    x, y = cell % width, cell // width
    ring = np.zeros(8, dtype=np.int64)
    for i in range(8):
        column, row = x + (0, 1, 1, 1, 0, -1, -1, -1)[i], y + (-1, -1, 0, 1, 1, 1, 0, -1)[i]
        if 0 <= column < width and 0 <= row < width:
            ring[i] = area[row * width + column]
    sides = joined = 0
    for i in range(0, 8, 2):
        sides += ring[i]
        joined += ring[i] and ring[i + 1] and ring[(i + 2) % 8]
    return sides - joined > 1


@njit(cache=True)
def _retire(table, cell, width):
    """Mark `cell` if at most one way on is left from it, and then each cell along that way that this leaves the same."""
    walls, visited, way_back = table[WALLS], table[VISITED], table[WAY_BACK]
    offsets = (-width, 1, width, -1)
    while cell != -1 and way_back[cell] == IN_USE and table[OPENINGS_AT, cell] == 0:
        ways, way = 0, -1
        for d in range(4):
            if walls[cell] >> d & 1:
                continue
            beyond = cell + offsets[d]
            if visited[beyond] and way_back[beyond] == IN_USE:
                ways += 1
                way = beyond
        if ways > 1:
            return
        way_back[cell] = way
        cell = way


@njit(cache=True)
def _enter(maze, table, game, scratch):
    """The mouse stands in a cell for the first time, sees its walls and updates what it knows."""
    cell, width, start, exit_ = game[CELL], game[WIDTH], game[START], game[EXIT]
    walls, visited, known = table[WALLS], table[VISITED], table[KNOWN_FROM_START]
    offsets = (-width, 1, width, -1)
    queue = scratch[3]
    visited[cell] = 1
    table[ENTERED_AT, cell] = game[STEPS]
    x, y = cell % width, cell // width
    for row in range(max(0, y - NEARBY), min(width, y + NEARBY + 1)):
        for column in range(max(0, x - NEARBY), min(width, x + NEARBY + 1)):
            table[SEEN_NEARBY, row * width + column] += 1

    changed = np.empty(5, dtype=np.int64)
    changed[0] = cell
    count = 1
    for d in range(4):
        if maze[cell] >> d & 1 and not walls[cell] >> d & 1:
            beyond = cell + offsets[d]
            walls[cell] |= 1 << d
            walls[beyond] |= 1 << (d + 2 & 3)
            changed[count] = beyond
            count += 1
    if count > 1:
        _lengthen(table[TO_EXIT], walls, changed, count, width, scratch)
        if visited[exit_] and cell != exit_:
            _lengthen(table[FROM_START], walls, changed, count, width, scratch)
    if cell == exit_:
        _search(table[FROM_START], walls, start, width, queue)

    # Known ways from the start can only get shorter.
    for d in range(4):
        if not walls[cell] >> d & 1:
            known[cell] = min(known[cell], known[cell + offsets[d]] + 1)
    queue[0] = cell
    head, tail = 0, 1
    while head < tail:
        at = queue[head]
        head += 1
        for d in range(4):
            if walls[at] >> d & 1:
                continue
            beyond = at + offsets[d]
            if not visited[at] and not visited[beyond]:
                continue
            if known[beyond] > known[at] + 1:
                known[beyond] = known[at] + 1
                queue[tail % queue.shape[0]] = beyond
                tail += 1

    area = table[EXIT_AREA]
    if visited[exit_]:
        game[EXIT_AREA_CELLS] = 0
    elif area[cell]:
        area[cell] = 0
        game[EXIT_AREA_CELLS] -= 1
        if _may_cut(area, cell, width):
            area[:] = 0
            area[exit_] = 1
            queue[0] = exit_
            head, tail = 0, 1
            while head < tail:
                at = queue[head]
                head += 1
                for d in range(4):
                    if walls[at] >> d & 1:
                        continue
                    beyond = at + offsets[d]
                    if not visited[beyond] and not area[beyond]:
                        area[beyond] = 1
                        queue[tail] = beyond
                        tail += 1
            game[EXIT_AREA_CELLS] = tail

    openings, kept = table[OPENINGS], 0
    for i in range(game[OPENING_COUNT]):
        opening = openings[i]
        if (opening >> 2) + offsets[opening & 3] != cell:
            openings[kept] = opening
            kept += 1
    table[WAY_BACK, cell] = IN_USE
    for d in range(4):
        if not walls[cell] >> d & 1 and not visited[cell + offsets[d]]:
            openings[kept] = cell * 4 + d
            table[OPENINGS_AT, cell] += 1
            kept += 1
    game[OPENING_COUNT] = kept
    for d in range(4):
        beyond = cell + offsets[d]
        if not walls[cell] >> d & 1 and visited[beyond]:
            table[OPENINGS_AT, beyond] -= 1
            _retire(table, beyond, width)
    _retire(table, cell, width)


@njit(cache=True)
def new_game(maze, width, start, exit_, scratch):
    total = maze.shape[0]
    table = np.zeros((ROWS, total), dtype=np.int32)
    game = np.zeros(COUNTERS, dtype=np.int64)
    game[CELL], game[HEADING], game[START], game[EXIT], game[WIDTH] = start, -1, start, exit_, width
    game[EXIT_AREA_CELLS] = total
    for cell in range(total):
        if cell < width:
            table[WALLS, cell] |= 1
        if cell % width == width - 1:
            table[WALLS, cell] |= 2
        if cell >= total - width:
            table[WALLS, cell] |= 4
        if cell % width == 0:
            table[WALLS, cell] |= 8
    _search(table[TO_EXIT], table[WALLS], exit_, width, scratch[3])
    table[KNOWN_FROM_START] = FAR
    table[KNOWN_FROM_START, start] = 0
    table[EXIT_AREA] = 1
    _enter(maze, table, game, scratch)
    return table, game


@njit(cache=True)
def openings_worth_trying(table, game, scratch, worth):
    """Put the openings that still count in `worth`, as cell * 4 + direction, and return how many there are."""
    cell, width, start, exit_ = game[CELL], game[WIDTH], game[START], game[EXIT]
    walls, visited, to_exit, from_start = table[WALLS], table[VISITED], table[TO_EXIT], table[FROM_START]
    offsets = (-width, 1, width, -1)
    openings, count = table[OPENINGS], 0
    if visited[exit_]:
        best = table[KNOWN_FROM_START, exit_]
        if from_start[exit_] == best:
            return 0
        kept = 0
        for i in range(game[OPENING_COUNT]):
            at = openings[i] >> 2
            beyond = at + offsets[openings[i] & 3]
            if from_start[beyond] + to_exit[beyond] >= best:
                table[OPENINGS_AT, at] -= 1
                _retire(table, at, width)
                continue
            openings[kept] = openings[i]
            kept += 1
            if to_exit[beyond] < to_exit[at]:
                worth[count] = openings[i]
                count += 1
        game[OPENING_COUNT] = kept
    else:
        for i in range(game[OPENING_COUNT]):
            if table[EXIT_AREA, (openings[i] >> 2) + offsets[openings[i] & 3]]:
                worth[count] = openings[i]
                count += 1

    # Steps from the mouse to every cell that it could cross on its way to an opening
    queue, from_mouse, way_back = scratch[3], scratch[4], table[WAY_BACK]
    from_mouse[:] = -1
    from_mouse[cell] = 0
    while way_back[cell] >= 0:
        from_mouse[way_back[cell]] = from_mouse[cell] + 1
        cell = way_back[cell]
    queue[0] = cell
    head, tail = 0, 1
    while head < tail:
        at = queue[head]
        head += 1
        for d in range(4):
            if walls[at] >> d & 1:
                continue
            beyond = at + offsets[d]
            if visited[beyond] and way_back[beyond] == IN_USE and from_mouse[beyond] < 0:
                from_mouse[beyond] = from_mouse[at] + 1
                queue[tail] = beyond
                tail += 1
    return count


# --- What a model sees (src/core/ai/openingFeatures.ts) ---------------------------------------


@njit(cache=True)
def describe(table, game, scratch, worth, count, out):
    """Write the `FEATURES` numbers of each opening in `worth` to the rows of `out`."""
    cell, width, exit_ = game[CELL], game[WIDTH], game[EXIT]
    walls, visited, to_exit, from_start = table[WALLS], table[VISITED], table[TO_EXIT], table[FROM_START]
    known, from_mouse = table[KNOWN_FROM_START], scratch[4]
    offsets = (-width, 1, width, -1)
    total = walls.shape[0]
    length = 2 * width
    found = visited[exit_] == 1
    exit_x, exit_y = exit_ % width, exit_ // width
    shortest = nearest = closest = FAR
    for i in range(count):
        at = worth[i] >> 2
        from_mouse_i = from_mouse[at] + 1
        to_exit_i = to_exit[at + offsets[worth[i] & 3]]
        shortest = min(shortest, from_mouse_i + to_exit_i)
        nearest = min(nearest, from_mouse_i)
        closest = min(closest, to_exit_i)

    for i in range(count):
        at, d = worth[i] >> 2, worth[i] & 3
        beyond = at + offsets[d]
        x, y = beyond % width, beyond // width
        mouse_steps, exit_steps = from_mouse[at] + 1, to_exit[beyond]
        longer = mouse_steps + exit_steps - shortest
        manhattan = abs(exit_x - x) + abs(exit_y - y)
        open_sides = 0
        for side in range(4):
            open_sides += not walls[beyond] >> side & 1
        columns = min(width, x + NEARBY + 1) - max(0, x - NEARBY)
        rows = min(width, y + NEARBY + 1) - max(0, y - NEARBY)
        dx, dy = (0, 1, 0, -1)[d], (-1, 0, 1, 0)[d]
        straight = np.sqrt((exit_x - x) ** 2 + (exit_y - y) ** 2)

        f = out[i]
        f[0] = mouse_steps / length
        f[1] = exit_steps / length
        f[2] = (known[at] + 1) / length
        f[3] = longer / length
        f[4] = (mouse_steps - nearest) / length
        f[5] = (exit_steps - closest) / length
        f[6] = mouse_steps == 1
        f[7] = at == cell and d == game[HEADING]
        f[8] = np.log(mouse_steps) / 5
        f[9] = np.log(exit_steps + 1) / 5
        f[10] = manhattan / length
        f[11] = (exit_steps - manhattan) / length
        f[12] = open_sides / 3
        f[13] = table[SEEN_NEARBY, beyond] / (columns * rows)
        f[14] = found
        f[15] = (known[exit_] - from_start[beyond] - exit_steps) / length if found else 0.0
        f[16] = (dx * (exit_x - x) + dy * (exit_y - y)) / straight if straight > 0 else 0.0
        f[17] = np.log(game[STEPS] - table[ENTERED_AT, at] + 1) / 8
        f[18] = game[EXIT_AREA_CELLS] / total
        f[19] = np.log(count) / 5
        f[20] = np.log(width / 15) / 2
        f[21] = np.log(longer + 1) / 5


@njit(cache=True)
def score(features, weights, sizes, layers):
    """One number for one opening.

    `weights` holds the layers of a ReLU network one after the other: for each input its weight to every output, and then
    the biases. `layers` is working space with a row for the values of each layer.
    """
    values, at = features, 0
    last = sizes.shape[0] - 2
    for layer in range(last + 1):
        inputs, outputs = sizes[layer], sizes[layer + 1]
        following = layers[layer, :outputs]
        bias = at + inputs * outputs
        for o in range(outputs):
            following[o] = weights[bias + o]
        for i in range(inputs):
            value = values[i]
            if value == 0:
                continue
            row = weights[at + i * outputs : at + (i + 1) * outputs]
            for o in range(outputs):
                following[o] += row[o] * value
        if layer < last:
            for o in range(outputs):
                if following[o] < 0:
                    following[o] = 0
        values, at = following, bias + outputs
    return values[0]


# --- A whole game (src/core/solvers/huntSolver.ts) --------------------------------------------


@njit(cache=True)
def choose_by_flood_fill(table, game, scratch, worth, count):
    from_mouse, to_exit, width = scratch[4], table[TO_EXIT], game[WIDTH]
    offsets = (-width, 1, width, -1)
    best, best_steps, best_from_mouse, best_ahead = 0, FAR, FAR, False
    for i in range(count):
        at, d = worth[i] >> 2, worth[i] & 3
        mouse_steps = from_mouse[at] + 1
        steps = mouse_steps + to_exit[at + offsets[d]]
        ahead = at == game[CELL] and d == game[HEADING]
        if (steps, mouse_steps, not ahead) < (best_steps, best_from_mouse, not best_ahead):
            best, best_steps, best_from_mouse, best_ahead = i, steps, mouse_steps, ahead
    return best


@njit(cache=True)
def choose_by_score(features, count, weights, sizes):
    best, lowest = 0, np.inf
    layers = np.empty((sizes.shape[0] - 1, sizes.max()), dtype=np.float32)
    for i in range(count):
        value = score(features[i], weights, sizes, layers)
        if value < lowest:
            best, lowest = i, value
    return best


@njit(cache=True)
def walk_through(maze, table, game, scratch, opening):
    """Take the shortest visited way to `opening` and step through it. Every other opening's distance goes stale."""
    width = game[WIDTH]
    game[STEPS] += scratch[4, opening >> 2] + 1
    game[HEADING] = opening & 3
    game[CELL] = (opening >> 2) + (-width, 1, width, -1)[opening & 3]
    _enter(maze, table, game, scratch)


@njit(cache=True)
def finish(maze, table, game, scratch, weights, sizes, worth, features):
    """Play on until the shortest route is proven. Returns every step so far plus the walk back to the start.

    Without `weights`, flood fill makes the choices.
    """
    while True:
        count = openings_worth_trying(table, game, scratch, worth)
        if count == 0:
            return game[STEPS] + table[KNOWN_FROM_START, game[CELL]]
        if count == 1:
            choice = 0
        elif weights.shape[0] == 0:
            choice = choose_by_flood_fill(table, game, scratch, worth, count)
        else:
            describe(table, game, scratch, worth, count, features)
            choice = choose_by_score(features, count, weights, sizes)
        walk_through(maze, table, game, scratch, worth[choice])


@njit(cache=True)
def play(maze, width, start, exit_, weights, sizes):
    """One whole game: steps explored, steps walked back, steps of the fast run."""
    total = maze.shape[0]
    scratch = new_scratch(total)
    worth = np.empty(total, dtype=np.int32)
    features = np.empty((total, FEATURES), dtype=np.float32)
    table, game = new_game(maze, width, start, exit_, scratch)
    steps = finish(maze, table, game, scratch, weights, sizes, worth, features)
    return game[STEPS], steps - game[STEPS], table[KNOWN_FROM_START, exit_]


FLOOD_FILL = (np.zeros(0, dtype=np.float32), np.zeros(1, dtype=np.int64))
