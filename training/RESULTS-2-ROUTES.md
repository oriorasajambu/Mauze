# Mauze AI results with 2 routes to the exit

Written by `npm run benchmark -- --routes 2`. [RESULTS.md](RESULTS.md) says how to read the numbers. The mazes have the
same seeds as there, with walls opened until 2 routes lead to the exit. Only Dexis was trained on such mazes.

"Optimal ratio" compares with the fastest route. The routes of a maze are listed by length, averaged over the mazes.
A mouse that didn't reach the exit counts as one that didn't take the fastest route.

## Small (15×15)

500 mazes, routes of 40 · 52 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Cells explored | Optimal ratio | Took the fastest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 62 | — | — | 56 | 76.9% | 48.4% | 7.0 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 56 | — | — | 53 | 80.5% | 44.2% | 9.0 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 53 | — | — | 50 | 81.6% | 60.8% | 3.7 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 224 | 184 | 40 | 93 | 19.0% | 100.0% | 2.5 ms |
| Demo model | 500 / 500 | 0 | 0 | 68 | — | — | 58 | 71.7% | 57.4% | 1.2 ms |
| A* | 500 / 500 | 0 | 0 | 133 | — | — | 95 | 33.3% | 100.0% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 237 | — | — | 121 | 17.5% | 100.0% | 0.0 ms |

## Medium (31×31)

500 mazes, routes of 131 · 168 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Cells explored | Optimal ratio | Took the fastest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 217 | — | — | 184 | 75.1% | 50.2% | 28.4 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 202 | — | — | 177 | 78.1% | 48.8% | 35.6 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 170 | — | — | 160 | 82.6% | 54.6% | 23.7 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 849 | 718 | 131 | 358 | 15.9% | 100.0% | 17.4 ms |
| Demo model | 500 / 500 | 0 | 0 | 279 | — | — | 215 | 60.7% | 53.8% | 6.1 ms |
| A* | 500 / 500 | 0 | 0 | 590 | — | — | 404 | 24.4% | 100.0% | 0.2 ms |
| BFS | 500 / 500 | 0 | 0 | 912 | — | — | 459 | 14.9% | 100.0% | 0.1 ms |

## Big (61×61)

500 mazes, routes of 401 · 515 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Cells explored | Optimal ratio | Took the fastest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 819 | — | — | 641 | 68.9% | 47.0% | 97.3 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 688 | — | — | 575 | 75.2% | 48.4% | 109.8 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 545 | — | — | 503 | 81.7% | 49.0% | 86.5 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 2,920 | 2,519 | 401 | 1,251 | 13.9% | 100.0% | 116.1 ms |
| Demo model | 500 / 500 | 0 | 0 | 1,087 | — | — | 771 | 52.5% | 53.6% | 21.1 ms |
| A* | 500 / 500 | 0 | 0 | 2,280 | — | — | 1,531 | 19.2% | 100.0% | 0.5 ms |
| BFS | 500 / 500 | 0 | 0 | 3,309 | — | — | 1,660 | 12.8% | 100.0% | 0.3 ms |

## Massive (121×121)

500 mazes, routes of 1,211 · 1,543 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Cells explored | Optimal ratio | Took the fastest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 2,992 | — | — | 2,191 | 62.9% | 47.6% | 278.1 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 2,178 | — | — | 1,792 | 71.6% | 45.8% | 266.5 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 1,672 | — | — | 1,538 | 79.8% | 46.0% | 318.4 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 9,703 | 8,491 | 1,211 | 4,195 | 12.3% | 100.0% | 892.9 ms |
| Demo model | 499 / 500 | 0 | 1 | 3,898 | — | — | 2,656 | 44.5% | 51.8% | 62.9 ms |
| A* | 500 / 500 | 0 | 0 | 8,619 | — | — | 5,741 | 15.7% | 100.0% | 1.4 ms |
| BFS | 500 / 500 | 0 | 0 | 12,005 | — | — | 6,014 | 10.9% | 100.0% | 1.0 ms |
