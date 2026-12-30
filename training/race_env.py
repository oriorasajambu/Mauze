"""Python copy of the mouse that races the clock (`mauze-ai-v5`).

It mirrors `src/core/driveSearch.ts`, `src/core/ai/raceMap.ts`, `src/core/ai/lookoutFeatures.ts` and
`src/core/solvers/raceSolver.ts`: the same maze and the same scores give the same walk. `test_race.py` checks that against
fixtures the TypeScript code wrote.

A game is one table of numbers per cell, a short list of counters and a clock. Copying the three copies the whole game,
which is how the training tries several lookouts from the same moment.
"""

from __future__ import annotations

from typing import NamedTuple

import numpy as np
from numba import njit

from hunt_env import FAR, _lengthen, _may_cut, _search, score

FEATURES = 24
SIGHT_CELLS = 7
MOST_LOOKOUTS = 16

# Rows of the table of a game, one number per cell
WALLS = 0  # known walls, on both sides of each
NOT_OPEN = 1  # the same, but a wall nobody has seen counts as one
NOT_WORTH = 2  # as NOT_OPEN, and without the ways into cells that lead nowhere any more except back
KNOWN_FROM_START = 3  # steps from the start along openings the mouse knows
TO_EXIT = 4  # steps to the exit if every unseen wall were open
TO_START = 5  # the same to the start, while the mouse rules out shorter routes from the exit
EXIT_AREA = 6  # 1 if the exit could be reached from here without crossing a cell the mouse knows a way to
UNSEEN = 7  # not per cell: the cells with a known way to them, except those found to have no unseen wall
KNOWN_FROM_EXIT = 8  # as KNOWN_FROM_START from the exit, together with TO_START
ROWS = 9

# Counters of a game
CELL = 0
SIDE = 1  # the direction the mouse came into its cell, or -1 at the start
START = 2
EXIT = 3
WIDTH = 4
UNSEEN_COUNT = 5
EXIT_AREA_CELLS = 6
PROVES_FROM_EXIT = 7  # 1 while the rows KNOWN_FROM_EXIT and TO_START are kept
KNOWS_LEAST = 8  # 1 once `Scratch.least` is filled for this game
HEADING = 9  # of the straight the mouse is on: 0 to 3 for a side, 4 to 7 for a diagonal
HAS_STOPPED = 10  # 1 if the mouse stopped to look when it came into its cell
LOOKOUTS = 11  # how many cells were worth a look at the last choice, which can be more than the mouse chooses from
COUNTERS = 12

# The clock of a game, for the walk so far without the straight the mouse is on, and the length of that one
SECONDS = 0
STRAIGHT = 1

NO_STEP = -1
NOT_WAITING = -1
FINAL = -2
# In place of the first side of a straight: the half cell into the goal, and the mouse's own place
INTO_GOAL = -2
MOUSE = -3
SAME_TIME = 1e-9
CORNER = np.sqrt(0.5)
NOTHING = np.zeros(0)
UNMARKED = np.zeros(0, dtype=np.uint8)

# The rules of `src/core/driving.ts`
CELL_METERS = 0.18
TURN_SPEED = 1.8
TOP_SPEED = 5
ACCELERATION = 18
NEW_CELL_SECONDS = 0.3
TURN_ROUND_SECONDS = 0.3


@njit(cache=True)
def straight_seconds(cells):
    meters = cells * CELL_METERS
    reached = np.sqrt(TURN_SPEED**2 + ACCELERATION * meters)
    if reached <= TOP_SPEED:
        return (2 * (reached - TURN_SPEED)) / ACCELERATION
    spent_on_speed = (TOP_SPEED**2 - TURN_SPEED**2) / ACCELERATION
    return (2 * (TOP_SPEED - TURN_SPEED)) / ACCELERATION + (meters - spent_on_speed) / TOP_SPEED


