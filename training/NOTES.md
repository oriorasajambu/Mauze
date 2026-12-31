# Notes on Mauze AI

Working notes, so that anyone can pick the work up where it stopped. The finished method belongs in
[README.md](README.md). The newest model comes first.

# Genos

**Outcome: Genos passed its bar.** It searches 2.1% less time than Echelon on Small and 1.8% less on Medium, averaged over 1 to 5
routes, and plays the same games on Big and Massive. Every fast run was the quickest one. It ships with the pull request that
holds these notes, and only the owner merges.

**Genos is Echelon with weights for each part of the search:** until it knows a way to the exit, while it proves its route from the
exit, and while it proves it from the start. On Small and on Medium each part has a row of its own.

## Why this way

- **One row of weights had to serve two kinds of maze.** Echelon's network is a single layer. What is the same for all lookouts of
  a choice cancels out there, like the size of the maze or the part of the search. Weights evolved for Small alone beat close first with
  2 to 5 routes, while Echelon loses to it with 3 to 5. But they searched about 7% longer than Echelon with one route.
- **The conflict is in the search for the exit.** There the mouse can't know how many routes there are. The proof from the start never
  comes with one route, so better weights for it cost nothing: Echelon with only those changed searches 1.4 to 1.6% less on
  Small with 3 to 5 routes.
- **It needs no new contract.** Inputs 17 and 23 name the part and input 21 the size. A hidden layer of 14 units shuts off the rows
  that don't apply (`join` in `race_parts.py`). That makes 365 numbers.
- **Big and Massive keep Echelon's weights.** The new proof weights made the search 1.3% longer on Big and 1.7% on Massive with 2 to 5
  routes. Weights of their own were not tried, because a game takes 50 times as long on Big as on Small, and 600 times on Massive.

## The training

`race_parts.py`, with 28 candidates on half the mazes that `race.py` plays, 60 generations, and the mean of the last 15 guesses. The cost
counts every number of routes alike. With a as the change against close first and b against Echelon, it is the mean of
(a + b) / 2 + max(0, a) + 10 max(0, b). The 10 is there because 3 points lost with one route bought about 12 with the others in
trials, so a small factor would have paid for that.

Three seeds for each size came out alike, 1.6 to 1.7% below Echelon on Small and 1.0 to 1.3% on Medium. One was picked on mazes of
its own, and it did well again on two more sets that nothing had used.

**What didn't help**, all on `validation-` mazes:

- **Going over to other weights once the mouse has seen a loop**, which means there are 3 routes or more: 0.1% on Small. Before the exit is
  found, a loop shows up in 14% of the games with 3 routes and 39% with 5, and never with 2.
- **Planning the proof as a tour through every place still worth a look, back to the start.** Proving from the start is 38 to 46% of the
  search with 2 routes or more, but the tour searched as long as Echelon on Big and 2% longer on Massive.

The scripts and all the tables are on the owner's branch `research/echelon-next`, which is not on GitHub.

## The final comparison for Genos

Played on new `compare-genos-` mazes, against Echelon and the close-first rule. The seconds are for exploring plus driving back, with
95% intervals for the changes. Solve times are means over 30 mazes on a 2-core cloud machine.

