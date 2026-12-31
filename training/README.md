# Training Mauze AI

This folder trains the neural mice behind **Mauze AI** in the solver list. The app never runs anything here.

Seven models ship with the app, **Axion**, **Baryon**, **Cypher**, **Dexis**, **Echelon**, **Fluxion** and **Genos**.
[RESULTS.md](RESULTS.md) has their scores, and there are separate tables for mazes with [2](RESULTS-2-ROUTES.md),
[3](RESULTS-3-ROUTES.md), [4](RESULTS-4-ROUTES.md) and [5](RESULTS-5-ROUTES.md) routes to the exit.

| | Axion | Baryon | Cypher | Dexis | Echelon | Fluxion | Genos |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Solver id | `mauze-ai` | `mauze-ai-baryon` | `mauze-ai-cypher` | `mauze-ai-dexis` | `mauze-ai-echelon` | `mauze-ai-fluxion` | `mauze-ai-genos` |
| Contract | `mauze-ai-v1`, 7×7 | `mauze-ai-v2`, 11×11 | `mauze-ai-v3`, 11×11 and a map | `mauze-ai-v4`, its own cell and a map | `mauze-ai-v5`, up to 7 cells ahead and a map | `mauze-ai-v6`, as Echelon, but it questions its route | `mauze-ai-v5`, as Echelon |
| Training | Imitation | Imitation with a gradual start, then PPO | None: Baryon's network, unchanged | Trying out openings and counting the steps | Trying out weights on whole games and counting the seconds | None: Echelon's network, unchanged | As Echelon's, with weights for each part of the search on Small and on Medium |

On the 12,000 `compare-` mazes, Baryon's optimal ratio is 1.8 points higher on average. But it gets stuck more often
on Massive (22 of 2,000 against 11) and takes about 1.5 times as long to solve one. That is below the bar set for it
beforehand, and the owner chose to ship it anyway.

On the same mazes, Cypher's ratio is 14.0 points above Baryon's. It solves all of them, and a Massive one takes it about
two thirds of Baryon's time.

Dexis explores first and then runs, so its ratio can't be set against theirs. Its fast run is always the shortest route,
and the network only makes the search before it shorter. On the 8,100
`compare-dexis-` mazes that search was 16.7%, 11.1% and 9.5% shorter than plain flood fill's with 1, 2 and 3 routes.
A Massive maze takes about 1.2 seconds to solve on average, and about 1.9 with one route.

Echelon goes by time, and its fast run is always the quickest one. On the 13,500 `compare-echelon-` mazes it searched 10.7%
less time than Dexis on average: 16.8% with one route and 9 to 10% with 2 to 5. A Massive maze took it about a second
then, and takes about 0.4 now that the engine is faster.

Fluxion makes the same quickest runs, and pays for its questions with a longer search. On the 13,500 `compare-fluxion-` mazes
that took 9.4% more time than Echelon's on average with 2 to 5 routes: 4.1% on Small and up to 13.4% on Massive. With one route
the two search alike.

Genos plays Echelon's game with weights for each part of the search. On the 13,500 `compare-genos-` mazes it searched 2.1% less
time than Echelon on Small and 1.8% less on Medium, averaged over 1 to 5 routes. Nearly all of that is with 2 routes or more. On Big and
Massive the two play the same games. [NOTES.md](NOTES.md) has the whole story of each.

## Codenames

Each model that ships takes the next name in this list. Test runs don't use one up.

**Axion** (v3), **Baryon** (v4), **Cypher** (v5), **Dexis** (v6), **Echelon** (v7), **Fluxion** (v8), **Genos** (v9), Helion, Ionis, Jovian, Kinetix, Lumina,
Myriad, Nexis, Omnis, Praxis, Quanta, Radian, Syntra, Talos, Umbra, Vespera, Wyvern, Xylon, Yotta,
Zephryn.

## Train it yourself

You need Python 3.11 or newer and Node.js 22 or newer. No GPU: the full run took about 32 minutes on 4 CPU
cores of a Linux machine with Python 3.13. It also runs on Windows 11 with Python 3.13, where 60 rounds took
3 minutes 20 seconds on a Core i7-14650HX. Every run starts from scratch. On Linux, `pip` fetches the GPU build of PyTorch, so allow about 6 GB of disk.

Run everything from the root of the repo. First, set up once.

Linux or macOS:

```bash
npm ci
python3 -m venv training/.venv
source training/.venv/bin/activate
pip install -r training/requirements.txt
```

Windows (PowerShell):

```powershell
npm ci
python -m venv training\.venv
training\.venv\Scripts\Activate.ps1
pip install -r training\requirements.txt
```

Check `python --version` first. `py` may pick a different Python, such as one that belongs to another tool
and can vanish with it. If PowerShell refuses to run the activate script, use `training\.venv\Scripts\activate.bat` from Command
Prompt instead. The first run of each command is slower, because Numba compiles the maze code.

The rest is the same everywhere:

```bash
pytest training                                              # the Python engine matches the app's
python training/train.py --rounds 60 --out try.safetensors   # a few minutes, leaves Axion alone
npm run benchmark -- --model try.safetensors --mazes 50      # score it, writes nothing
```

