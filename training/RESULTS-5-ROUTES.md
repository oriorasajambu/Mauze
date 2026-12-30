# Mauze AI results with 5 routes to the exit

Written by `npm run benchmark -- --routes 5`. [RESULTS.md](RESULTS.md) says how to read the numbers. The mazes have the
same seeds as there, with walls opened until 5 routes lead to the exit. Only Dexis and Echelon were trained on such mazes.

"Optimal ratio" compares with the shortest route. The routes of a maze are listed by length, averaged over the mazes.
A mouse that didn't reach the exit counts as one that didn't take the shortest route.

## Small (15×15)

500 mazes, routes of 38 · 42 · 46 · 50 · 55 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 71 | — | — | 23.5 s | — | 59 | 66.0% | 26.2% | 7.8 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 65 | — | — | 22.0 s | — | 56 | 70.1% | 30.2% | 9.7 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 52 | — | — | 18.3 s | — | 48 | 80.2% | 53.8% | 3.3 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 220 | 183 | 38 | 43.9 s | 2.8 s | 94 | 18.2% | 100.0% | 3.2 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 234 | 196 | 38 | 40.3 s | 2.4 s | 96 | 16.9% | 98.6% | 3.2 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 202 | 164 | 38 | 41.1 s | 2.4 s | 109 | 20.0% | 98.6% | 1.9 ms |
| Demo model | 500 / 500 | 0 | 0 | 70 | — | — | 23.4 s | — | 58 | 67.7% | 46.4% | 1.3 ms |
| A* | 500 / 500 | 0 | 0 | 138 | — | — | — | 2.8 s | 98 | 30.5% | 100.0% | 0.2 ms |
| BFS | 500 / 500 | 0 | 0 | 259 | — | — | — | 2.8 s | 131 | 15.1% | 100.0% | 0.0 ms |

## Medium (31×31)

500 mazes, routes of 119 · 130 · 143 · 158 · 172 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 277 | — | — | 86.6 s | — | 212 | 61.8% | 23.6% | 25.3 ms |
| Mauze AI (Baryon) | 499 / 500 | 1 | 0 | 237 | — | — | 77.3 s | — | 194 | 64.7% | 22.2% | 29.9 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 171 | — | — | 59.9 s | — | 153 | 76.8% | 43.8% | 15.7 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 846 | 727 | 119 | 173.1 s | 8.8 s | 368 | 14.6% | 100.0% | 13.2 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 882 | 763 | 119 | 151.0 s | 7.4 s | 351 | 13.9% | 99.6% | 10.5 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 843 | 725 | 119 | 160.8 s | 7.4 s | 396 | 14.8% | 99.6% | 12.0 ms |
| Demo model | 500 / 500 | 0 | 0 | 296 | — | — | 93.2 s | — | 219 | 54.7% | 43.2% | 4.3 ms |
| A* | 500 / 500 | 0 | 0 | 604 | — | — | — | 8.8 s | 412 | 22.0% | 100.0% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 962 | — | — | — | 8.8 s | 484 | 12.8% | 100.0% | 0.1 ms |

## Big (61×61)

500 mazes, routes of 365 · 401 · 442 · 485 · 528 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 497 / 500 | 3 | 0 | 979 | — | — | 295.6 s | — | 717 | 57.0% | 27.2% | 88.6 ms |
| Mauze AI (Baryon) | 498 / 500 | 2 | 0 | 826 | — | — | 259.4 s | — | 643 | 63.0% | 22.0% | 102.2 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 578 | — | — | 196.6 s | — | 498 | 73.8% | 41.8% | 65.1 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 2,976 | 2,611 | 365 | 617.9 s | 27.1 s | 1,318 | 12.5% | 100.0% | 87.9 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 3,150 | 2,785 | 365 | 528.1 s | 22.7 s | 1,199 | 11.9% | 100.0% | 89.1 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 3,130 | 2,766 | 365 | 575.9 s | 22.7 s | 1,374 | 12.0% | 100.0% | 90.9 ms |
| Demo model | 499 / 500 | 1 | 0 | 1,217 | — | — | 362.4 s | — | 827 | 47.2% | 40.0% | 18.2 ms |
| A* | 500 / 500 | 0 | 0 | 2,336 | — | — | — | 27.1 s | 1,568 | 17.2% | 100.0% | 0.4 ms |
| BFS | 500 / 500 | 0 | 0 | 3,438 | — | — | — | 27.1 s | 1,725 | 11.2% | 100.0% | 0.3 ms |

## Massive (121×121)

500 mazes, routes of 1,096 · 1,204 · 1,322 · 1,453 · 1,589 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 499 / 500 | 1 | 0 | 3,480 | — | — | 1,014.3 s | — | 2,421 | 52.6% | 24.8% | 316.1 ms |
| Mauze AI (Baryon) | 497 / 500 | 3 | 0 | 2,680 | — | — | 826.6 s | — | 2,017 | 59.8% | 20.4% | 321.4 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 1,873 | — | — | 625.3 s | — | 1,574 | 69.6% | 36.4% | 313.1 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 9,948 | 8,852 | 1,096 | 2,088.8 s | 81.5 s | 4,460 | 10.9% | 100.0% | 765.2 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 10,349 | 9,253 | 1,096 | 1,693.7 s | 68.2 s | 3,778 | 10.7% | 100.0% | 932.8 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 10,691 | 9,596 | 1,096 | 1,886.7 s | 68.2 s | 4,380 | 10.2% | 100.0% | 969.3 ms |
| Demo model | 498 / 500 | 1 | 1 | 4,308 | — | — | 1,248.8 s | — | 2,842 | 39.6% | 36.6% | 65.9 ms |
| A* | 500 / 500 | 0 | 0 | 8,805 | — | — | — | 81.5 s | 5,863 | 14.0% | 100.0% | 1.4 ms |
| BFS | 500 / 500 | 0 | 0 | 12,354 | — | — | — | 81.5 s | 6,188 | 9.6% | 100.0% | 1.1 ms |