| | Routes | Search time: Echelon, close first, Genos | Genos against Echelon | Genos against close first | Solve time: Echelon, Genos |
| --- | --- | --- | --- | --- | --- |
| Small, 1,000 | 1 | 55.1, 58.2, 55.0 s | −0.21% (−0.93% to +0.51%) | −5.49% (−6.47% to −4.50%) | 2.7, 3.2 ms |
|  | 2 | 40.9, 40.6, 40.0 s | −2.32% (−3.01% to −1.64%) | −1.42% (−2.36% to −0.47%) | 1.9, 2.6 ms |
|  | 3 | 40.4, 39.3, 39.2 s | −2.77% (−3.51% to −2.03%) | −0.28% (−1.31% to +0.74%) | 2.3, 2.7 ms |
|  | 4 | 41.3, 40.3, 40.2 s | −2.65% (−3.38% to −1.92%) | −0.20% (−1.20% to +0.79%) | 2.3, 2.9 ms |
|  | 5 | 41.4, 40.2, 40.3 s | −2.69% (−3.42% to −1.96%) | +0.24% (−0.75% to +1.23%) | 1.5, 1.9 ms |
| Medium, 1,000 | 1 | 201.1, 224.2, 200.4 s | −0.33% (−0.77% to +0.11%) | −10.59% (−11.53% to −9.67%) | 7.3, 8.0 ms |
|  | 2 | 146.7, 151.8, 143.1 s | −2.41% (−3.24% to −1.61%) | −5.68% (−6.75% to −4.57%) | 6.2, 6.4 ms |
|  | 3 | 148.5, 152.6, 145.4 s | −2.09% (−2.88% to −1.28%) | −4.70% (−5.82% to −3.54%) | 7.3, 7.7 ms |
|  | 4 | 152.1, 154.5, 148.9 s | −2.14% (−2.97% to −1.31%) | −3.61% (−4.74% to −2.47%) | 7.4, 8.5 ms |
|  | 5 | 153.3, 155.3, 149.9 s | −2.22% (−3.02% to −1.42%) | −3.44% (−4.55% to −2.29%) | 7.5, 8.8 ms |
| Big, 500 | 1 | 673.9, 783.1, 673.9 s | the same games | −13.95% (−15.53% to −12.32%) | 37.9, 41.0 ms |
|  | 2 | 475.3, 494.5, 475.3 s | the same games | −3.88% (−5.81% to −1.82%) | 37.3, 38.7 ms |
|  | 3 | 485.8, 500.4, 485.8 s | the same games | −2.92% (−4.92% to −0.78%) | 41.2, 42.8 ms |
|  | 4 | 505.1, 514.5, 505.1 s | the same games | −1.81% (−3.93% to +0.43%) | 41.3, 43.5 ms |
|  | 5 | 511.9, 518.8, 511.9 s | the same games | −1.34% (−3.55% to +1.00%) | 45.7, 48.1 ms |
| Massive, 200 | 1 | 2,244.3, 2,811.5, 2,244.3 s | the same games | −20.18% (−22.98% to −17.34%) | 333.2, 349.0 ms |
|  | 2 | 1,622.9, 1,792.7, 1,622.9 s | the same games | −9.47% (−14.66% to −4.52%) | 408.6, 419.8 ms |
|  | 3 | 1,657.2, 1,774.0, 1,657.2 s | the same games | −6.58% (−10.40% to −2.39%) | 469.1, 505.0 ms |
|  | 4 | 1,703.8, 1,863.8, 1,703.8 s | the same games | −8.58% (−13.20% to −3.91%) | 400.8, 413.4 ms |
|  | 5 | 1,721.7, 1,891.0, 1,721.7 s | the same games | −8.95% (−13.49% to −4.36%) | 418.6, 422.3 ms |

| The bar | Genos | |
| --- | --- | --- |
| Solves every maze, and every fast run is the quickest | all 13,500 | passes |
| No slower than Echelon with any size and route count, within the interval | quicker in all 10 cells on Small and Medium, though with one route the interval includes zero; the same games on Big and Massive | passes |
| Quicker than close first on average at each size | −1.4% on Small, −5.6% on Medium, −4.8% on Big and −10.8% on Massive | passes |

**On Small with 3 to 5 routes Genos is level with close first**, no longer behind it like Echelon, but not ahead either.
Its larger network makes a Massive maze take 4% longer to solve.

# Fluxion

**Outcome: Fluxion passed its bar.** Every fast run was the quickest one, and with 2 to 5 routes it searched 4 to 13% longer
than Echelon, by size. It ships with the pull request that holds these notes, and only the owner merges.

**Fluxion questions its route.** It is Echelon with another order of looking, and it says what it thinks. Once it has found a
first path to the exit, it goes back through the exit's other way in, compares the two, drives to the start and tries the first
path again for shortcuts. The owner asked for a mouse that questions its route like that. It isn't there to save time.

## Why this way

- **It goes all the way back through the other way in**, also when that can't be shorter any more. So there are always two
  numbers to compare. Turning round as soon as the other way can't win saved nothing. Over 1 to 5 routes it searched 3.0, 6.0 and
  10.2% longer than Echelon on Small, Medium and Big, against 2.8, 4.9 and 8.5% for going all the way.
- **The hopeful distances for the way back must not lead through the exit.** Otherwise the cells behind the other way
  in count as close to the start by way of the exit itself, though no route leads through there.
- **It drives to the start before it tries the first path again.** The side ways then come in the order in which it told of
  them. Other orders changed the search by 1% or less.
- **No training.** Weights evolved for this mouse, 18 generations from Echelon's, gained 0.1 to 2% on Small to Big and lost 1%
  on Massive. The close-first rule was slower on the three sizes it was tried on. So the network is Echelon's, as Cypher's is Baryon's.
- **With one route it searches like Echelon**, because the exit has a single way in. Then only the thoughts are new.

## The final comparison for Fluxion

Played once, on new `compare-fluxion-` mazes, against Echelon. The seconds are for exploring plus driving back, with a 95%
interval for the change. Solve times are means over 30 mazes on a 4-core cloud machine.

