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

You need Python 3.11 or newer and Node.js 22. No GPU: the full run took about 32 minutes on 4 CPU cores of
a Linux machine with Python 3.13. **Windows is untested**, though nothing here is meant to be Linux-only.
Every run starts from scratch. On Linux, `pip` fetches the GPU build of PyTorch, so allow about 6 GB of disk.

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
py -m venv training\.venv
training\.venv\Scripts\Activate.ps1
pip install -r training\requirements.txt
```

If PowerShell refuses to run the activate script, use `training\.venv\Scripts\activate.bat` from Command
Prompt instead. The first run of each command is slower, because Numba compiles the maze code.

The rest is the same everywhere:

```bash
pytest training                                              # the Python engine matches the app's
python training/train.py --rounds 60 --out try.safetensors   # a few minutes, leaves Axion alone
npm run benchmark -- --model try.safetensors --mazes 50      # score it, writes nothing
```

You can also drop `try.safetensors` on the app's upload box and race it against Axion. A short run solves
fewer of the big mazes than a full one.

`--seed 2` trains on different mazes from a different starting point. The settings worth changing are at the
top of `train.py`.

**`python training/train.py` with no `--out` replaces the model of the current codename.** Use that only to
ship one.

### Ship a new model

1. Take the next codename. Set `CODENAME` in `train.py`, and `BUILT_IN_MODEL_CODENAME` and
   `BUILT_IN_MODEL_FILENAME` in `src/core/solvers/builtInSolver.ts`.
2. Run `python training/train.py`. It writes `public/models/mauze-ai-<codename>.safetensors`. Delete the old
   file.
3. Run `npm run benchmark`, which rewrites `RESULTS.md`, and then `npm test`.
4. Mark the codename as shipped in the list above, and update the name in the main README.

## How it works

**What the mouse knows.** Only the `mauze-ai-v1` observation: the walls and visit counts in a 7×7 window,
the way it came, and the direction of the exit. It has no map and no memory beyond those visit counts.

**Exact labels.** Every maze here is a tree, so each wrong turn has a known price: the mouse walks that
whole branch and back. `rollout.py` uses the solved maze, the same route A\* finds, to price every move
in every state the mouse reaches.

**Two lessons.** The *rules* part teaches it never to leave a branch early or walk back into a finished
one, since one slip can trap it in a loop. The *route* part teaches it which branch to try first and to
skip dead ends it can already see. The rules count for more as training goes on.

**Its own mistakes.** The training states come from the network's own walks, so it learns from the
situations it really gets into, and every illegal choice it makes stays in the lessons for longer.

**No reinforcement learning yet.** Axion is trained by imitation alone, in the style of DAgger: the
teacher can already work out the exact cost of each move. Baryon is planned to add a PPO stage.

**No favourite direction.** The weights are tied so that turning or mirroring a maze turns or mirrors
the choice (`network.py`). The exported file is still a plain MLP.

**Unseen mazes.** Seeds start with `train-` for training, `validation-` for picking the best round, and
`benchmark-` for the published scores, so the scores come from mazes the model never saw.

## Files

| File | What it does |
| --- | --- |
| `mauze_env.py` | Python copy of the maze generator, exit picker and observation |
| `rollout.py` | Labels states and plays mazes, compiled with Numba |
| `network.py` | The direction-neutral network |
| `train.py` | The training loop and the `.safetensors` export |
| `test_*.py`, `fixtures/` | Proof that the Python copy matches the app |
