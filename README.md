# Mauze

Mauze builds mazes in your browser and races mice through them. Pick a classic pathfinding algorithm,
the built-in **Mauze AI** or your own neural network, release one or two mice on the same maze, and compare how they did.

**Play it:** https://oriorasajambu.me/Mauze/

Everything runs on the page. There is no server, and nothing you upload leaves your browser.

## What you can do

- **Build a maze** in four sizes: Small (15×15), Medium (31×31, the default), Big (61×61) and Massive
  (121×121). Type a seed to get the same maze again, and turn on Animate Carve to watch it being dug.
- **Pick one of two maze algorithms**, for long routes or for shorter ones. See [below](#two-maze-algorithms).
- **Choose 1 to 5 routes to the exit.** Each one has its own length and color. See [below](#several-routes).
- **Race two mice, or send one alone.** The built-in solvers are A\* (Manhattan distance),
  breadth-first search (BFS) and [Mauze AI](#mauze-ai).
- **Compare them live:** steps taken, the time a robot would take in a real maze, cells explored, backtracks, optimal
  ratio, route taken and solve time. For a mouse that explores first, the search and the fast run are counted apart.
- **See the maze as a mouse does:** tick Mouse POV, and the cells that mouse hasn't seen go dark. With two mice, pick
  the one to watch. Axion, Baryon and Cypher see a square around themselves, drawn as a colored frame. Echelon and
  Fluxion see ahead along the colored lines. Dexis, A\* and BFS only know the cells they have explored. The mice run exactly the same either way.
- **Read a mouse's thoughts:** Fluxion questions its own route and says what it thinks, over the maze and in a list under
  the stats.
- **Control playback:** play, pause, step forward, restart, skip to the end, and speeds from 1x to Instant.
- **Bring your own AI:** drop in a `.safetensors` model and it joins the solver list. See
  [below](#bring-your-own-ai).
- **Share a run:** the address always holds the seed, size, generator, routes and solvers, so Share Link sends
  someone the same race. An uploaded model stays on your device, so that link opens with a built-in
  solver in its place.
- **Export and import a run** as JSON, with the maze, every step and the final scores, to replay it later.

| Key or gesture | Action |
| --- | --- |
| Space | Play or pause |
| → or `.` | Step forward |
| R | Restart |
| F | Fit the maze to the screen |
| Scroll or pinch | Zoom |
| Drag | Pan |

### Reading the scores

The start is a random cell. With one route, the exit is a dead end among the 10% of cells farthest from it.

*Optimal ratio* is the shortest route divided by the steps taken, so 100% means no wasted steps. A\* and
BFS search by jumping between branches, and their step count covers the whole search and not only the final
route. An AI mouse walks every step, including the way back out of a dead end.

*Search Time* and *Run Time* are what the walk would take a robot in a real contest maze. *Solve Time* is something else:
how long your device computed.

- **Search Time** is everything a mouse walks before it knows the way. Axion, Baryon and Cypher walk to the exit once, so
  that is all they have. A\* and BFS have none, because their search jumps between branches.
- **Run Time** is one run from the start to the exit on the way the mouse found: the fast run of Dexis, Echelon or
  Fluxion, or the route of A\* or BFS.

The rules are simple ones in the spirit of a Micromouse contest, not a simulated robot, so take the seconds as a way to
compare mice:

| Rule | Value |
| --- | --- |
| A cell | 18 cm, as in a contest maze |
| Speed in a turn, in the middle of a cell | 1.8 m/s, as in [this example](https://micromouseonline.com/2019/06/29/time-taken-to-run-a-straight/) |
| Speeding up and braking on a straight | 18 m/s², from the same example |
| Top speed | 5 m/s |
| Entering a cell for the first time | 0.3 s extra, to look around |
| Turning round | 0.3 s extra |

**Echelon and Fluxion cut corners, and the others don't.** They turn in the opening between two cells and not in the middle
of a cell, so a staircase of cells is one diagonal straight. They stop to look around only where they haven't seen every
wall from afar.

### Two maze algorithms

- **Recursive Backtracking**, the default, walks at random until it is stuck, then goes back to the last place with a way
  on. Its corridors wind through the whole maze, so the way to the exit is long.
- **Hunt-and-Kill** walks in the same way. Once it is stuck, it hunts row by row from the top for the first cell left out
  that touches the maze, and walks on from there. It has about as many dead ends, but the way to the exit is much shorter:

| Route to the exit, in steps | Small | Medium | Big | Massive |
| --- | --- | --- | --- | --- |
| Recursive Backtracking | 100 | 347 | 1,116 | 3,652 |
| Hunt-and-Kill | 72 | 169 | 360 | 735 |

These are averages over 500 mazes of each size with one route. The same seed gives a different maze with each algorithm.

The mice learned on Recursive Backtracking, and nothing was changed for the new mazes. In 4,800 of them, over all sizes and
1 to 5 routes, Cypher, Dexis, Echelon and Fluxion reached the exit every time, and every fast run was the best one possible.
**Axion and Baryon get stuck more often**, on Massive in 6% and 14% of the mazes instead of 1% or less. All six waste more
steps on the way, and Echelon can take 10 seconds or more to solve a Massive one.
[The notes](training/NOTES.md#the-mice-on-hunt-and-kill-mazes) have the numbers.

### Several routes

With 2 or 3 routes, one or two walls of the same maze are opened, and the exit moves to a spot with two ways in. Every
route is at least 15% longer than the next shorter one, and the longest is at most 1.5 times as long as the shortest. The
same seed always gives the same routes. The shortest one is shorter than the single route would be, so runs are shorter too.

With 4 or 5 routes, one or two more walls are opened in the maze with 3. The routes are closer then: at least 5% apart,
with the same limit for the longest. In about 1 in 15 Small mazes no 5th route fits, and the exit moves once more. On the
larger sizes that is rare. Fewer than 1 in 10,000 Small Hunt-and-Kill mazes have no room for the routes at all. Another
maze is carved then, always the same one for the same seed.

Every route is drawn in the maze as soon as it is ready, so you know the answer before a mouse moves: green for the
shortest, red for the longest, and yellow to orange for those in between. Where routes share a passage, their colors take turns.
They fade once the mice run, and in Mouse POV only the parts that the mouse has seen are drawn.

The panel lists the length of every route in the same colors, and *Route taken* says which one a mouse ended up on, with 1 for the shortest.
*Optimal ratio* always compares with the shortest. A\* and BFS always find it, and so does Dexis, after a long search.
Echelon and Fluxion look for the quickest one instead. With 4 or 5 routes that is now and then a longer one with fewer turns, and then
*Route taken* says so.
Axion, Baryon and Cypher walk to the first way in that they find, so they often end up on a longer one: see the scores
with [2](training/RESULTS-2-ROUTES.md), [3](training/RESULTS-3-ROUTES.md), [4](training/RESULTS-4-ROUTES.md) and
[5 routes](training/RESULTS-5-ROUTES.md).

## Mauze AI

Mauze AI is the game's own neural mouse. It sees only the cells around it, the direction of the exit and where
it has already been, and it walks every step itself. There are six models, and each downloads the first time you
pick it:

- **Axion** sees 7×7 cells.
- **Baryon** sees 11×11 cells and wastes fewer steps on average. It takes longer to solve a maze, and it gets stuck a
  little more often on Massive.
- **Cypher** has the same network as Baryon, and it also remembers every cell it has seen. A fixed rule, not the
  network, keeps it out of branches that provably don't hold the exit. It wastes the fewest steps of these three.
- **Dexis** plays another game, the one of a Micromouse contest. It sees only the walls of the cell it stands in. It
  explores until it can prove which route is the shortest, walks back to the start and then runs that route. A small
  network picks where to explore next, and flood fill, the classic contest rule, does the proof.
- **Echelon** plays the same game by the clock. It also sees up to 7 cells ahead, straight on and along both diagonals,
  and it drives diagonals. It explores until no quicker run is possible. A tiny network, with a
  single layer, picks where to look next.
- **Fluxion** is Echelon with a doubt. Once it has found a first path, it goes back from the exit through the other way in
  and compares the two. Then it drives to the start and tries the first path again, for shortcuts. It says what it thinks
  while it does so. Its network is Echelon's, unchanged. With 2 to 5 routes its search takes 9% longer on average.

**Dexis, Echelon and Fluxion take far more steps than Cypher, and that is the point.** Cypher walks to the first way in
that it finds. The other three pay for certainty: Dexis's fast run is always the shortest route, and that of Echelon and
Fluxion always the quickest one. The panel counts search and run apart, in steps and in seconds. With one route there is
nothing better to find, so they show their worth with several. On Massive, solving a maze can take them a second or more
before playback starts, and longer on a phone. The AI mice solve in the background, so you can look around meanwhile or
pick something else.

In the app, the **?** in Solver Arena explains how each of them works. See also [how they score](training/RESULTS.md)
against A\* and BFS, and [how they are trained](training/README.md).

## Bring your own AI

A model sees what is near the mouse and scores the four directions. The app blocks moves into walls and
sends the mouse the best-scoring way that is left. Three contracts work like that. They differ only in how far the
mouse sees and in whether the app keeps a map for it. The other three, [`mauze-ai-v4`](#explore-first-then-run),
[`mauze-ai-v5`](#explore-first-by-the-clock) and [`mauze-ai-v6`](#explore-first-and-question-the-route), play another game.

| Contract | Window | Input values | Map |
| --- | --- | --- | --- |
| `mauze-ai-v1` | 7×7 | 257 | no |
| `mauze-ai-v2` | 11×11 | 617 | no |
| `mauze-ai-v3` | 11×11 | 617 | yes |

**The map** remembers every cell the mouse has seen. The app also blocks each way that the map proves cannot lead to
the exit, and it doesn't ask the model where only one way is left. The model gets no extra inputs, so a v2 model can
play with the map if its metadata names `mauze-ai-v3`.

**Input:** one list of `float32` values.

| Index | Meaning |
| --- | --- |
| `0..3` | Walls of the current cell, in the order N, E, S, W (1 = wall) |
| `4..5` | Offset to the exit: `Δx / (width - 1)`, `Δy / (height - 1)` |
| `6..7` | Direction of the exit as a unit vector |
| `8..11` | The side the mouse just came from, N, E, S, W |
| `12..` | The cells around the mouse as `[5, 7, 7]` or `[5, 11, 11]`: walls N, E, S, W, then `min(1, visits × 0.25)`. Cells outside the maze are all 1 |

**Output:** 4 scores, in the order N, E, S, W.

### Explore first, then run

`mauze-ai-v4` plays by the rules of a Micromouse contest. The mouse sees only the walls of the cell it stands in, and it
knows the size of the maze and where the exit is. It explores until it has proven which route is the shortest, walks
back to the start and runs that route. The app does the proof, so a bad model costs steps but can't make the fast run
longer.

The model picks where to explore next. At each choice it gets **22 numbers** for one unexplored opening at a time and
answers with **one score**. The mouse walks to the opening with the lowest score. With a single opening left, the model
isn't asked.

"Steps to the exit" here counts every wall the mouse hasn't seen as open. "Beyond" is the cell on the far side of the
opening. Steps are divided by width + height unless a logarithm is named.

| Index | Meaning |
| --- | --- |
| `0` | Steps from the mouse to beyond, through cells it has been in |
| `1` | Steps from beyond to the exit |
| `2` | Steps from the start to beyond, by the shortest way the mouse knows |
| `3` | How much longer `0` + `1` is than for the best opening |
| `4`, `5` | How much longer `0` is than for the nearest opening, and `1` than for the one closest to the exit |
| `6`, `7` | 1 if beyond is one step away, and 1 if the opening is straight ahead |
| `8`, `9` | `ln(steps from the mouse) / 5` and `ln(steps to the exit + 1) / 5` |
| `10`, `11` | Rows plus columns to the exit, and how much longer `1` is than that |
| `12` | Sides of beyond not known to be walls, out of 3 |
| `13` | Share of cells visited among those at most 3 rows and 3 columns from beyond |
| `14` | 1 once the mouse has found the exit |
| `15` | How much shorter than the best known route one through here could be, or 0 before `14` is 1 |
| `16` | 1 if the opening points straight at the exit, -1 if straight away from it |
| `17` | `ln(steps since the mouse first stood at the opening + 1) / 8` |
| `18` | Share of the maze that the exit could still be reached through, or 0 once `14` is 1 |
| `19` | `ln(number of openings) / 5` |
| `20` | `ln(side of the maze / 15) / 2`, with `sqrt(width × height)` as the side |
| `21` | `ln(steps that 0 + 1 is longer than for the best opening + 1) / 5` |

### Explore first, by the clock

`mauze-ai-v5` is the same idea for a mouse that goes by time. The mouse also sees **ahead**: up to 7 cells straight on and
along both diagonals, each until the first wall in the way. It turns in the openings between cells and not in the middle
of a cell, so it drives a staircase of cells as **one diagonal straight**. It explores until it has proven which run is the
**quickest**, goes back to the start and makes that run. That is nearly always the shortest route, but not always.

Once the mouse knows a way to the exit, a look is only worth it where a route that is no longer could leave the openings it
knows. It follows such routes from one end. If the exit has a **single way in**, the walls around it soon rule them all out,
so it starts there. If it has more, it goes from the start. The other end is the "far end" below, and before that it is the exit.

The model picks where to look next. A "lookout" is a cell the mouse knows a way to, with a side it hasn't seen that still
matters. At each choice the model gets **24 numbers** for one lookout at a time, for up to 16 of them, those the mouse can
be at soonest. It answers with **one score**, and the mouse drives to the lowest. As soon as it sees something new on the way,
it chooses again.

The time of a drive is given in steps of 0.38 seconds. "Steps to the exit" counts every wall the mouse hasn't seen as open.
Steps are divided by width + height unless a logarithm or a share is named.

| Index | Meaning |
| --- | --- |
| `0` | The drive to the lookout |
| `1` | Steps from the lookout to the exit |
| `2` | Steps from the start to the lookout, by the shortest way the mouse knows |
| `3` | How much longer `0` + `1` is than for the best lookout |
| `4`, `5` | How much longer `0` is than for the nearest lookout, and `1` than for the one closest to the exit |
| `6`, `7` | `ln(seconds to the lookout + 0.05) / 3` and `ln(steps to the exit + 1) / 5` |
| `8` | Rows plus columns to the exit |
| `9` | `ln(steps that 0 + 1 is longer than for the best lookout + 1) / 5` |
| `10`, `11` | Sides the mouse hasn't seen, and those of them with a cell behind that it knows no way to, each out of 3 |
| `12` | 1 if a cell behind an unseen side is nearer to the far end than the lookout |
| `13` | Share of cells with all walls seen among those at most 3 rows and 3 columns away |
| `14` | Cells without a known way that are joined to the unseen sides, counted up to 24, out of 24 |
| `15`, `16` | Other lookouts at most 3 rows plus columns away, out of 5, and the distance to the nearest one, up to 10, out of 10 |
| `17` | 1 once the mouse knows a way to the exit |
| `18` | How much shorter than the best known route one could be that leaves the known openings here, or 0 before `17` is 1 |
| `19` | Share of the maze that the exit could still be reached through, or 0 once `17` is 1 |
| `20` | `ln(number of cells worth a look) / 5`, counting also those past the 16 |
| `21` | `ln(side of the maze / 15) / 2`, with `sqrt(width × height)` as the side |
| `22` | 1 if the lookout is less than 0.38 seconds away |
| `23` | 1 if the mouse goes from the exit, so that the start is the far end |

### Explore first, and question the route

`mauze-ai-v6` has the same 24 numbers and the same score as `mauze-ai-v5`, so a v5 model can play it if its metadata names
`mauze-ai-v6`. The mouse sees, drives and proves its run in the same way. What differs is where it may look once it has found
the exit. If the exit has more than one way in:

1. It goes back **through the other way in**, until that meets a way it knows from the start. That gives a second route to
   compare with the first, also where the second can't be shorter any more. Input `23` is 1 then, input `2` stays the same, and
   input `18` compares with the best known route and can be below 0.
2. It drives to the start and **tries its first path again**. Of the lookouts that could still make a shorter route, it only
   gets those whose way leaves the first path soonest.

With a single way in, it searches like a `mauze-ai-v5` mouse. The model has no other say in the order, so the final run is the
quickest one however bad the scores are.

**The mouse thinks aloud.** A run records what it thinks as it goes: how long each path is, which one is shorter, and what it
goes to check next. The app shows the newest thought over the maze and all of them under the stats. Each length is one that the
mouse could count from what it had seen by then, and it asks a question only when it then goes and checks.

### The file

- Linear layers, with optional Conv2d layers before them that read the window. After those, the first
  Linear layer takes the flattened result, with or without the first 12 inputs in front. `mauze-ai-v4`, `mauze-ai-v5` and
  `mauze-ai-v6` have no window, so they take Linear layers only.
- Weights named `<layer>.weight` and `<layer>.bias`, as in PyTorch.
- `F32`, `F16`, `BF16` or `I8` weights.
- Optional metadata: `contract` (`mauze-ai-v1` if left out) and `activation` (`relu`, `gelu`, `tanh`, `silu`
  or `leaky_relu`; `relu` if left out).

A file that does not fit gets an error that says which tensor is wrong and for which contract. A run stops if
the mouse keeps circling without finding anything new, or after four steps per cell (at least 300, at most
25,000). `mauze-ai-v4`, `mauze-ai-v5` and `mauze-ai-v6` runs need no such limit, because they run out of
walls that are worth a look.

The **AI Contract** button in the app has a PyTorch export example and a demo model to download.

## Development

You need Node.js 22, the version the deploy uses.

```bash
npm ci
npm run dev       # local server with hot reload
npm test          # test suite
npm run build     # type check, then build into dist/
npm run preview   # serve the build
npm run benchmark # score the built-in models and rewrite training/RESULTS.md
npm run fixtures  # re-record the data that checks the Python training code
```

The code is plain TypeScript with Vite, Tailwind CSS and Canvas 2D, and no UI framework.
[CLAUDE.md](CLAUDE.md) explains how it is laid out and what must not break.

Every push to `master` builds the site and puts it live on GitHub Pages.