| | Routes | Search time: Echelon, Fluxion | Fluxion against Echelon | Solve time: Echelon, Fluxion |
| --- | --- | --- | --- | --- |
| Small, 1,000 | 1 | 54.9, 55.0 s | +0.09% (+0.06% to +0.12%) | 2.4, 2.6 ms |
| | 2 | 39.5, 41.2 s | +4.22% (+2.87% to +5.62%) | 2.1, 3.0 ms |
| | 3 | 39.2, 41.2 s | +4.92% (+3.54% to +6.34%) | 2.3, 2.9 ms |
| | 4 | 40.0, 41.5 s | +3.78% (+2.47% to +5.11%) | 2.2, 2.9 ms |
| | 5 | 40.2, 41.6 s | +3.32% (+2.05% to +4.65%) | 2.8, 3.5 ms |
| Medium, 1,000 | 1 | 201.9, 202.0 s | +0.02% (+0.01% to +0.02%) | 13.1, 15.4 ms |
| | 2 | 146.7, 158.7 s | +8.23% (+6.63% to +9.86%) | 8.0, 10.9 ms |
| | 3 | 148.0, 160.2 s | +8.21% (+6.73% to +9.72%) | 10.7, 14.3 ms |
| | 4 | 151.4, 162.7 s | +7.46% (+6.01% to +8.95%) | 9.5, 12.2 ms |
| | 5 | 153.5, 163.9 s | +6.76% (+5.36% to +8.22%) | 9.3, 11.2 ms |
| Big, 500 | 1 | 661.3, 661.3 s | 0.00% (0.00% to +0.01%) | 92.5, 111.5 ms |
| | 2 | 475.3, 547.1 s | +15.10% (+12.14% to +18.23%) | 76.5, 101.1 ms |
| | 3 | 487.0, 548.4 s | +12.61% (+9.83% to +15.54%) | 96.3, 128.5 ms |
| | 4 | 498.6, 557.7 s | +11.85% (+9.28% to +14.56%) | 95.3, 116.6 ms |
| | 5 | 505.1, 561.5 s | +11.17% (+8.69% to +13.82%) | 76.6, 101.2 ms |
| Massive, 200 | 1 | 2,225.4, 2,225.4 s | 0.00% | 832.9, 981.5 ms |
| | 2 | 1,607.4, 1,869.6 s | +16.31% (+11.61% to +21.37%) | 639.3, 838.8 ms |
| | 3 | 1,664.9, 1,897.7 s | +13.98% (+9.31% to +19.03%) | 844.8, 1,128.8 ms |
| | 4 | 1,721.7, 1,936.1 s | +12.45% (+8.13% to +17.12%) | 946.0, 1,141.5 ms |
| | 5 | 1,754.4, 1,941.7 s | +10.67% (+6.33% to +15.23%) | 824.3, 1,027.3 ms |

| The bar | Fluxion | |
| --- | --- | --- |
| Solves every maze, and every fast run is the quickest | all 13,500 | passes |
| Searches at most 15% longer than Echelon at every size, averaged over the route counts | with 2 to 5 routes 4.1% on Small, 7.7% on Medium, 12.7% on Big and 13.4% on Massive; less with the single route counted in | passes |

**With exactly 2 routes the large sizes are above 15%:** 15.1% on Big and 16.3% on Massive. The bar is about the average, but
that is where the questions cost the most.

# Echelon

**Outcome: Echelon passed the bar on average over the five route counts, but not everywhere.** With 2 to 5 routes alone it is
just under the 10% asked for, and on Small and Medium with 3 to 5 routes a plain rule is a little quicker. It ships with
the pull request that holds these notes, and only the owner merges.

**Echelon races the clock.** It explores and then runs like Dexis, but it goes by seconds. It sees up to 7 cells ahead,
straight on and along both diagonals, it drives diagonals, and it proves that its fast run is the quickest one.

## Why this way

- **Seeing ahead alone gains little.** It saves stops, but the mouse still has to drive to the same places. The gain comes
  from where it goes.
- **What to rule out, and from which end, matters most.** Once the mouse knows a way to the exit, only a few places can
  still lead to a better one. A first version listed every wall that any shorter route could cross, from either end, and
  searched about a tenth longer than Dexis on Big with 3 to 5 routes. Now the mouse follows the routes that could still be
  shorter from one end, up to where they leave the openings it knows. With one route the exit is a dead end, and starting
  there is far quicker. With several it has two ways in, and the start is the better end. The mouse can tell which it is.
- **Time is checked last.** The steps settle nearly everything and are cheap to follow. A longer route is quicker in 1% of the
  Small mazes with 4 routes and in 4% with 5.

## The training

`race.py` evolves the weights of a single layer by whole games. That came last, after what works for Dexis had failed:

- **Learning from single choices made it slower.** On top of the evolved weights, a network of 64 and 64 units trained on
  43,600 choices gained 4% on the close-first rule where the weights alone had gained 10%. With the first version's looser
  list of places it had looked fine, because then there were poor choices to unlearn.
