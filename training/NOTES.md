# Notes on training Baryon

Working notes, so that anyone can pick the work up where it stopped. The finished method belongs in
[README.md](README.md).

## The brief

**Fixed, not to be reopened:**

- Baryon sees a wider window than 7×7 through a new contract, `mauze-ai-v2`: the same 12 leading values, 5 layers
  and 4 outputs. `mauze-ai-v1` stays frozen and every v1 model keeps working.
- It trains by imitation first, then PPO.
- It sits beside Axion. `mauze-ai` keeps meaning Axion, whose file stays. Baryon gets `mauze-ai-baryon`.
- It ships only if it passes the bar below. Otherwise the name is not used.
- One pull request per change, and only the owner merges.

**The steps, one pull request each:**

1. A sound base: run the training here, time it, and add `npm run compare`.
2. Choose the window. Train 9×9, 11×11 and 15×15 exactly like Axion for 150 rounds each, beside a 150-round 7×7
   run, and try a larger network under 2 MB on the best one or two. Report solve rate, ratio, file size and
   Massive solve time. **Stop and ask the owner which window to use**, then do the full run. That is model C.
3. `mauze-ai-v2` in the app. The file's metadata picks the contract, and no contract named means v1. Axion and
   the demo model must give exactly the same runs as before.
4. PPO, then the comparison. **Stop and show the owner the table**, with how much came from the view and how
   much from PPO.
5. Ship Baryon, only if the owner says yes.

**Ask the owner first** before installing anything, before a run of more than 8 hours, and before adding
anything that is not in this brief, such as extra inputs, memory, a web worker or another model. Time 20 rounds
before a long run. Stay on the CPU unless learning takes most of a round and a GPU trial makes the whole run at
least 1.5 times faster.

**The bar, on the `compare-` mazes:**

- At least as many mazes solved as Axion at every size: 3,999 Small, 3,997 Medium, 1,997 Big and 1,989 Massive.
- A mean ratio at least 3 points higher averaged over the four sizes, with the 95% interval above zero at every
  size.
- A file under 2 MB, and a mean Massive solve time at most twice Axion's on the same machine.

New models play the `compare-` mazes once, at the end of step 4. Everything before that uses `validation-`.

### PPO settings to start from

- **Reward:** 0 for a step towards the exit and -2 / shortest route for a step away, so a run's total is minus its
  wasted steps as a share of the shortest route. Gamma 1, GAE lambda about 0.95.
- **Stuck runs:** the app's loop guard and step cap apply. A stuck run also loses 2 × unvisited cells / shortest
  route, and at least 1.
- **Moves:** sample only at cells with three or more openings and train the policy on those. Take the best move
  elsewhere.
- **Rollouts:** many mazes at once, in fixed-length pieces that carry over between rounds. Normalise advantages
  separately for each size.
- **Critic:** a separate network, never exported. In training it may also see the true distance to the exit,
  whether the mouse is on the right route, the size of the current wrong branch, the steps taken and the
  loop-guard counts.
- **Updates:** train the critic alone for 10 to 20 rounds. Then clip 0.1, learning rate 1e-4, stop an update at KL
  0.01, and a KL penalty towards the starting model that relaxes slowly. Don't anchor to the teacher's legal
  moves, because leaving a branch early may be worth learning.
- **Checks:** every 20 rounds, play the validation mazes with best moves only and keep the best round. Stop a run
  if the solve rate at any size stays more than 0.2 points below the starting model's for three checks.
- **Tests:** the reward, the penalty and the advantages, on tiny hand-made mazes.
- **Models, all with the same settings:** A is Axion. B is Axion plus PPO. C is the full imitation run. D is C plus
  PPO with three seeds, picked on validation. E is C with extra imitation for as many learning steps as D's PPO.
- Stop after three well-tuned attempts with no gain on validation, and report that.

### Decisions so far

- Full training checkpoints start in step 2, not step 4, because D and E both continue from C.
- Step 2 needs solve times from the app's own code before `mauze-ai-v2` exists, so it uses a local version that
  becomes step 3.
- The PPO checks need more validation mazes than `train.py` uses: 100 Massive ones cannot show a 0.2-point drop.
- 15×15 with Axion's layer sizes is about 2.6 MB, so it needs half precision.
- `mauze-ai-v2` has an 11×11 window. See "Which window" below.

### What Axion taught us

- Tied weights helped a lot. The pairwise ranking loss works, but minimising expected cost directly does not.
- Short dead ends need the cost floor, and there must be a gap between dead ends to skip and ones that may be
  skipped.
- A 32×8 feature network learned more slowly than 64×16.
- The teacher charges a wrong branch its full walking cost, so PPO has little left to gain on ordinary forks.

A hand-written mouse that skips every dead end it can see scored these ratios:

| Window | Small | Medium | Big | Massive |
| --- | --- | --- | --- | --- |
| 7×7 | .744 | .626 | .528 | .453 |
| 9×9 | .786 | .657 | .555 | .476 |
| 11×11 | .825 | .684 | .577 | .495 |
| 15×15 | .899 | .735 | .616 | .528 |

## The machine

Windows 11, Core i7-14650HX (16 cores, 24 threads), 32 GB of memory, RTX 5050 Laptop with 8 GB. Python 3.13.13,
PyTorch 2.16.0 (CPU build), Numba 0.68.1, NumPy 2.5.5, Node.js 24.16.

## Measurements

**One round** of the 7×7 recipe, averaged over rounds 13 to 24, when the replay memory is full:

| Making mazes | Walking and labelling | Learning | Validating, every 20th round |
| --- | --- | --- | --- |
| 0.1 s | 0.9 s | 2.5 s | 2.7 s |

Learning is about two thirds of a run. More threads don't help it: a step takes 7 to 9 ms with anything from 4
to 20 threads. No GPU trial yet.

