# Mauze AI results with 3 routes to the exit

Written by `npm run benchmark -- --routes 3`. [RESULTS.md](RESULTS.md) says how to read the numbers. The mazes have the
same seeds as there, with walls opened until 3 routes lead to the exit. None of the mice was trained on such mazes.

"Optimal ratio" compares with the fastest route. The routes of a maze are listed by length, averaged over the mazes.
A mouse that didn't reach the exit counts as one that didn't take the fastest route.

## Small (15×15)

500 mazes, routes of 38 · 45 · 54 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Cells explored | Optimal ratio | Took the fastest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 64 | 56 | 70.9% | 36.0% | 6.5 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 59 | 54 | 73.5% | 32.2% | 8.4 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 51 | 48 | 80.5% | 59.0% | 3.0 ms |
| Demo model | 500 / 500 | 0 | 0 | 69 | 57 | 68.5% | 52.4% | 1.1 ms |
| A* | 500 / 500 | 0 | 0 | 130 | 93 | 32.4% | 100.0% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 242 | 123 | 16.0% | 100.0% | 0.0 ms |

## Medium (31×31)

500 mazes, routes of 121 · 143 · 171 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Cells explored | Optimal ratio | Took the fastest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 246 | 199 | 65.8% | 34.0% | 21.3 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 222 | 186 | 69.2% | 30.8% | 26.1 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 169 | 155 | 77.5% | 49.0% | 14.8 ms |
| Demo model | 500 / 500 | 0 | 0 | 293 | 220 | 55.7% | 48.0% | 4.1 ms |
| A* | 500 / 500 | 0 | 0 | 577 | 395 | 23.1% | 100.0% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 914 | 460 | 13.7% | 100.0% | 0.1 ms |

## Big (61×61)

500 mazes, routes of 370 · 441 · 527 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Cells explored | Optimal ratio | Took the fastest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 882 | 671 | 61.3% | 32.4% | 76.9 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 772 | 614 | 66.6% | 29.2% | 90.0 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 570 | 503 | 74.4% | 45.0% | 62.8 ms |
| Demo model | 500 / 500 | 0 | 0 | 1,147 | 799 | 48.5% | 45.2% | 16.8 ms |
| A* | 500 / 500 | 0 | 0 | 2,252 | 1,512 | 18.1% | 100.0% | 0.3 ms |
| BFS | 500 / 500 | 0 | 0 | 3,309 | 1,661 | 11.8% | 100.0% | 0.2 ms |

## Massive (121×121)

500 mazes, routes of 1,111 · 1,323 · 1,583 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Cells explored | Optimal ratio | Took the fastest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 3,378 | 2,373 | 54.4% | 31.6% | 298.8 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 2,426 | 1,904 | 62.9% | 28.4% | 277.3 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 1,790 | 1,564 | 71.4% | 39.2% | 296.2 ms |
| Demo model | 498 / 500 | 0 | 2 | 4,104 | 2,772 | 40.5% | 42.6% | 61.9 ms |
| A* | 500 / 500 | 0 | 0 | 8,428 | 5,614 | 14.8% | 100.0% | 1.2 ms |
| BFS | 500 / 500 | 0 | 0 | 11,832 | 5,927 | 10.1% | 100.0% | 0.9 ms |