- **Trying one weight at a time on whole games** showed what those choices had hidden. Leaning towards places where most
  walls are seen already, so that no corner is left behind, was worth 3% by itself.
- **A unit for each part of the search** (to the exit, and the proof from either end) gained nothing clear in 40
  generations: 0.3% on Small and nothing on Medium and Big.

The model that ships is what `python training/race.py --name echelon --codename Echelon` writes, after 60 generations. An
earlier run with other settings came out equally quick on mazes neither had seen.

## The final comparison for Echelon

Played once, on new `compare-echelon-` mazes, against Dexis and the close-first rule, which is the same mouse as Echelon
without the training. All three drive by the same rules here and cut corners, so only what they see and where they go makes a
difference. The seconds are for exploring plus driving back, with a 95% interval for the change. Solve times are means over 30
mazes on a 4-core cloud machine.

| | Routes | Search time: Dexis, close first, Echelon | Echelon against Dexis | Solve time: Dexis, Echelon |
| --- | --- | --- | --- | --- |
| Small, 1,000 | 1 | 63.6, 58.4, 55.7 s | −12.44% (−13.32% to −11.58%) | 3.9, 2.8 ms |
| | 2 | 42.2, 39.8, 39.9 s | −5.56% (−6.85% to −4.22%) | 2.7, 2.2 ms |
| | 3 | 41.4, 38.7, 39.3 s | −5.01% (−6.41% to −3.61%) | 2.9, 2.2 ms |
| | 4 | 42.4, 39.6, 40.4 s | −4.66% (−6.07% to −3.23%) | 3.4, 2.3 ms |
| | 5 | 42.4, 39.6, 40.5 s | −4.53% (−5.90% to −3.12%) | 3.0, 2.4 ms |
| Medium, 1,000 | 1 | 240.4, 225.1, 201.9 s | −16.03% (−17.08% to −15.04%) | 19.9, 14.6 ms |
| | 2 | 161.4, 151.1, 149.3 s | −7.50% (−8.92% to −6.04%) | 11.0, 9.3 ms |
| | 3 | 162.4, 151.9, 152.1 s | −6.36% (−7.83% to −4.83%) | 11.1, 9.2 ms |
| | 4 | 164.3, 153.3, 154.0 s | −6.25% (−7.68% to −4.76%) | 13.9, 11.0 ms |
| | 5 | 165.8, 154.7, 155.5 s | −6.23% (−7.67% to −4.76%) | 14.6, 11.8 ms |
| Big, 500 | 1 | 826.5, 786.5, 668.9 s | −19.07% (−20.55% to −17.55%) | 137.0, 111.6 ms |
| | 2 | 546.2, 512.4, 482.7 s | −11.64% (−13.34% to −9.87%) | 84.9, 79.5 ms |
| | 3 | 556.6, 519.5, 495.3 s | −11.01% (−12.71% to −9.22%) | 87.6, 81.4 ms |
| | 4 | 568.0, 530.2, 509.6 s | −10.27% (−12.01% to −8.46%) | 89.2, 74.3 ms |
| | 5 | 572.7, 533.6, 514.0 s | −10.25% (−12.02% to −8.36%) | 89.4, 74.1 ms |
| Massive, 200 | 1 | 2,829.5, 2,794.1, 2,273.5 s | −19.65% (−22.05% to −17.30%) | 1,379.0, 999.9 ms |
| | 2 | 1,861.5, 1,755.1, 1,593.9 s | −14.37% (−18.18% to −10.34%) | 717.0, 806.3 ms |
| | 3 | 1,871.8, 1,795.1, 1,605.5 s | −14.23% (−18.32% to −10.00%) | 690.8, 871.1 ms |
| | 4 | 1,927.4, 1,827.8, 1,649.7 s | −14.41% (−18.44% to −10.22%) | 724.0, 992.3 ms |
| | 5 | 1,961.6, 1,847.2, 1,673.7 s | −14.68% (−18.50% to −10.66%) | 771.2, 1,102.3 ms |

| The bar | Echelon | |
| --- | --- | --- |
| Solves every maze, and every fast run is the quickest | all 13,500 | passes |
| At least 10% less search time than Dexis, averaged over the four sizes | 16.8% with 1 route, 9.8% with 2, 9.2% with 3, and 8.9% with 4 and 5: 10.7% over all | passes on average |
| The interval shows less search time at every size | yes, with every route count | passes |
| Quicker than the close-first rule | with 1 route, and on Big and Massive with every route count; not on Small and Medium with 3 to 5 | misses in part |
| Massive in 3 seconds or less on average | 1.0 s over the route counts | passes |
| File under 100 KB | 324 bytes | passes |