**Same seed, same weights.** Two 12-round runs of the original trainer gave identical tensors, so later changes
can be checked by comparing weights. The files themselves differ, because the metadata order varies. To repeat
the check, run `train.py` from commit `9382753` and the current one with `--rounds 12 --check-every 6`, then
compare the tensors.

**The comparison tool** replays Axion's 500 `benchmark-` mazes per size with exactly the solved counts, steps
and ratios in [RESULTS.md](RESULTS.md).

**Axion on the `compare-` mazes.** Its Massive ratio is 2 points below the published 57.8%, on different mazes and
four times as many:

| Size | Solved | Loop guard | Step cap | Steps when solved | Optimal ratio |
| --- | --- | --- | --- | --- | --- |
| Small | 3,999 / 4,000 | 1 | 0 | 150 | 73.99% |
| Medium | 3,997 / 4,000 | 3 | 0 | 593 | 67.19% |
| Big | 1,997 / 2,000 | 3 | 0 | 2,202 | 60.38% |
| Massive | 1,989 / 2,000 | 10 | 1 | 8,110 | 55.74% |

So failures are nearly all loops, but not quite all.

**Solve time depends on the training, not only on the layer sizes**, because the app skips inputs of zero. On a
sample of Big mazes, Axion switches on about 85 of its 512 first-layer units per step and a 60-round model about
197. On Massive that model took 1.5 times as long as Axion for 1.2 times the steps.

## Which window

150 rounds each, exactly like Axion apart from the window, on the CPU. The scores are the last round's, on
`train.py`'s own validation mazes (1,000 Small, 600 Medium, 300 Big, 100 Massive), as optimal ratio with an
unsolved maze counting 0. 15×15 is in half precision.

| Window, features | Seed | Small | Medium | Big | Massive | Mean |
| --- | --- | --- | --- | --- | --- | --- |
| 7×7, 64×16 | 1 | 68.0% | 61.9% | 52.8% | 46.5% | 57.3% |
| | 2 | 67.0% | 57.9% | 51.7% | 44.4% | 55.3% |
| | 3 | 67.9% | 59.1% | 50.6% | 46.5% | 56.0% |
| 9×9, 64×16 | 1 | 65.3% | 55.9% | 49.0% | 40.4% | 52.7% |
| | 2 | 66.1% | 58.7% | 51.1% | 44.7% | 55.2% |
| | 3 | 70.0% | 60.9% | 53.6% | 46.8% | 57.8% |
| 11×11, 64×16 | 1 | 71.9% | 64.3% | 57.1% | 54.6% | 62.0% |
| | 2 | 69.9% | 64.5% | 56.3% | 51.6% | 60.6% |
| | 3 | 70.3% | 61.8% | 53.5% | 46.4% | 58.0% |
| 15×15, 64×16 | 1 | 69.0% | 60.0% | 50.3% | 43.6% | 55.7% |
| | 2 | 61.5% | 52.1% | 44.5% | 40.0% | 49.5% |
| | 3 | 67.8% | 58.4% | 51.9% | 45.4% | 55.9% |
| 11×11, 64×32 | 1 | 67.5% | 58.1% | 49.7% | 45.8% | 55.3% |
| | 2 | 71.7% | 64.8% | 57.1% | 49.1% | 60.7% |

**11×11 is the window.** Its worst seed beats the best seed of every other window. Seeds 2 and 3 were added because
seed 1 alone put 9×9 below 7×7, which a wider view cannot explain. The larger network shows no gain.

On the full `validation-` mazes (4,000 Small, 4,000 Medium, 2,000 Big, 2,000 Massive), played by the app's own
solver with a local change that accepts any window. Axion had 500 rounds, the others 150. The difference is the
mean over the four sizes:

| Model | Massive solved | Massive ratio | Difference | File | Massive solve time |
| --- | --- | --- | --- | --- | --- |
| Axion, 7×7 | 1,990 | 54.7% | | 0.79 MB | 349 ms |
| 7×7, seed 1 | 1,987 | 48.5% | -6.5 points | 0.79 MB | 660 ms |
| 9×9, seed 3 | 1,921 | 46.7% | -6.8 points | 1.12 MB | 578 ms |
| 11×11, seed 1 | 1,973 | 52.2% | -2.8 points | 1.53 MB | 772 ms |
| 11×11, seed 2 | 1,967 | 50.7% | -4.1 points | 1.53 MB | 781 ms |
| 15×15, seed 3 | 1,910 | 43.9% | -9.2 points | 1.30 MB (half) | 1,621 ms |
| 11×11, 64×32, seed 2 | 1,941 | 52.0% | -2.3 points | 1.80 MB | 808 ms |

**Solve time needs watching.** The bar is twice Axion's, so 698 ms here, and the short 11×11 runs are above it. An
11×11 view has 2.5 times as many inputs, and most of the time goes into multiplying them.

**A seed can get stuck.** The best runs learn to skip dead ends that reach one or two cells, and that lesson seems to
come suddenly or not at all. On 150 Big mazes, Axion enters 1% of the visible dead ends one cell deep and 16% of
those two cells deep. The 150-round models enter 4 to 17% and 37 to 59%.

**The first full 11×11 run got stuck** and was stopped at round 360 of 500. With seed 1, the seed of the best
150-round model, it peaked at a mean of 46% around round 200, below that model's 62%. It still entered 31% of the dead ends
one cell deep. The learning rate falls more slowly over 500 rounds, so the two runs part ways early. Seeds 2, 3
and 4 follow with the same recipe.

**Two runs of one seed can still drift apart.** Of four repeats of a 3-round run with the same code and 5 threads,
three printed the same numbers and one differed slightly from round 2. The earlier checks, with all threads, were identical.
