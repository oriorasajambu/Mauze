# Mauze

Browser maze generator and pathfinding arena. Vanilla TypeScript, Vite, Tailwind CSS 4, Canvas 2D. No
framework, no backend, no runtime dependencies.

## Commands

```bash
npm ci
npm run dev
npm test                               # vitest run
npx vitest run tests/core.test.ts      # one file
npm run build                          # tsc --noEmit, then vite build; the only type check there is
npm run benchmark -- --mazes 20        # quick score of the built-in models; without the flag it rewrites RESULTS.md
npm run benchmark -- --routes 2        # the same with 2 to 5 routes to the exit; rewrites RESULTS-2-ROUTES.md and so on
npm run compare -- a.safetensors b.safetensors   # models on the same mazes; --prefix compare is for final decisions only
```

There is no linter. Match the code around you: two spaces, single quotes, semicolons, trailing commas,
`import type` for types.

## Layout

| Folder | Job | May import |
| --- | --- | --- |
| `src/core` | Mazes, random numbers, generators, solvers, AI models. No DOM, so tests run it in Node | only `core` |
| `src/engine` | `runner.ts` plays recorded events back, `backgroundSolver.ts` runs models in web workers, `camera.ts` zooms and pans, `cameraFollower.ts` moves the camera with a mouse | `core` |
| `src/render` | Draws canvases: `mazeLayer.ts` caches the walls offscreen, or only those one mouse has seen, `overlayLayer.ts` draws the routes and what moves, `mousePose.ts` says where a mouse is drawn | `core`, `engine` |
| `src/ui` | `controls.ts` (the HUD), `aiInfo.ts` (the pop-up that explains each AI), `thoughts.ts` and `thoughtsView.ts` (what a mouse says), `urlState.ts` (share links), `exportRun.ts` (JSON runs) | `core`, `engine` |
| `src/main.ts` | Wires them together and holds the app state | everything |
| `scripts` | Benchmark, model comparison and training fixtures, run with `vite-node` | `core`, `ui` |
| `training` | Python that trains Mauze AI. The app never runs it. Start with `training/README.md` | |

**A solver runs to the end first, then the runner replays it.** `solve()` returns a list of `SolveEvent`s
and final metrics, and playback, export and import all use that recording. Never compute a solve step
during playback.

**Generators and solvers are plugins.** Add one by implementing `MazeGeneratorPlugin` or
`MazeSolverPlugin` and registering it in that folder's `registry.ts`. The dropdowns, share links and
exports pick it up from there.

**The Mauze AI models are lazy solvers**, listed in `BUILT_IN_MODELS` in `src/core/solvers/builtInSolver.ts`. The
weights of each load on first use, so `solve()` throws until `load()` has finished. `main.ts` handles the wait in
`solveWithModels`.

**AI mice solve in a web worker, A\* and BFS on the page.** The worker builds the same solver from the plugin's
`modelSource`, so a run must depend on nothing but the job it is sent (`solveJob.ts`). Until the run arrives the mouse has
a stand-in without events, and playback and export wait. A change of maze or mouse ends the worker. Where no worker
starts, the page solves the maze itself.

## Rules that must not break

- **Same seed, same maze.** Everything random in `core` comes from the `Rng` passed in, never
  `Math.random()`. Adding, removing or reordering `rng` calls in a generator, `pickRandomStart` or
  `pickFarthestDeadEndExit` changes the maze behind every link already shared. So does renaming the
  `'generator'`, `'placement'` and `'routes'` forks in `main.ts`. `src/core/routes.ts` opens the walls for 2 and 3 routes,
  and any change to its picks or limits changes the mazes behind links with `routes=2` or `routes=3`. For 4 and 5 routes it
  adds one or two openings to the maze with 3, with random numbers from its own `'more'` fork, and `routeGraph.ts` counts
  the ways. The same goes for those.
- **Wall bits are N=1, E=2, S=4, W=8**, one byte per cell, row by row. A set bit is a wall. A wall belongs to
  two cells, so change it only with `carveWall` or `carveBetween`. Exported runs store these bytes as they are.
- **`mauze-ai-v1` is frozen.** People train models against the 257 inputs and the N, E, S, W output order in
  `src/core/ai/contract.ts`. Any change to what a value means needs a new contract version, not an edit.
  `mauze-ai-v2` is the same with an 11×11 window, so 617 inputs, and is frozen too. `tests/frozenRuns.test.ts`
  proves that the models of both still play exactly as before: never re-record its fixtures. The
  README and the contract window in `controls.ts` describe them too, and `training/mauze_env.py` copies their
  observation. `mauze-ai-v3` has the inputs of v2, and the app keeps a map for the mouse (`src/core/ai/mazeMap.ts`).
  Which contract does that is its `usesMap` property, never a check on the version text.
- **`mauze-ai-v4` scores openings, not directions**, for the mouse that explores first. Its 22 inputs are
  listed in `src/core/ai/openingFeatures.ts` and in the README, and `training/hunt_env.py` copies them and the whole
  mouse. Any change to what a value means needs a new contract version.