**The training doesn't help on every maze.** With 3 to 5 routes the close-first rule alone is a little quicker than Echelon on
Small (1.6 to 2.3%) and Medium (0.1 to 0.5%), and with 2 routes they are level on Small. Averaged over all sizes and route
counts, Echelon searches 10.7% less than Dexis and the rule 6.0%, because the training gains the most on Big and Massive.

# Dexis

**Outcome: Dexis passed the bar on average over the three route counts.** A Massive maze with one route takes longer than
the bar's 1.5 seconds. It ships with the pull request that holds these notes, and only the owner merges.

**Dexis explores first and then runs**, like a robot in a Micromouse contest. It sees only the walls of its own cell. A
map and flood fill prove the shortest route, and a small network picks where to explore next. So a bad choice costs steps,
but never the shortest fast run.

## Why this way

- **Letting A\* read the maze leaves a network nothing to do.** On the way A\* found, the network was asked 0 times in 2,460
  mazes. Left to choose, it left the shortest route at 5% to 20% of the junctions.
- **Cypher as the explorer gained steps with one route, and nothing clear with 2 or 3.** Its 11×11 view also isn't one that a
  contest robot has.
- **A longer front sensor isn't worth adding.** Seeing 7 cells straight ahead changed the steps by 1% or less.
- **Proving the route costs steps.** Stopping early saves about a third of the exploring on Massive with 2 routes, but then
  only 80% of the fast runs are the shortest.

## The training

`hunt.py` tries up to six openings at a choice, plays each game to its end with the current network, and learns from the
steps. The settings that worked, now its defaults:

| Setting | Value |
| --- | --- |
| Network | 22 inputs, two hidden layers of 64, one score, on top of flood fill's own |
| Loss | the extra steps to expect from a mouse that picks by a softmax of the scores, with a temperature of 3 |
| Learning | rate 0.001, 10 epochs a round |
| Each round | a new network, trained on the last 8 rounds of games |
| Mazes per round | 6,000 Small, 4,000 Medium and 200 Big, with 1, 2 and 3 routes. No Massive |

- **Without flood fill as the base** a trial learned to run back and forth between far openings.
- **A low temperature learns noise.** At 0.1 to 0.3 the gain stayed small. Two openings often differ by luck alone.
- **Going on with the old network** instead of starting a new one each round learned less.
- **Teaching it to predict the number of steps** instead was much worse.
- **Hidden layers of 16 were too small**, 32 slightly worse, and larger ones than 64 no better.

The run took 14 rounds of about 4 minutes on 4 cores. It started from two rounds of games played with earlier settings, so
the same command won't give the same weights. Round 13, the last, was the best on the `validation-hunt-` mazes (13.0% fewer
steps than flood fill) and again on fresh `validation-pick-` ones (12.7%).

## The final comparison for Dexis

Played once, on new `compare-dexis-` mazes, against the same mouse without a network. The steps are for exploring plus
walking back, with a 95% interval for the change. Solve times are means over 60 mazes on a 4-core cloud machine.

| | Routes | Steps: flood fill, Dexis | Change | Time: flood fill, Dexis |
| --- | --- | --- | --- | --- |
| Small, 1,000 | 1 | 325, 286 | −11.88% (−12.93 to −10.78) | 1.1, 3.6 ms |
| | 2 | 201, 190 | −5.54% (−6.82 to −4.27) | 0.7, 2.4 ms |
| | 3 | 192, 185 | −3.57% (−4.95 to −2.18) | 0.7, 2.6 ms |
| Medium, 1,000 | 1 | 1,284, 1,086 | −15.44% (−16.41 to −14.46) | 10.1, 20.6 ms |
| | 2 | 796, 722 | −9.33% (−10.52 to −8.17) | 5.1, 12.2 ms |
| | 3 | 777, 716 | −7.86% (−9.11 to −6.60) | 4.8, 13.0 ms |
| Big, 500 | 1 | 4,555, 3,719 | −18.34% (−19.69 to −16.98) | 124.4, 159.1 ms |
| | 2 | 2,801, 2,447 | −12.64% (−14.43 to −10.89) | 54.2, 81.5 ms |
| | 3 | 2,802, 2,498 | −10.86% (−12.58 to −9.17) | 49.2, 82.7 ms |
| Massive, 200 | 1 | 16,594, 13,104 | −21.03% (−23.08 to −18.94) | 1,988.4, 1,866.5 ms |
| | 2 | 9,436, 7,849 | −16.82% (−20.14 to −13.54) | 899.1, 901.9 ms |
| | 3 | 9,532, 8,022 | −15.85% (−19.21 to −12.43) | 887.9, 888.8 ms |

