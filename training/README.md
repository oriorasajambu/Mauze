# Training Mauze AI

This folder trains the neural mouse behind **Mauze AI** in the solver list and writes it to
`public/models/`. The app never runs anything here.

The current model is **Axion**. [RESULTS.md](RESULTS.md) has its scores.

## Codenames

Each model that ships takes the next name in this list. Test runs don't use one up.

**Axion** (v3), Baryon, Cypher, Dexis, Echelon, Fluxion, Genos, Helion, Ionis, Jovian, Kinetix, Lumina,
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
(`mauze-ai-v2`), and so do `benchmark` and `compare`. Any other window is for experiments only.

**Add `--warmup 3000` to any new run.** The learning rate then climbs over the first 3,000 steps. Without it, up to
half of the first layer switches off for good in the first round, and some seeds never learn to skip dead ends.
Axion was trained without it, so it is off by default.

If a run stops, start it again with the same options and `--resume`. It carries on from the `.checkpoint.pt` file
next to the model, which is saved at every progress line, as if it had never stopped. Checkpoints hold
the recent training states too, so they take a few hundred megabytes. Put trial runs in `training/runs/`, which
Git ignores.

**`python training/train.py` with no `--out` replaces the model of the current codename.** Use that only to
ship one.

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

### Ship a new model

1. Take the next codename. Set `CODENAME` in `train.py`, and `BUILT_IN_MODEL_CODENAME` and
   `BUILT_IN_MODEL_FILENAME` in `src/core/solvers/builtInSolver.ts`.
2. Run `python training/train.py`. It writes `public/models/mauze-ai-<codename>.safetensors`. Delete the old
   file.
3. Run `npm run benchmark`, which rewrites `RESULTS.md`, and then `npm test`.
4. Mark the codename as shipped in the list above, and update the name in the main README.

## How it works

**What the mouse knows.** Only its contract's observation: the walls and visit counts in a 7×7 or 11×11 window,
the way it came, and the direction of the exit. It has no map and no memory beyond those visit counts.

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
is worth less than a point, and no model trained that way has shipped. [NOTES.md](NOTES.md) has the numbers.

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
| `test_*.py`, `fixtures/` | Proof that the Python copy matches the app |
| `NOTES.md` | Settings, measurements and decisions on the way to Baryon |