- **`mauze-ai-v5` scores lookouts**, for the mouse that races the clock. Its 24 inputs are listed in
  `src/core/ai/lookoutFeatures.ts` and in the README, and `training/race_env.py` copies them, the whole mouse and its clock.
  The same goes for those. What a model scores is the `scores` property of its contract. Echelon and Genos play it.
- **`mauze-ai-v6` is `mauze-ai-v5` for a mouse that questions its route.** `QuestionMap` changes only the order in which
  `RaceMap` asks for looks: back through the exit's other way in, then along the first path. So its fast run is proven the
  same way. Fluxion plays it with Echelon's network, so nothing trains it and it has no Python copy. Anything it does has to
  come from what it has seen: it doesn't get the number of routes, and `tests/race.test.ts` and `tests/question.test.ts` check
  it against a mouse worked out plainly.
- **Thoughts are data in `core` and words only in `src/ui/thoughts.ts`.** A run records a kind and numbers (`Thought` in
  `src/core/events.ts`) on the event where the mouse thinks them. They change nothing about its walk, and each number has to be
  one it could count by then. It asks a question only where it then goes and checks. `tests/thoughts.test.ts` checks all that.
- **The map rule never closes the last way to the exit, but with loops it can close the fastest.** `mazeMap.ts` says why.
  `tests/mazeMap.test.ts` checks it on mazes with 2 to 5 routes. Give any other kind of loop its own check there.
- **The hunt mouse knows only the walls of cells it has been in.** `ExploreMap` reads a wall nowhere but in `enter`.
  `tests/hunt.test.ts` changes every wall the mouse never saw and expects the same walk. Choosing openings badly may cost
  steps, but never the shortest fast run.
- **The race mouse knows only the walls it has seen**, from its own cell and up to 7 cells ahead, straight on and along both
  diagonals. `RaceMap` reads a wall nowhere but in `look`, and `QuestionMap` reads none. `tests/race.test.ts` turns over the walls it never saw and expects
  the same walk. Echelon, Fluxion and Genos are such mice. Choosing lookouts badly may cost time, but never the quickest fast run.
- **`DriveSearch` and `timeRun(run, 'diagonal')` follow the same rules**, so the time a mouse plans with is the one it gets.
  Tests check both against a search written another way. Change them together.
- **Which of two equally quick drives the race mouse checks decides its walk.** `RaceMap` leaves that to the search that goes
  by the first times to the exit, and so does the Python copy. The newer times only save work where there is a single
  quickest drive.
- **The Python engine copy must match the TypeScript one.** After changing the generator, exit picker, `Rng`,
  observation, the hunt mouse or the race mouse, run `npm run fixtures` and `pytest training`, then retrain. After editing
  `mauze_env.py`, `hunt_env.py` or `race_env.py`, delete
  `training/__pycache__` first: Numba does not notice changes to functions imported from another file.
- **Mouse POV is only for the person watching.** The runner marks which sides of each cell a mouse has seen (`src/core/sight.ts`)
  from the recorded run, and the drawing hides the rest, walls it hasn't seen included. No solver may read those marks, and share links and exports leave them out.
- **A step back gives exactly the state that playing up to that step gives.** The runner can't undo a step, so it plays the run
  again from a copy of both mice. Give anything new in `MouseTrackState` that is changed in place its own copy in `copyTrack`.
  `tests/stepBack.test.ts` compares every step.
- **Follow Mouse only moves the view.** A run knows whole steps. `MouseGlide` draws the mice between two of them, always on the
  way they walked, only while the view follows and never for someone who asked for less motion. It must not move a step.
- **Times come from the recorded walk**, by the rules in `src/core/driving.ts`. The runner and the export both call `timeRun`,
  so a run from an old file has times too. Changing a rule changes every score, so change the table in the README with it.
- **Solver and generator ids are public.** Links and exported runs contain them. `mauze-ai` means Axion for good.
- **Changing the shape of an exported run** means raising `RUN_SCHEMA_VERSION`, and still reading every older version. Exports never contain model
  weights.
- **Keep `base: './'` in `vite.config.ts`.** Pages paths are case-sensitive and the site is served from
  `/Mauze/`. The base was once `/mauze/`, and the live page was blank. `tests/deploy.test.ts` guards this.
- **Load files in `public/` through `import.meta.env.BASE_URL`**, never from a path that starts with `/`.

- **A new built-in model takes the next codename** in `training/README.md`, a new solver id and a new file name, and
  ships with a fresh `RESULTS.md`, `RESULTS-2-ROUTES.md` and `RESULTS-3-ROUTES.md`. Its `description` tells players how
  its algorithm works in the AI pop-up, in 3 to 4 lines that `tests/aiInfo.test.ts` checks. Older models stay, because
  shared links name them.

## Testing and shipping

- Tests are in `tests/`, run in Node and cover `core`, the runner, share links, exports and the build.
  `app.test.ts` starts the whole app in happy-dom, which draws nothing, so check canvas or HUD changes in `npm run dev`, on Massive too, since it has 14,641 cells.
- Run `npm test` and `npm run build` before you push. No workflow runs on pull requests, and the deploy runs
  the build but not the tests.
- Work on a branch and open one pull request per change. The repo owner decides when it merges.
- Merging to `master` deploys to https://oriorasajambu.me/Mauze/ through `.github/workflows/deploy.yml`, so a
  merge is a release.