class Scratch(NamedTuple):
    """Working space for one game after the other"""

    lists: np.ndarray  # as `hunt_env.new_scratch`
    is_lookout: np.ndarray
    # The search of `src/core/driveSearch.ts`. A place is cell * 4 + side, and the last one the middle of the goal's cell.
    seconds: np.ndarray
    total: np.ndarray
    came_from: np.ndarray
    crossed: np.ndarray
    heap: np.ndarray
    heap_index: np.ndarray
    waiting: np.ndarray  # a single number
    straights: np.ndarray
    before: np.ndarray
    along_cells: np.ndarray
    along_corners: np.ndarray
    from_middle: np.ndarray
    least: np.ndarray  # for each place, the least seconds from there to the exit
    path: np.ndarray


@njit(cache=True)
def new_scratch(total, width):
    lists = np.zeros((5, total + 1), dtype=np.int32)
    lists[0] = -1
    places = total * 4 + 1
    longest = 2 * width + 1
    along_cells, along_corners, from_middle = np.zeros(longest), np.zeros(longest), np.zeros(longest)
    for i in range(longest):
        along_cells[i] = straight_seconds(i)
        along_corners[i] = straight_seconds(i * CORNER)
        from_middle[i] = straight_seconds(max(0.0, i - 0.5))
    return Scratch(
        lists,
        np.zeros(total, dtype=np.uint8),
        np.zeros(places),
        np.zeros(places),
        np.zeros(places, dtype=np.int64),
        np.zeros(places, dtype=np.int64),
        np.zeros(places, dtype=np.int64),
        np.zeros(places, dtype=np.int64),
        np.zeros(1, dtype=np.int64),
        np.zeros((5, 4), dtype=np.int64),
        np.zeros(5),
        along_cells,
        along_corners,
        from_middle,
        np.zeros(places),
        np.zeros(total, dtype=np.int32),
    )


# --- The search for the quickest drive (src/core/driveSearch.ts) ------------------------------


@njit(cache=True)
def _drive_on(s, closed, width, goal, least, limit, marked, starts):
    """Go on, nearest first, to the next place in a marked cell or the middle of the goal. -1 if there is none.

    `starts` counts the straights of `_start_from` that wait in `s.straights`. All of the search is in this one function,
    because Numba spends more time on handing these arrays to another one than on the search itself.
    """
    seconds, total, came_from, crossed = s.seconds, s.total, s.came_from, s.crossed
    heap, heap_index = s.heap, s.heap_index
    along_cells, along_corners, from_middle = s.along_cells, s.along_corners, s.from_middle
    # To drive from here: the cell, the two sides to cross in turn, and the place where the straight starts
    straights, before = s.straights, s.before
    offsets = (-width, 1, width, -1)
    target = closed.shape[0] * 4
    has_least, has_marks = least.shape[0] > 0, marked.shape[0] > 0
    waiting = s.waiting[0]
    while True:
        for i in range(starts):
            cell, first, second, origin = straights[i]
            is_into_goal, is_mouse = first == INTO_GOAL, first == MOUSE
            straight = along_corners if first != second else from_middle if origin == NO_STEP else along_cells
            crossing = NO_STEP if is_mouse else second * 5 if is_into_goal else first * 4 + second
            side, openings = first, 1
            while True:
                if is_mouse:
                    place, at = (target if second == NO_STEP else cell * 4 + second), before[i]
                elif is_into_goal:
                    place, at = target, before[i]
                else:
                    if closed[cell] >> side & 1:
                        break
                    cell += offsets[side]
                    place, at = cell * 4 + side, before[i] + straight[openings]
                    side = first + second - side
                while True:
                    # Reach that place at that time.
                    in_total = at + least[place] if has_least else at
                    if at < seconds[place] and heap_index[place] != FINAL and in_total < limit:
                        total[place] = in_total
                        seconds[place] = at
                        came_from[place] = origin
                        crossed[place] = crossing
                        index = heap_index[place]
                        if index == NOT_WAITING:
                            index = waiting
                            waiting += 1
                        while index > 0:
                            above = (index - 1) >> 1
                            if total[heap[above]] <= in_total:
                                break
                            heap[index] = heap[above]
                            heap_index[heap[index]] = index
                            index = above
                        heap[index] = place
                        heap_index[place] = index
                    if is_mouse or cell != goal or first != second or place == target:
                        break
                    # On into the middle of the goal, without a new start for the last half cell
                    at = before[i] + (along_cells[openings] if origin == NO_STEP else from_middle[openings + 1])
                    place = target
                if is_mouse or is_into_goal:
                    break
                openings += 1

        if starts > 0 and straights[0, 3] != NO_STEP and has_marks and marked[straights[0, 3] >> 2]:
            s.waiting[0] = waiting
            return straights[0, 3]
        if waiting == 0:
            s.waiting[0] = 0
            return -1

        quickest = heap[0]
        waiting -= 1
        if waiting > 0:
            place = heap[waiting]
            index, below = 0, 1
            while below < waiting:
                if below + 1 < waiting and total[heap[below + 1]] < total[heap[below]]:
                    below += 1
                if total[place] <= total[heap[below]]:
                    break
                heap[index] = heap[below]
                heap_index[heap[index]] = index
                index = below
                below = 2 * index + 1
            heap[index] = place
            heap_index[place] = index
        heap_index[quickest] = FINAL
        if quickest == target:
            s.waiting[0] = waiting
            return quickest

        cell, ahead, at = quickest >> 2, quickest & 3, seconds[quickest]
        crossing = crossed[quickest]
        came_through = NO_STEP if crossing == NO_STEP else (crossing >> 2) + (crossing & 3) - ahead
        starts = 0
        if cell == goal:
            straights[0] = (cell, INTO_GOAL, ahead, quickest)
            before[0] = at + from_middle[1]
            starts = 1
        for turn in (0, 1, 3):
            first = (ahead + turn) % 4
            if first != came_through:
                straights[starts] = (cell, first, ahead, quickest)
                before[starts] = at
                starts += 1


