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