Each progress line is followed by the time spent making mazes, walking and labelling them, learning, and
validating. The same seed usually gives the same weights on the same machine, but rounding can make two runs drift apart.

You can also drop `try.safetensors` on the app's upload box and race it against Axion. A short run solves
fewer of the big mazes than a full one.

`--seed 2` trains on different mazes from a different starting point. The settings worth changing are at the
top of `train.py`.

`--window 11` gives the mouse an 11×11 view instead of 7×7, `--features 64 32` widens the second hidden layer,
and `--half` writes the file in half precision. The app plays 7×7 models (`mauze-ai-v1`) and 11×11 ones
(`mauze-ai-v2`, or `mauze-ai-v3` with a map), and so do `benchmark` and `compare`. Any other window is for experiments only.

**Add `--warmup 3000` to any new run.** The learning rate then climbs over the first 3,000 steps. Without it, up to
half of the first layer switches off for good in the first round, and some seeds never learn to skip dead ends.
Axion was trained without it, so it is off by default.

If a run stops, start it again with the same options and `--resume`. It carries on from the `.checkpoint.pt` file
next to the model, which is saved at every progress line, as if it had never stopped. Checkpoints hold
the recent training states too, so they take a few hundred megabytes. Put trial runs in `training/runs/`, which
Git ignores.

### Improve a finished model

```bash
python training/ppo.py --start try.safetensors --out training/runs/better.safetensors    # PPO, half an hour or more
python training/trim.py training/runs/better.safetensors training/runs/smaller.safetensors
```

`ppo.py` lets a finished model learn from whole runs. It keeps the best round whose solve rates hold, and stops by
itself when they stay too low. It takes `--resume` as well. `trim.py` removes the features that never switch on. The
model plays the same, but an 11×11 one is about 40% smaller and quicker to run. `train.py --start` gives a finished
model more imitation instead, which gained nothing when we tried it.

### Compare models

```bash
npm run compare -- public/models/mauze-ai-axion.safetensors try.safetensors --mazes 200   # a quick look
npm run compare -- public/models/mauze-ai-axion.safetensors try.safetensors               # 12,000 mazes
```

This plays every model on the same mazes with the app's own solver, so its step cap and loop guard apply. The
first model is the baseline. The others get their mean difference in optimal ratio with a 95% bootstrap
interval over the mazes. If the interval includes zero, the mazes don't tell the two models apart.

It uses the `validation-` mazes unless you pass `--prefix`. **Keep `--prefix compare` for the final decision
between finished models.** Tuning on those mazes would make them useless for it.

### Train a mouse that explores first

`mauze-ai-v4` is another game with its own training (`hunt.py`). The mazes come from the app's own code, so make them
first. They have 1, 2 and 3 routes.

```bash
npm run mazes -- --prefix train-hunt --size small --count 6000        # and medium 4000, big 1000
npm run mazes -- --prefix validation-hunt --size small --count 1000   # and medium 400, big 120, massive 30
python training/hunt.py --name try                                    # writes training/runs/try.safetensors
npm run compare -- flood-fill training/runs/try.safetensors --prefix validation-hunt --routes 2 --mazes 100
```

`flood-fill` stands for the same mouse without a network, the one to beat. The comparison counts the steps for exploring
and walking back, because the fast run is always the shortest route.

### Train a mouse that races the clock

`mauze-ai-v5` has its own training too (`race.py`), on mazes with 1 to 5 routes. It takes about 40 minutes on 4 cores:

```bash
npm run mazes -- --prefix train-race --size small --count 4000 --routes 5      # and medium 2400, big 400
npm run mazes -- --prefix validation-race --size small --count 400 --routes 5  # and medium 160, big 60, massive 12
python training/race.py --name try                                             # writes training/runs/try.safetensors
npm run compare -- close-first training/runs/try.safetensors --prefix validation-race --routes 3 --mazes 100
```

The rule to beat is `close-first`: drive to the lookout that is closest in time, with a slight lean towards the exit. The
comparison counts seconds. A `mauze-ai-v4` model can take part, and then it drives by the same rules and cuts corners too.

### Ship a new model

1. Take the next codename and write the model's file with it:
   `python training/trim.py <model> public/models/mauze-ai-<codename>.safetensors --codename <Codename>`. For
   `mauze-ai-v4` and `mauze-ai-v5`, give `hunt.py` or `race.py` the `--codename` and copy the file of the round you picked.
2. Add the model at the end of `BUILT_IN_MODELS` in `src/core/solvers/builtInSolver.ts`, with a new solver id and a
   `description` of 3 to 4 lines on how it works, which the app shows behind the **?** in Solver Arena. Keep the older
   models and their files, because links and exported runs name them.
3. Run `npm run benchmark`, which rewrites `RESULTS.md`, the same with `-- --routes 2` to `-- --routes 5` for the
   tables with several routes, and then `npm test`.
4. Mark the codename as shipped in the list above, and update the main README and the version badge in
   `src/ui/controls.ts`.

**Baryon was made like this:**