@njit(cache=True)
def _start_from(s, cell, side, goal):
    """Clear the search and line up the straights from the mouse. Returns how many, for the first `_drive_on`."""
    s.seconds[:] = np.inf
    s.heap_index[:] = NOT_WAITING
    s.waiting[0] = 0
    s.before[:] = 0
    if side < 0:
        s.straights[0] = (cell, MOUSE, NO_STEP, NO_STEP)
        is_there = int(cell == goal)
        for d in range(4):
            s.straights[is_there + d] = (cell, d, d, NO_STEP)
        return is_there + 4
    back = (side + 2) % 4
    s.straights[0] = (cell, MOUSE, side, NO_STEP)
    s.straights[1] = (cell, back, back, NO_STEP)
    s.before[1] = s.from_middle[1] + TURN_ROUND_SECONDS
    return 2


@njit(cache=True)
def _seconds_to(s, closed, width, cell, side, goal, least, limit):
    """The seconds from the mouse to the middle of `goal`, or infinity if there is no such drive"""
    starts = _start_from(s, cell, side, goal)
    place = _drive_on(s, closed, width, goal, least, limit, UNMARKED, starts)
    return np.inf if place == -1 else s.seconds[place]


@njit(cache=True)
def _find_least_seconds(s, closed, width, cell):
    """Fill `least` with the seconds from each place to the middle of `cell`."""
    _seconds_to(s, closed, width, cell, -1, -1, NOTHING, np.inf)
    offsets = (-width, 1, width, -1)
    target = s.seconds.shape[0] - 1
    s.least[:] = np.inf
    s.least[target] = 0
    for place in range(target):
        if s.seconds[place] < np.inf:
            s.least[((place >> 2) - offsets[place & 3]) * 4 + (place & 3 ^ 2)] = s.seconds[place]


