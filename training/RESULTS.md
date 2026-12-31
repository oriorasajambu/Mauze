# Mauze AI results

Written by `npm run benchmark`. No maze here was used in training.

**Reading the numbers:** the mice do not play the same game. A* and BFS read the whole maze and jump
from one branch to another for a single counted step, and their final route is always the shortest one.
An AI mouse sees only the cells around it, 7×7 for Axion and the demo model and 11×11 for Baryon and Cypher.
It walks every step, dead ends and the way back out included. Cypher has Baryon's network, and it also remembers
every cell it has seen: a fixed rule keeps it out of branches that provably don't hold the exit.

Dexis, Echelon, Fluxion and Genos play yet another game. They explore until they have proven the best route, walk back to the
start and run it. Dexis sees only the walls of its own cell and goes for the shortest route. Echelon also sees ahead, cuts
corners and goes for the quickest one. Fluxion is Echelon with another order of looking: it goes back through the exit's
other way in first. Genos is Echelon with other weights on Small and Medium. "Steps when solved" counts all three parts.
"Search steps" is exploring plus the walk back, and "Fast run steps" is the run alone. The mice to compare their search with
are not in the app: [NOTES.md](NOTES.md) has those comparisons.

"Search time" and "Run time" are what the walk would take a robot in a real maze. The README says how they are worked out.

"Optimal ratio" compares each mouse's effort with the shortest route, not the route it ends up drawing. An
unsolved maze counts as a ratio of 0. Solve time depends on the machine.

## Small (15×15)

500 mazes, shortest route 100 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 151 | — | — | 50.5 s | — | 127 | 74.4% | 12.6 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 149 | — | — | 50.0 s | — | 126 | 75.0% | 18.3 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 118 | — | — | 42.6 s | — | 110 | 87.6% | 3.6 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 388 | 287 | 100 | 67.4 s | 7.4 s | 144 | 26.0% | 2.8 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 370 | 270 | 100 | 55.8 s | 6.3 s | 136 | 27.2% | 1.6 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 370 | 270 | 100 | 55.8 s | 6.3 s | 136 | 27.2% | 1.6 ms |
| Mauze AI (Genos) | 500 / 500 | 0 | 0 | 370 | 270 | 100 | 55.8 s | 6.3 s | 136 | 27.2% | 1.6 ms |
| Demo model | 500 / 500 | 0 | 0 | 193 | — | — | 62.0 s | — | 148 | 59.2% | 2.6 ms |
| A* | 500 / 500 | 0 | 0 | 290 | — | — | — | 7.4 s | 208 | 34.9% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 396 | — | — | — | 7.4 s | 218 | 25.9% | 0.0 ms |

## Medium (31×31)

500 mazes, shortest route 347 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 603 | — | — | 192.9 s | — | 476 | 67.5% | 47.2 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 582 | — | — | 187.6 s | — | 465 | 68.8% | 63.7 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 458 | — | — | 158.4 s | — | 403 | 80.9% | 24.1 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 1,425 | 1,079 | 347 | 251.8 s | 25.7 s | 537 | 24.4% | 14.8 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 1,324 | 977 | 347 | 200.8 s | 21.6 s | 481 | 26.3% | 7.9 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 1,324 | 977 | 347 | 200.8 s | 21.6 s | 481 | 26.3% | 8.0 ms |
| Mauze AI (Genos) | 500 / 500 | 0 | 0 | 1,317 | 970 | 347 | 199.9 s | 21.6 s | 479 | 26.4% | 8.7 ms |
| Demo model | 500 / 500 | 0 | 0 | 812 | — | — | 249.9 s | — | 580 | 49.0% | 10.6 ms |
| A* | 500 / 500 | 0 | 0 | 1,291 | — | — | — | 25.7 s | 891 | 27.0% | 0.2 ms |
| BFS | 500 / 500 | 0 | 0 | 1,736 | — | — | — | 25.7 s | 917 | 20.2% | 0.1 ms |

## Big (61×61)

500 mazes, shortest route 1,116 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 2,220 | — | — | 686.1 s | — | 1,669 | 59.9% | 168.2 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 2,151 | — | — | 668.3 s | — | 1,635 | 62.2% | 223.6 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 1,597 | — | — | 537.5 s | — | 1,357 | 76.0% | 103.3 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 4,856 | 3,740 | 1,116 | 868.8 s | 83.0 s | 1,854 | 23.2% | 102.3 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 4,386 | 3,270 | 1,116 | 672.5 s | 69.5 s | 1,603 | 25.6% | 45.8 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 4,386 | 3,270 | 1,116 | 672.5 s | 69.5 s | 1,603 | 25.6% | 46.6 ms |
| Mauze AI (Genos) | 500 / 500 | 0 | 0 | 4,386 | 3,270 | 1,116 | 672.5 s | 69.5 s | 1,603 | 25.6% | 49.4 ms |
| Demo model | 500 / 500 | 0 | 0 | 3,213 | — | — | 950.5 s | — | 2,165 | 40.5% | 41.3 ms |
| A* | 500 / 500 | 0 | 0 | 5,127 | — | — | — | 83.0 s | 3,489 | 21.8% | 0.6 ms |
| BFS | 500 / 500 | 0 | 0 | 6,831 | — | — | — | 83.0 s | 3,547 | 16.5% | 0.4 ms |

## Massive (121×121)

500 mazes, shortest route 3,652 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 498 / 500 | 2 | 0 | 7,848 | — | — | 2,381.5 s | — | 5,751 | 57.8% | 580.1 ms |
| Mauze AI (Baryon) | 496 / 500 | 4 | 0 | 7,716 | — | — | 2,342.6 s | — | 5,703 | 58.6% | 782.5 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 5,357 | — | — | 1,788.8 s | — | 4,506 | 74.4% | 547.0 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 16,744 | 13,092 | 3,652 | 3,025.7 s | 271.6 s | 6,435 | 22.0% | 974.9 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 14,704 | 11,052 | 3,652 | 2,248.3 s | 227.4 s | 5,324 | 25.0% | 328.8 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 14,704 | 11,052 | 3,652 | 2,248.3 s | 227.4 s | 5,324 | 25.0% | 330.8 ms |
| Mauze AI (Genos) | 500 / 500 | 0 | 0 | 14,704 | 11,052 | 3,652 | 2,248.3 s | 227.4 s | 5,324 | 25.0% | 344.5 ms |
| Demo model | 498 / 500 | 0 | 2 | 12,465 | — | — | 3,588.6 s | — | 8,085 | 33.7% | 161.9 ms |
| A* | 500 / 500 | 0 | 0 | 20,496 | — | — | — | 271.6 s | 13,819 | 17.9% | 2.7 ms |
| BFS | 500 / 500 | 0 | 0 | 27,147 | — | — | — | 271.6 s | 13,930 | 13.5% | 2.2 ms |