```bash
python training/train.py --window 11 --warmup 3000 --seed 1 --out training/runs/c-full.safetensors
python training/trim.py training/runs/c-full.safetensors training/runs/c.safetensors
python training/ppo.py --start training/runs/c.safetensors --seed 1 --out training/runs/d.safetensors
python training/trim.py training/runs/d.safetensors public/models/mauze-ai-baryon.safetensors --codename Baryon
```

**Cypher is not trained.** `scripts/writeCypherModel.ts` writes it from Baryon's file and changes only the metadata:

```bash
npx vite-node scripts/writeCypherModel.ts public/models/mauze-ai-cypher.safetensors
```

**Fluxion is not trained either.** `scripts/writeFluxionModel.ts` writes it from Echelon's file and changes only the metadata:

```bash
npx vite-node scripts/writeFluxionModel.ts public/models/mauze-ai-fluxion.safetensors
```

**Echelon comes from** `python training/race.py --name echelon --codename Echelon`, with nothing changed afterwards.

**Genos comes from** `race_parts.py`, on the same `train-race-` mazes, with one of three seeds picked for each size:

```bash
python training/race_parts.py first
python training/race_parts.py evolve --size small --seed 1
python training/race_parts.py evolve --size medium --seed 2
python training/race_parts.py join --small 1 --medium 2 --name genos --codename Genos
```

**Dexis is round 13 of a `hunt.py` run**, picked on mazes of its own (`validation-pick`). A new run won't give the same
weights, because that run started from two rounds of games played with earlier settings.

## How it works

**What the mouse knows.** Only its contract's observation: the walls and visit counts in a 7×7 or 11×11 window,
the way it came, and the direction of the exit. The network has no map and no memory beyond those visit counts.

**What the map adds in `mauze-ai-v3`.** The app, not the network, remembers every cell the mouse has seen. It rules out
each branch that provably doesn't hold the exit, and asks the network only where more than one way is left. The rule is
in `src/core/ai/mazeMap.ts`, and [NOTES.md](NOTES.md) explains it. There is no Python copy of it, so training a model
for `mauze-ai-v3` needs that copy first.

**Exact labels.** Every maze here is a tree, so each wrong turn has a known price: the mouse walks that
whole branch and back. `rollout.py` uses the solved maze, the same route A\* finds, to price every move
in every state the mouse reaches.

**Two lessons.** The *rules* part teaches it never to leave a branch early or walk back into a finished
one, since one slip can trap it in a loop. The *route* part teaches it which branch to try first and to
skip dead ends it can already see. The rules count for more as training goes on.

**Its own mistakes.** The training states come from the network's own walks, so it learns from the
situations it really gets into, and every illegal choice it makes stays in the lessons for longer.

**Imitation first, PPO second.** Axion is trained by imitation alone, in the style of DAgger: the teacher can
already work out the exact cost of each move. `ppo.py` then lets a model find out what pays over a whole run. It
gave Baryon 0.8 of its 1.8 points over Axion. [NOTES.md](NOTES.md) has the numbers.

**The mouse that explores first learns by trying.** Nobody can say which opening is best, because that hangs on walls the
mouse hasn't seen. So `hunt.py` stops games at a choice, sends the mouse through up to six of the openings, lets it
finish the maze each time and counts the steps. The network learns to score the cheaper ones lower, on top of flood
fill's own score. Then the better mouse plays the next round.

**The mouse that races the clock learns by whole games.** Learning from single choices made it slower, because most of what a
choice costs is luck. So `race.py` changes the weights a little in 14 ways, plays the same two thousand mazes with each, and
moves towards the ones that searched quickest, over and over (`evolve.py`). That only works with few weights, so this network
is a single layer.

**No favourite direction.** The weights are tied so that turning or mirroring a maze turns or mirrors
the choice (`network.py`). The exported file is still a plain MLP.

**Unseen mazes.** Seeds start with `train-` for training, `validation-` for picking the best round and tuning,
`benchmark-` for the published scores, and `compare-` for deciding between finished models. So the scores
come from mazes the model never saw.

## Files

| File | What it does |
| --- | --- |
| `mauze_env.py` | Python copy of the maze generator, exit picker and observation |
| `rollout.py` | Labels states and plays mazes, compiled with Numba |
| `network.py` | The direction-neutral network |
| `train.py` | The training loop and the `.safetensors` export |
| `ppo.py`, `ppo_rollout.py` | The PPO stage, and the runs it learns from |
| `trim.py` | Removes features that never switch on |
| `hunt_env.py` | Python copy of the mouse that explores first, and of what its model sees |
| `hunt.py` | The training loop for that mouse |
| `race_env.py` | Python copy of the mouse that races the clock, of its clock, and of what its model sees |
| `race.py` | The training loop for that mouse |
| `race_parts.py` | The training of Genos, which is that mouse with weights for each part of the search |
| `evolve.py` | The search for good weights by trying, for both |
| `scorer.py` | The network that `hunt.py` trains, its loss, and the files of both |
| `test_*.py`, `fixtures/` | Proof that the Python copy matches the app |
| `NOTES.md` | Settings, measurements and decisions on the way to Baryon, Cypher, Dexis, Echelon, Fluxion and Genos |