@njit(cache=True)
def _path_to(s, width, origin, place, goal):
    """Write the cells that the quickest drive to `place` enters to `path`, in order. Returns how many there are."""
    offsets = (-width, 1, width, -1)
    target = s.seconds.shape[0] - 1
    straights = 0
    ends = s.lists[4]
    at = place
    while at != NO_STEP and s.crossed[at] != NO_STEP:
        ends[straights] = at
        straights += 1
        at = s.came_from[at]
    length, cell = 0, origin
    for i in range(straights - 1, -1, -1):
        end = ends[i]
        first, second = s.crossed[end] >> 2, s.crossed[end] & 3
        side = first
        crossings = 0
        while True:
            came = first + second - side
            if end == target:
                if cell == goal:
                    break
            elif crossings > 0 and end == cell * 4 + came:
                break
            cell += offsets[side]
            s.path[length] = cell
            length += 1
            crossings += 1
            side = first + second - side
    return length


# --- What the mouse knows (src/core/ai/raceMap.ts) --------------------------------------------


@njit(cache=True)
def _remove_from_exit_area(table, game, s, cell):
    """src/core/ai/exitArea.ts"""
    area, width, exit_ = table[EXIT_AREA], game[WIDTH], game[EXIT]
    if not area[cell]:
        return
    area[cell] = 0
    game[EXIT_AREA_CELLS] -= 1
    if cell == exit_ or not _may_cut(area, cell, width):
        return
    offsets, queue, walls = (-width, 1, width, -1), s.lists[3], table[WALLS]
    area[exit_] = 2
    queue[0] = exit_
    head, tail = 0, 1
    while head < tail:
        at = queue[head]
        head += 1
        for d in range(4):
            if walls[at] >> d & 1:
                continue
            beyond = at + offsets[d]
            if area[beyond] == 1:
                area[beyond] = 2
                queue[tail] = beyond
                tail += 1
    for i in range(area.shape[0]):
        area[i] = area[i] == 2
    game[EXIT_AREA_CELLS] = tail


@njit(cache=True)
def _shorten(table, game, s, row, cell, steps):
    if row == KNOWN_FROM_START and table[row, cell] == FAR:
        table[UNSEEN, game[UNSEEN_COUNT]] = cell
        game[UNSEEN_COUNT] += 1
        _remove_from_exit_area(table, game, s, cell)
    table[row, cell] = steps


@njit(cache=True)
def _find_way_to(table, game, s, row, cell, steps):
    """src/core/ai/knownSteps.ts, with `row` for the end where the steps start"""
    known, not_open, width = table[row], table[NOT_OPEN], game[WIDTH]
    if steps >= known[cell]:
        return
    offsets, queue = (-width, 1, width, -1), s.lists[4]
    _shorten(table, game, s, row, cell, steps)
    queue[0] = cell
    head, tail = 0, 1
    while head < tail:
        at = queue[head % queue.shape[0]]
        head += 1
        for d in range(4):
            if not_open[at] >> d & 1:
                continue
            beyond = at + offsets[d]
            if known[beyond] <= known[at] + 1:
                continue
            _shorten(table, game, s, row, beyond, known[at] + 1)
            queue[tail % queue.shape[0]] = beyond
            tail += 1


@njit(cache=True)
def _connect(table, game, s, row, cell, beyond):
    _find_way_to(table, game, s, row, beyond, table[row, cell] + 1)
    _find_way_to(table, game, s, row, cell, table[row, beyond] + 1)


@njit(cache=True)
def _pick_end(table, game, s):
    """Rule out shorter routes from the exit if it has a single way in, and otherwise from the start."""
    exit_, width = game[EXIT], game[WIDTH]
    ways_in = 0
    for d in range(4):
        ways_in += not table[NOT_OPEN, exit_] >> d & 1
    if ways_in > 1:
        game[PROVES_FROM_EXIT] = 0
    elif not game[PROVES_FROM_EXIT]:
        game[PROVES_FROM_EXIT] = 1
        table[KNOWN_FROM_EXIT] = FAR
        _find_way_to(table, game, s, KNOWN_FROM_EXIT, exit_, 0)
        _search(table[TO_START], table[WALLS], game[START], width, s.lists[3])