| The bar | Dexis | |
| --- | --- | --- |
| Solves every maze, and every fast run is the shortest | all 8,100 | passes |
| At least 8% fewer steps, averaged over the four sizes | 16.67%, 11.08% and 9.54% with 1, 2 and 3 routes | passes |
| The interval shows fewer steps at every size | yes, with every route count | passes |
| Massive in 1.5 seconds or less on average | 1.22 s over the route counts, but 1.87 s with one route | passes on average |
| File under 100 KB | 24 KB | passes |

**Most of the time goes into flood fill, not the network.** On Massive with one route about half of it updates the distances
after each new wall, and the network takes about a tenth. Three rewrites played the same games no faster: walling off dead
ends, giving up on cells that are shut off, and clearing the outdated distances before searching again. So the AI
mice now solve in a background worker instead. It takes as long as before, but the page no longer freezes.

# Cypher

**Outcome: Cypher passed the whole bar and shipped** on 29 December 2026, on the owner's yes. See "The final comparison
for Cypher".

**Cypher is Baryon's network, unchanged, plus a map.** The app remembers every cell the mouse has seen and keeps it out
of branches that provably don't hold the exit. Nothing is trained for it.

## Why a map

Baryon forgets a cell once it leaves the window. 53% to 68% of its wasted steps were in branches that a map would have
ruled out. Short training trials on top of the map gained nothing.

## Fixed, not to be reopened

- The map goes in through a new contract, `mauze-ai-v3`: the inputs and outputs of v2, played with the map. v1 and v2
  stay frozen.
- Cypher gets `mauze-ai-cypher`. A newly trained network would come later and needs the owner's yes.
- No new runtime dependency, and no change to mazes, seeds or the generator.
- One pull request per change, and only the owner merges: the map, then `mauze-ai-v3`, then shipping Cypher.
- It ships only on the owner's yes, after one run on the `compare-` mazes.

**The bar, against Baryon:**

- At least as many mazes solved at every size.
- A mean ratio at least 10 points higher averaged over the four sizes, with the 95% interval above zero at every size.
- A mean Massive solve time no slower on the same machine, and a file under 2 MB.

## How the map works

`src/core/ai/mazeMap.ts` has the rule. In short:

- The known cells that the mouse could walk to are a tree. A door is an opening from that tree to an unseen cell.
- A flood from the exit runs through everything outside the tree and stops only at walls the mouse has seen. A door that
  it cannot reach is closed for good.
- A direction is allowed while an open door lies that way. Once the exit is in the tree, only the way to it is allowed.
- With one way left the app doesn't ask the network, so that move has no scores.

**Loops make it slower, never stuck without a way.** Several routes to the exit make loops. A closed door may then hide a
shortcut that comes back into known cells, so Cypher can miss the fastest route. A way to the exit still always stays
open: take any route to it and look at the last point where that route leaves the tree. From there it never comes back, so
the flood reaches the door at that point. In 236,000 steps on mazes with loops, no step was left without one.

**Training for v3 needs a Python copy of the map first.** Only the observation is copied so far, and that is v2's.

## Checks

- The map agrees with a slow, plain version of the rule at every step of about 400,000, on routes that also go where the
  map says not to.
- The step counts match those of the research version exactly, in total over the first `cypher-final-<size>-` mazes:

| | Small, 100 | Medium, 50 | Big, 20 | Massive, 10 |
| --- | --- | --- | --- | --- |
| Baryon | 14,533 | 30,777 | 36,635 | 88,797 |
| Cypher | 11,515 | 23,931 | 28,687 | 56,207 |

- On the `validation-` mazes, with solve times from a 4-core cloud machine:

| | Solved, Baryon | Solved, Cypher | Ratio, Baryon | Ratio, Cypher | Difference in points | Time, Baryon | Time, Cypher |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Small, 4,000 | 4,000 | 4,000 | 75.23% | 88.51% | +13.27 (+12.84 to +13.71) | 20.0 ms | 4.5 ms |
| Medium, 4,000 | 3,996 | 4,000 | 68.65% | 81.08% | +12.42 (+12.08 to +12.77) | 68.9 ms | 32.2 ms |
| Big, 2,000 | 1,995 | 2,000 | 62.63% | 76.96% | +14.33 (+13.83 to +14.85) | 231.0 ms | 111.0 ms |
| Massive, 2,000 | 1,984 | 2,000 | 57.39% | 73.80% | +16.41 (+15.86 to +16.99) | 819.0 ms | 586.1 ms |

That is 14.11 points more on average.

**The flood is most of the map's cost.** On Massive it visits about 7,700 cells a step. Written with the usual grid
helpers it made Cypher slower than Baryon there, so it uses plain arrays.

## The final comparison for Cypher

Played once, on the `compare-` mazes, with the app's own solver. Solve times are means over 100 mazes per size on a
4-core cloud machine.

