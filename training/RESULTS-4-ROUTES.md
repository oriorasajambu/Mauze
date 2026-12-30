# Mauze AI results with 4 routes to the exit

Written by `npm run benchmark -- --routes 4`. [RESULTS.md](RESULTS.md) says how to read the numbers. The mazes have the
same seeds as there, with walls opened until 4 routes lead to the exit. Only Dexis and Echelon were trained on such mazes.

"Optimal ratio" compares with the shortest route. The routes of a maze are listed by length, averaged over the mazes.
A mouse that didn't reach the exit counts as one that didn't take the shortest route.

## Small (15×15)

500 mazes, routes of 38 · 43 · 48 · 55 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 68 | — | — | 22.9 s | — | 58 | 68.4% | 29.8% | 6.7 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 61 | — | — | 21.3 s | — | 55 | 72.6% | 28.4% | 8.8 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 52 | — | — | 18.5 s | — | 48 | 79.8% | 55.2% | 3.0 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 220 | 182 | 38 | 43.7 s | 2.8 s | 93 | 18.2% | 100.0% | 2.5 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 233 | 196 | 38 | 40.1 s | 2.4 s | 96 | 16.9% | 98.4% | 2.0 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 202 | 164 | 38 | 41.3 s | 2.4 s | 109 | 20.0% | 98.4% | 1.9 ms |
| Demo model | 500 / 500 | 0 | 0 | 69 | — | — | 23.2 s | — | 57 | 68.1% | 49.4% | 1.1 ms |
| A* | 500 / 500 | 0 | 0 | 135 | — | — | — | 2.8 s | 96 | 31.0% | 100.0% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 253 | — | — | — | 2.8 s | 129 | 15.4% | 100.0% | 0.0 ms |

## Medium (31×31)

500 mazes, routes of 119 · 136 · 152 · 172 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 274 | — | — | 86.1 s | — | 212 | 62.0% | 25.8% | 23.5 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 235 | — | — | 77.2 s | — | 193 | 65.8% | 22.0% | 28.6 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 170 | — | — | 60.1 s | — | 154 | 77.0% | 46.0% | 15.3 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 844 | 724 | 119 | 172.3 s | 8.8 s | 367 | 14.7% | 100.0% | 12.8 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 875 | 756 | 119 | 150.1 s | 7.5 s | 349 | 14.1% | 100.0% | 9.6 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 836 | 717 | 119 | 160.4 s | 7.5 s | 396 | 15.0% | 100.0% | 10.4 ms |
| Demo model | 500 / 500 | 0 | 0 | 308 | — | — | 96.1 s | — | 225 | 54.3% | 44.6% | 4.5 ms |
| A* | 500 / 500 | 0 | 0 | 594 | — | — | — | 8.8 s | 406 | 22.4% | 100.0% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 947 | — | — | — | 8.8 s | 477 | 13.1% | 100.0% | 0.1 ms |

## Big (61×61)

500 mazes, routes of 367 · 420 · 467 · 527 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 499 / 500 | 1 | 0 | 979 | — | — | 295.3 s | — | 713 | 57.9% | 27.6% | 83.6 ms |
| Mauze AI (Baryon) | 497 / 500 | 3 | 0 | 815 | — | — | 257.1 s | — | 639 | 63.7% | 23.6% | 99.4 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 584 | — | — | 198.9 s | — | 504 | 73.6% | 42.2% | 64.9 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 2,966 | 2,599 | 367 | 614.8 s | 27.2 s | 1,312 | 12.6% | 100.0% | 85.3 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 3,116 | 2,749 | 367 | 520.9 s | 22.8 s | 1,182 | 12.1% | 100.0% | 81.7 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 3,094 | 2,727 | 367 | 569.4 s | 22.8 s | 1,360 | 12.2% | 100.0% | 87.4 ms |
| Demo model | 499 / 500 | 1 | 0 | 1,219 | — | — | 363.2 s | — | 830 | 47.5% | 41.0% | 17.7 ms |
| A* | 500 / 500 | 0 | 0 | 2,303 | — | — | — | 27.2 s | 1,546 | 17.5% | 100.0% | 0.4 ms |
| BFS | 500 / 500 | 0 | 0 | 3,387 | — | — | — | 27.2 s | 1,700 | 11.4% | 100.0% | 0.2 ms |

## Massive (121×121)

500 mazes, routes of 1,101 · 1,259 · 1,402 · 1,587 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 497 / 500 | 3 | 0 | 3,414 | — | — | 998.5 s | — | 2,404 | 53.0% | 27.4% | 321.2 ms |
| Mauze AI (Baryon) | 497 / 500 | 3 | 0 | 2,620 | — | — | 814.8 s | — | 2,002 | 60.1% | 21.8% | 332.3 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 1,897 | — | — | 635.0 s | — | 1,600 | 69.4% | 37.6% | 336.3 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 9,926 | 8,825 | 1,101 | 2,081.7 s | 81.9 s | 4,446 | 11.0% | 100.0% | 787.5 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 10,318 | 9,217 | 1,101 | 1,681.9 s | 68.6 s | 3,744 | 10.9% | 100.0% | 966.8 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 10,514 | 9,413 | 1,101 | 1,871.4 s | 68.6 s | 4,367 | 10.4% | 100.0% | 997.8 ms |
| Demo model | 498 / 500 | 1 | 1 | 4,334 | — | — | 1,257.9 s | — | 2,864 | 39.6% | 38.0% | 68.5 ms |
| A* | 500 / 500 | 0 | 0 | 8,644 | — | — | — | 81.9 s | 5,757 | 14.3% | 100.0% | 1.5 ms |
| BFS | 500 / 500 | 0 | 0 | 12,126 | — | — | — | 81.9 s | 6,074 | 9.8% | 100.0% | 1.2 ms |