@njit(cache=True)
def _look(maze, table, game, s):
    """The mouse comes into its cell and sees. Returns whether it saw anything new."""
    width, cell, side = game[WIDTH], game[CELL], game[SIDE]
    offsets = (-width, 1, width, -1)
    walls = table[WALLS]
    changed = np.empty(8 + 6, dtype=np.int64)
    count, saw_opening = 0, False
    for line in range(1 if side < 0 else 4):
        # First the four sides of its cell, then straight on and along the corners to both sides
        first = side if line < 2 else (side + (1 if line == 2 else 3)) % 4
        length = 4 if line == 0 else SIGHT_CELLS + 1 if line == 1 else 2 * SIGHT_CELLS
        at = cell
        for i in range(length):
            d = i if line == 0 else side if i % 2 else first
            is_wall = maze[at] >> d & 1
            beyond = at + offsets[d]
            if is_wall:
                if not walls[at] >> d & 1:
                    walls[at] |= 1 << d
                    walls[beyond] |= 1 << (d ^ 2)
                    changed[count], changed[count + 1] = at, beyond
                    count += 2
            elif table[NOT_OPEN, at] >> d & 1:
                for row in (NOT_OPEN, NOT_WORTH):
                    table[row, at] &= ~(1 << d)
                    table[row, beyond] &= ~(1 << (d ^ 2))
                saw_opening = True
                _connect(table, game, s, KNOWN_FROM_START, at, beyond)
                if game[PROVES_FROM_EXIT]:
                    _connect(table, game, s, KNOWN_FROM_EXIT, at, beyond)
            if line > 0:
                if is_wall:
                    break
                at = beyond

    if count > 0:
        _lengthen(table[TO_EXIT], walls, changed, count, width, s.lists)
        if game[PROVES_FROM_EXIT]:
            _lengthen(table[TO_START], walls, changed, count, width, s.lists)
    if table[KNOWN_FROM_START, game[EXIT]] != FAR:
        _pick_end(table, game, s)
    return saw_opening or count > 0


@njit(cache=True)
def _close_if_used_up(table, width, cell):
    offsets = (-width, 1, width, -1)
    while table[NOT_OPEN, cell] == table[WALLS, cell]:
        ways, way = 0, -1
        for d in range(4):
            if not table[NOT_WORTH, cell] >> d & 1:
                ways += 1
                way = d
        if ways != 1:
            return
        before, way_in = cell + offsets[way], 1 << (way ^ 2)
        if table[NOT_WORTH, before] & way_in:
            return
        table[NOT_WORTH, before] |= way_in
        cell = before


@njit(cache=True)
def _mark_quicker(table, game, s):
    """Mark the cells on the quickest hopeful drive where it crosses an unseen wall, if it beats the best known one."""
    width, start, exit_ = game[WIDTH], game[START], game[EXIT]
    offsets = (-width, 1, width, -1)
    if not game[KNOWS_LEAST]:
        _find_least_seconds(s, table[WALLS], width, exit_)
        game[KNOWS_LEAST] = 1
    limit = _seconds_to(s, table[NOT_OPEN], width, start, -1, exit_, s.least, np.inf) - SAME_TIME
    if _seconds_to(s, table[WALLS], width, start, -1, exit_, s.least, limit) == np.inf:
        return 0
    count, at = 0, start
    for i in range(_path_to(s, width, start, s.seconds.shape[0] - 1, exit_)):
        beyond = s.path[i]
        d = 0
        while at + offsets[d] != beyond:
            d += 1
        if table[NOT_OPEN, at] >> d & 1:
            for is_beyond in (False, True):
                cell = beyond if is_beyond else at
                if table[KNOWN_FROM_START, cell] != FAR and not s.is_lookout[cell]:
                    s.is_lookout[cell] = 1
                    count += 1
        at = beyond
    return count