| | Solved: Axion, Baryon, Cypher | Ratio: Axion, Baryon, Cypher | Cypher over Baryon, in points | Time: Axion, Baryon, Cypher |
| --- | --- | --- | --- | --- |
| Small, 4,000 | 3,999, 3,998, 4,000 | 73.99%, 74.99%, 88.48% | +13.50 (+13.06 to +13.95) | 17.3, 25.2, 4.6 ms |
| Medium, 4,000 | 3,997, 4,000, 4,000 | 67.19%, 68.45%, 80.97% | +12.52 (+12.17 to +12.87) | 53.5, 73.8, 32.1 ms |
| Big, 2,000 | 1,997, 1,997, 2,000 | 60.38%, 63.10%, 76.67% | +13.57 (+13.06 to +14.08) | 196.6, 257.2, 124.3 ms |
| Massive, 2,000 | 1,989, 1,978, 2,000 | 55.74%, 57.86%, 74.30% | +16.43 (+15.88 to +17.01) | 618.4, 944.5, 616.7 ms |

| The bar | Cypher | |
| --- | --- | --- |
| Solves at least as many as Baryon at every size | all 12,000 | passes |
| At least 10 points more on average | +14.00 | passes |
| The interval is above zero at every size | yes | passes |
| Massive solve time no slower than Baryon's | 0.65 times | passes |
| File under 2 MB | 0.88 MB | passes |

## Training a network for the map

Not done. Dexis became another kind of mouse instead.

- **A Python copy of the map comes first**, with fixtures that prove it matches the app's.
- **There may be little to gain.** Two half-hour PPO trials from Baryon under the map gained up to a point on Small and
  Medium and lost 3 to 4 on Massive.
- **The network is now asked only where more than one way is left**, so it should learn from those choices alone.
- The `compare-` mazes have now decided on Cypher. Tune on `validation-` as before.

# Baryon

**Outcome: no model passed the bar.** The best one, D, gained 1.8 points where 3 were asked for, and solved fewer
Massive mazes than Axion. The owner saw the table and chose to ship D as Baryon anyway, on 29 December 2026. See
"The final comparison" at the end.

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

**11×11 won this round**, and the larger network showed no gain. Seeds 2 and 3 were added because seed 1 alone put
9×9 below 7×7, which a wider view cannot explain. But much of 11×11's lead turned out to be luck with stuck runs: see
"The gradual start".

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

## The gradual start

The stuck runs had a cause. With the learning rate at 2e-3 from the first step, 34% to 45% of the 64 shared
first-layer features switched off for good in round 1, and 9 of the 16 in the second layer. `--warmup 3000` lets the
rate climb first, and after 12 rounds 51 to 57 of the 64 were still in use.

Mean ratio over the four sizes on `train.py`'s validation mazes, where Axion scores 65.2%. All runs are 11×11 and
500 rounds long:

| Seed | Without warmup | With warmup |
| --- | --- | --- |
| 1 | about 45%, stopped at round 360 | 65.2% |
| 2 | 64.3% at best | not run |
| 3 | about 52%, stopped around round 260 | 65.9% |
| 4 | about 57%, stopped around round 260 | 65.2% |

**It also undoes the first window comparison.** 7×7 with warmup reaches 64.0%, 64.7% and 59.2% after 150 rounds, a mean
of 62.6%, up from 56.2% and above the 60.2% that made 11×11 the winner. With warmup and seed 1, 9×9 scores 62.2% and
11×11 60.3% after 150 rounds. So the choice of 11×11 rests on the full runs below, not on the table above.

On the full `validation-` mazes, warmup seeds 1, 3 and 4 beat Axion by 0.7, 0.9 and 0.4 points, and seed 2 without
warmup lost by 0.6. **Seed 1 became model C**, because it solves the most: 1,981 Massive mazes against 1,953 for seed 3.

## PPO

All trials started from Axion, and the settings were tuned on `validation-` mazes only (2,000, 2,000, 1,000 and
1,000). Axion's mean ratio there is 64.9%.

| Trial | Rounds | Learning rate | Penalty at forks | Other | Best kept, or last | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| t1 | 100 | 1e-4 | 1 → 0.1 | no corridor penalty | 65.3% | small gain |
| t2 | 60 | 5e-4 | 0.05 → 0.01 | no corridor penalty | 63.1% | Massive solved fell to 92.5%, from loops |
| t3 | 100 | 3e-4 | 0.2 → 0.05 | | 65.1% | small gain |
| t4 | 100 | 1e-4 | 0.1 → 0.02 | | 65.5% | best settings |
| t5 | 300 | 1e-4 | 0.1 → 0.02 | | 65.5% | **model B** |
| t6 | 160 | 3e-4 | 0.05 → 0.01 | averaged weights | 65.2% | stopped, Massive solved too low |

