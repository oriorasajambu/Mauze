# Mauze AI results with 3 routes to the exit

Written by `npm run benchmark -- --routes 3`. [RESULTS.md](RESULTS.md) says how to read the numbers. The mazes have the
same seeds as there, with walls opened until 3 routes lead to the exit. Only Dexis and Echelon were trained on such mazes.

"Optimal ratio" compares with the shortest route. The routes of a maze are listed by length, averaged over the mazes.
A mouse that didn't reach the exit counts as one that didn't take the shortest route.

## Small (15×15)

500 mazes, routes of 38 · 45 · 54 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 64 | — | — | 22.0 s | — | 56 | 70.9% | 36.0% | 6.2 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 59 | — | — | 20.8 s | — | 54 | 73.5% | 32.2% | 8.3 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 51 | — | — | 18.2 s | — | 48 | 80.5% | 59.0% | 3.0 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 216 | 179 | 38 | 42.9 s | 2.8 s | 91 | 18.5% | 100.0% | 2.4 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 230 | 192 | 38 | 39.5 s | 2.4 s | 94 | 17.2% | 100.0% | 1.9 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 197 | 160 | 38 | 41.0 s | 2.4 s | 109 | 20.4% | 100.0% | 1.8 ms |
| Demo model | 500 / 500 | 0 | 0 | 69 | — | — | 23.3 s | — | 57 | 68.5% | 52.4% | 1.1 ms |
| A* | 500 / 500 | 0 | 0 | 130 | — | — | — | 2.8 s | 93 | 32.4% | 100.0% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 242 | — | — | — | 2.8 s | 123 | 16.0% | 100.0% | 0.0 ms |

## Medium (31×31)

500 mazes, routes of 121 · 143 · 171 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 246 | — | — | 80.1 s | — | 199 | 65.8% | 34.0% | 22.1 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 222 | — | — | 74.1 s | — | 186 | 69.2% | 30.8% | 27.9 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 169 | — | — | 60.3 s | — | 155 | 77.5% | 49.0% | 15.7 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 837 | 716 | 121 | 169.9 s | 8.9 s | 361 | 15.0% | 100.0% | 12.6 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 858 | 737 | 121 | 146.5 s | 7.5 s | 341 | 14.4% | 100.0% | 9.4 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 817 | 696 | 121 | 157.4 s | 7.5 s | 390 | 15.5% | 100.0% | 10.5 ms |
| Demo model | 500 / 500 | 0 | 0 | 293 | — | — | 93.3 s | — | 220 | 55.7% | 48.0% | 4.4 ms |
| A* | 500 / 500 | 0 | 0 | 577 | — | — | — | 8.9 s | 395 | 23.1% | 100.0% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 914 | — | — | — | 8.9 s | 460 | 13.7% | 100.0% | 0.1 ms |

## Big (61×61)

500 mazes, routes of 370 · 441 · 527 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 882 | — | — | 275.0 s | — | 671 | 61.3% | 32.4% | 77.5 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 772 | — | — | 248.1 s | — | 614 | 66.6% | 29.2% | 93.0 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 570 | — | — | 197.4 s | — | 503 | 74.4% | 45.0% | 65.8 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 2,938 | 2,569 | 370 | 606.1 s | 27.5 s | 1,292 | 12.9% | 100.0% | 84.0 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 3,002 | 2,632 | 370 | 506.6 s | 23.0 s | 1,158 | 12.6% | 100.0% | 80.2 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 3,013 | 2,643 | 370 | 561.0 s | 23.0 s | 1,350 | 12.8% | 100.0% | 83.3 ms |
| Demo model | 500 / 500 | 0 | 0 | 1,147 | — | — | 347.3 s | — | 799 | 48.5% | 45.2% | 17.0 ms |
| A* | 500 / 500 | 0 | 0 | 2,252 | — | — | — | 27.5 s | 1,512 | 18.1% | 100.0% | 0.4 ms |
| BFS | 500 / 500 | 0 | 0 | 3,309 | — | — | — | 27.5 s | 1,661 | 11.8% | 100.0% | 0.3 ms |

## Massive (121×121)

500 mazes, routes of 1,111 · 1,323 · 1,583 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 3,378 | — | — | 994.2 s | — | 2,373 | 54.4% | 31.6% | 306.8 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 2,426 | — | — | 772.5 s | — | 1,904 | 62.9% | 28.4% | 301.3 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 1,790 | — | — | 616.0 s | — | 1,564 | 71.4% | 39.2% | 331.7 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 9,773 | 8,661 | 1,111 | 2,032.7 s | 82.6 s | 4,332 | 11.3% | 100.0% | 791.6 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 10,129 | 9,017 | 1,111 | 1,641.0 s | 69.2 s | 3,647 | 11.3% | 100.0% | 913.8 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 10,176 | 9,065 | 1,111 | 1,832.7 s | 69.2 s | 4,310 | 10.8% | 100.0% | 979.3 ms |
| Demo model | 498 / 500 | 0 | 2 | 4,104 | — | — | 1,206.2 s | — | 2,772 | 40.5% | 42.6% | 66.6 ms |
| A* | 500 / 500 | 0 | 0 | 8,428 | — | — | — | 82.6 s | 5,614 | 14.8% | 100.0% | 1.4 ms |
| BFS | 500 / 500 | 0 | 0 | 11,832 | — | — | — | 82.6 s | 5,927 | 10.1% | 100.0% | 1.0 ms |