@njit(cache=True)
def lookouts_worth_trying(table, game, s, places):
    """Put the places of the lookouts in `places`, the one the mouse can be at soonest first. Returns how many."""
    width = game[WIDTH]
    offsets = (-width, 1, width, -1)
    best = table[KNOWN_FROM_START, game[EXIT]]
    found = best != FAR
    near = table[KNOWN_FROM_EXIT if game[PROVES_FROM_EXIT] else KNOWN_FROM_START]
    far = table[TO_START if game[PROVES_FROM_EXIT] else TO_EXIT]
    can_be_shorter = table[TO_EXIT, game[START]] < best
    unseen = table[UNSEEN]
    marked = kept = 0
    for i in range(game[UNSEEN_COUNT]):
        cell = unseen[i]
        sides = table[NOT_OPEN, cell] & ~table[WALLS, cell]
        if not sides:
            _close_if_used_up(table, width, cell)
            continue
        unseen[kept] = cell
        kept += 1
        if found and (not can_be_shorter or near[cell] + far[cell] > best):
            continue
        for d in range(4):
            if sides >> d & 1:
                beyond = cell + offsets[d]
                if far[beyond] < far[cell] if found else table[EXIT_AREA, beyond]:
                    s.is_lookout[cell] = 1
                    marked += 1
                    break
    game[UNSEEN_COUNT] = kept
    if marked == 0 and found:
        marked = _mark_quicker(table, game, s)

    game[LOOKOUTS] = marked
    count = 0
    starts = _start_from(s, game[CELL], game[SIDE], -1) if marked > 0 else 0
    while count < min(marked, MOST_LOOKOUTS):
        place = _drive_on(s, table[NOT_WORTH], width, -1, NOTHING, np.inf, s.is_lookout, starts)
        starts = 0
        s.is_lookout[place >> 2] = 0
        places[count] = place
        count += 1
    s.is_lookout[:] = 0
    return count


@njit(cache=True)
def new_game(maze, width, start, exit_, s):
    total = maze.shape[0]
    table = np.zeros((ROWS, total), dtype=np.int32)
    game = np.zeros(COUNTERS, dtype=np.int64)
    clock = np.zeros(2)
    game[CELL], game[SIDE], game[START], game[EXIT], game[WIDTH] = start, -1, start, exit_, width
    game[EXIT_AREA_CELLS] = total
    game[HEADING] = -1
    for cell in range(total):
        if cell < width:
            table[WALLS, cell] |= 1
        if cell % width == width - 1:
            table[WALLS, cell] |= 2
        if cell >= total - width:
            table[WALLS, cell] |= 4
        if cell % width == 0:
            table[WALLS, cell] |= 8
    table[NOT_OPEN] = 15
    table[NOT_WORTH] = 15
    table[KNOWN_FROM_START] = FAR
    table[EXIT_AREA] = 1
    _search(table[TO_EXIT], table[WALLS], exit_, width, s.lists[3])
    _find_way_to(table, game, s, KNOWN_FROM_START, start, 0)
    _look(maze, table, game, s)
    return table, game, clock


# --- The clock (timeDiagonalSteps in src/core/driving.ts) -------------------------------------


@njit(cache=True)
def _drive_stretch(game, clock, heading, cells, is_new_start):
    if is_new_start or heading != game[HEADING]:
        clock[SECONDS] += straight_seconds(clock[STRAIGHT])
        clock[STRAIGHT] = 0
        game[HEADING] = heading
    clock[STRAIGHT] += cells


@njit(cache=True)
def _drive_step(game, clock, cell, looks, is_new_leg):
    """Drive into the next cell, and stop to look there if `looks`."""
    width, before = game[WIDTH], game[SIDE]
    offsets = (-width, 1, width, -1)
    side = 0
    while game[CELL] + offsets[side] != cell:
        side += 1
    is_new_start = is_new_leg or game[HAS_STOPPED] == 1
    if before < 0:
        _drive_stretch(game, clock, side, 0.5, True)
    elif side == before:
        _drive_stretch(game, clock, side, 1.0, is_new_start)
    elif side == before ^ 2:
        clock[SECONDS] += TURN_ROUND_SECONDS
        _drive_stretch(game, clock, before, 0.5, is_new_start)
        _drive_stretch(game, clock, side, 0.5, False)
    else:
        corner = before if side == (before + 1) % 4 else side
        _drive_stretch(game, clock, 4 + corner, CORNER, is_new_start)
    if looks:
        clock[SECONDS] += NEW_CELL_SECONDS
    game[HAS_STOPPED] = looks
    game[CELL], game[SIDE] = cell, side