**The corridor penalty matters.** PPO learns only at forks, but the network is shared, so its behaviour in corridors
drifted too, and one habit of turning back there makes a loop.

**D** is t5's recipe from C with three seeds. All three stopped by the solve-rate rule, after 200, 100 and 60 rounds.
Seed 1 rose from 65.4% to 66.2% and became D. Seed 2 reached 65.9%, and seed 3 never had a check it could keep.

**E** is C with 35 more rounds of imitation at a learning rate of 2e-4, about 6,000 steps. A full PPO run is about 6,800
steps, though D stopped at 4,440. The best round was the fifth.

## The final comparison

Played once, on the `compare-` mazes, with the app's own solver. C, D and E are 11×11 and trimmed.

- **A** is Axion.
- **B** is Axion plus PPO.
- **C** is the full 11×11 imitation run.
- **D** is C plus PPO. It shipped as Baryon.
- **E** is C plus extra imitation.

Mazes solved:

| | A | B | C | D | E |
| --- | --- | --- | --- | --- | --- |
| Small, of 4,000 | 3,999 | 4,000 | 3,998 | 3,998 | 3,998 |
| Medium, of 4,000 | 3,997 | 4,000 | 3,996 | 4,000 | 3,996 |
| Big, of 2,000 | 1,997 | 1,995 | 1,997 | 1,997 | 1,993 |
| Massive, of 2,000 | 1,989 | 1,988 | 1,980 | 1,978 | 1,963 |

Optimal ratio, and the difference from Axion in points with its 95% interval:

| | A | B | C | D | E |
| --- | --- | --- | --- | --- | --- |
| Small | 73.99% | +0.29 (-0.19 to +0.77) | +0.99 (+0.21 to +1.78) | +1.00 (+0.25 to +1.76) | +0.96 (+0.18 to +1.75) |
| Medium | 67.19% | +0.02 (-0.48 to +0.51) | +0.62 (-0.14 to +1.37) | +1.27 (+0.55 to +2.00) | +0.93 (+0.19 to +1.69) |
| Big | 60.38% | +0.92 (+0.23 to +1.60) | +1.54 (+0.52 to +2.59) | +2.72 (+1.71 to +3.72) | +1.48 (+0.44 to +2.54) |
| Massive | 55.74% | +1.33 (+0.70 to +1.96) | +0.71 (-0.28 to +1.68) | +2.12 (+1.16 to +3.08) | +0.41 (-0.60 to +1.39) |
| **Average** | | **+0.64** | **+0.96** | **+1.78** | **+0.95** |

File size, and mean solve time over 100 Massive mazes:

| | A | B | C | D | E |
| --- | --- | --- | --- | --- | --- |
| File | 0.79 MB | 0.79 MB | 0.88 MB | 0.88 MB | 0.88 MB |
| Massive solve time | 619 ms | 592 ms | 864 ms | 902 ms | 888 ms |

**D is the best model, and it does not pass:**

| The bar | D | |
| --- | --- | --- |
| Solves at least as many as Axion at every size | 1 fewer Small, 11 fewer Massive | fails |
| At least 3 points more on average | +1.78 | fails |
| The interval is above zero at every size | yes | passes |
| File under 2 MB | 0.88 MB | passes |
| Massive solve time at most twice Axion's | 1.46 times | passes |

**Where D's 1.78 points come from:**

- **0.96 from the 11×11 run (C - A).** That is not the view alone: C also has the gradual start, and was picked from
  several seeds.
- **0.82 from PPO (D - C).** Extra imitation gave nothing (E - C is -0.01), so it is PPO and not just more training.
  From Axion, PPO gave 0.64 (B - A).

**What a next attempt should know:** every imitation run levels off near Axion's score, whatever its window, though
the 11×11 ones do use their view. They pick the right branch first about 95% of the time against Axion's 93%, and enter
half of the dead ends three cells deep against Axion's 79%. They also loop more often on Massive, so a wider view needs
a remedy for loops before anything else.

# Shelved: Hunt-and-Kill mazes

**Outcome: built, shipped for about an hour on December 31, 2026, and taken out again.** The owner chose to shelve it for
now. It is not in the app, and nothing here is waiting for it.

- **What it was:** a second maze algorithm with shorter routes, in pull request 36, with its tests, its notes on how every
  mouse did, and `mazeBuilder.ts`, which carves another maze where the routes have no room. The branch `feat/hunt-and-kill`
  still has it all.
- **To bring it back**, revert the pull request that took it out, which also removes this section. Merging the branch again
  won't do it, because git counts it as merged already. It needs a new yes from the owner.
- **Keep the id `hunt-and-kill` free.** Links and exported runs with it were made in that time. A link opens the same seed
  with Recursive Backtracking now, so another maze. An exported run still replays, because it holds its own maze.