@njit(cache=True)
def explore(maze, table, game, clock, s, place):
    """Drive towards that lookout until the mouse sees something new. `s` must hold the search from the mouse."""
    length = _path_to(s, game[WIDTH], game[CELL], place, -1)
    for i in range(length):
        cell = s.path[i]
        looks = table[NOT_OPEN, cell] != table[WALLS, cell]
        _drive_step(game, clock, cell, looks, False)
        if _look(maze, table, game, s):
            return


@njit(cache=True)
def drive_back(table, game, clock, s):
    """Drive to the middle of the start. Returns the seconds of the whole search."""
    width, start = game[WIDTH], game[START]
    if game[SIDE] < 0:
        return 0.0
    _seconds_to(s, table[NOT_OPEN], width, game[CELL], game[SIDE], start, NOTHING, np.inf)
    length = _path_to(s, width, game[CELL], s.seconds.shape[0] - 1, start)
    for i in range(length):
        _drive_step(game, clock, s.path[i], False, i == 0)
    _drive_stretch(game, clock, game[SIDE], 0.5, game[HAS_STOPPED] == 1)
    return clock[SECONDS] + straight_seconds(clock[STRAIGHT])


# --- What a model sees (src/core/ai/lookoutFeatures.ts) ---------------------------------------

STEP_SECONDS = 0.38  # about what a step takes on a way that is new to the mouse
NEARBY = 3
MOST_HIDDEN = 24
FARTHEST_NEIGHBOUR = 10


@njit(cache=True)
def _hidden_behind(table, width, cell, queue, reached):
    """Cells without a known way to them that lie behind the unseen walls of `cell`, counted up to `MOST_HIDDEN`"""
    offsets = (-width, 1, width, -1)
    known, walls = table[KNOWN_FROM_START], table[WALLS]
    queue[0] = cell
    head, tail = 0, 1
    while head < tail and tail <= MOST_HIDDEN:
        at = queue[head]
        head += 1
        for d in range(4):
            beyond = at + offsets[d]
            if walls[at] >> d & 1 or known[beyond] != FAR or reached[beyond]:
                continue
            reached[beyond] = 1
            queue[tail] = beyond
            tail += 1
    for i in range(1, tail):
        reached[queue[i]] = 0
    return min(tail - 1, MOST_HIDDEN)


@njit(cache=True)
def describe(table, game, s, places, count, out):
    """Write the `FEATURES` numbers of each lookout in `places` to the rows of `out`."""
    width, exit_ = game[WIDTH], game[EXIT]
    offsets = (-width, 1, width, -1)
    walls, not_open, known = table[WALLS], table[NOT_OPEN], table[KNOWN_FROM_START]
    to_exit = table[TO_EXIT]
    near = table[KNOWN_FROM_EXIT if game[PROVES_FROM_EXIT] else KNOWN_FROM_START]
    far = table[TO_START if game[PROVES_FROM_EXIT] else TO_EXIT]
    length = 2 * width
    found = known[exit_] != FAR
    exit_x, exit_y = exit_ % width, exit_ // width
    nearest = s.seconds[places[0]] / STEP_SECONDS
    shortest, closest = np.inf, FAR
    for i in range(count):
        cell = places[i] >> 2
        shortest = min(shortest, s.seconds[places[i]] / STEP_SECONDS + to_exit[cell])
        closest = min(closest, to_exit[cell])

    for i in range(count):
        cell, seconds = places[i] >> 2, s.seconds[places[i]]
        x, y = cell % width, cell // width
        drive, exit_steps = seconds / STEP_SECONDS, to_exit[cell]
        longer = drive + exit_steps - shortest
        unseen = into_unknown = 0
        leads_on = False
        for d in range(4):
            if not (not_open[cell] & ~walls[cell]) >> d & 1:
                continue
            beyond = cell + offsets[d]
            unseen += 1
            into_unknown += known[beyond] == FAR
            leads_on = leads_on or far[beyond] < far[cell]
        seen_nearby = nearby = 0
        for row in range(max(0, y - NEARBY), min(width, y + NEARBY + 1)):
            for column in range(max(0, x - NEARBY), min(width, x + NEARBY + 1)):
                nearby += 1
                seen_nearby += not_open[row * width + column] == walls[row * width + column]
        neighbours, to_neighbour = 0, FARTHEST_NEIGHBOUR
        for j in range(count):
            if j != i:
                other = places[j] >> 2
                steps = abs(other % width - x) + abs(other // width - y)
                neighbours += steps <= NEARBY
                to_neighbour = min(to_neighbour, steps)

        f = out[i]
        f[0] = drive / length
        f[1] = exit_steps / length
        f[2] = known[cell] / length
        f[3] = longer / length
        f[4] = (drive - nearest) / length
        f[5] = (exit_steps - closest) / length
        f[6] = np.log(seconds + 0.05) / 3
        f[7] = np.log(exit_steps + 1) / 5
        f[8] = (abs(exit_x - x) + abs(exit_y - y)) / length
        f[9] = np.log(longer + 1) / 5
        f[10] = unseen / 3
        f[11] = into_unknown / 3
        f[12] = leads_on
        f[13] = seen_nearby / nearby
        f[14] = _hidden_behind(table, width, cell, s.lists[3], s.is_lookout) / MOST_HIDDEN
        f[15] = neighbours / 5
        f[16] = to_neighbour / FARTHEST_NEIGHBOUR
        f[17] = found
        f[18] = (known[exit_] - near[cell] - far[cell]) / length if found else 0.0
        f[19] = game[EXIT_AREA_CELLS] / walls.shape[0] if not found else 0.0
        f[20] = np.log(game[LOOKOUTS]) / 5
        f[21] = np.log(width / 15) / 2
        f[22] = seconds < STEP_SECONDS
        f[23] = game[PROVES_FROM_EXIT]


# --- A whole game (src/core/solvers/raceSolver.ts) --------------------------------------------

SECONDS_PER_HOPEFUL_STEP = 0.038


@njit(cache=True)
def choose_close_first(table, s, places, count):
    best, lowest = 0, np.inf
    for i in range(count):
        cost = s.seconds[places[i]] + SECONDS_PER_HOPEFUL_STEP * table[TO_EXIT, places[i] >> 2]
        if cost < lowest:
            best, lowest = i, cost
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
def choose(table, game, s, places, count, weights, sizes, features):
    """Without `weights`, the close-first rule makes the choices."""
    if count == 1:
        return 0
    if weights.shape[0] == 0:
        return choose_close_first(table, s, places, count)
    describe(table, game, s, places, count, features)
    return choose_by_score(features, count, weights, sizes)


@njit(cache=True)
def finish(maze, table, game, clock, s, weights, sizes, places, features):
    """Play on until the quickest drive is proven, and drive back. Returns the seconds of the whole search."""
    while True:
        count = lookouts_worth_trying(table, game, s, places)
        if count == 0:
            return drive_back(table, game, clock, s)
        choice = choose(table, game, s, places, count, weights, sizes, features)
        explore(maze, table, game, clock, s, places[choice])


@njit(cache=True)
def play(maze, width, start, exit_, weights, sizes):
    """One whole game: the seconds of the search, and those of the fast run."""
    s = new_scratch(maze.shape[0], width)
    places = np.empty(MOST_LOOKOUTS, dtype=np.int64)
    features = np.empty((MOST_LOOKOUTS, FEATURES), dtype=np.float32)
    table, game, clock = new_game(maze, width, start, exit_, s)
    search = finish(maze, table, game, clock, s, weights, sizes, places, features)
    return search, _seconds_to(s, table[NOT_OPEN], width, start, -1, exit_, NOTHING, np.inf)


CLOSE_FIRST = (np.zeros(0, dtype=np.float32), np.zeros(1, dtype=np.int64))
