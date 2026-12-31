# Mauze AI results with 2 routes to the exit

Written by `npm run benchmark -- --routes 2`. [RESULTS.md](RESULTS.md) says how to read the numbers. The mazes have the
same seeds as there, with walls opened until 2 routes lead to the exit. Only Dexis, Echelon and Genos were trained on such mazes.

"Optimal ratio" compares with the shortest route. The routes of a maze are listed by length, averaged over the mazes.
A mouse that didn't reach the exit counts as one that didn't take the shortest route.

## Small (15×15)

500 mazes, routes of 40 · 52 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 62 | — | — | 21.6 s | — | 56 | 76.9% | 48.4% | 5.2 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 56 | — | — | 20.2 s | — | 53 | 80.5% | 44.2% | 6.8 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 53 | — | — | 19.2 s | — | 50 | 81.6% | 60.8% | 2.7 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 224 | 184 | 40 | 43.6 s | 3.0 s | 93 | 19.0% | 100.0% | 1.8 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 234 | 194 | 40 | 39.8 s | 2.5 s | 95 | 17.9% | 100.0% | 1.2 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 195 | 155 | 40 | 40.9 s | 2.5 s | 110 | 21.8% | 100.0% | 1.3 ms |
| Mauze AI (Genos) | 500 / 500 | 0 | 0 | 230 | 189 | 40 | 38.9 s | 2.5 s | 93 | 18.3% | 100.0% | 1.2 ms |
| Demo model | 500 / 500 | 0 | 0 | 68 | — | — | 23.2 s | — | 58 | 71.7% | 57.4% | 0.9 ms |
| A* | 500 / 500 | 0 | 0 | 133 | — | — | — | 3.0 s | 95 | 33.3% | 100.0% | 0.0 ms |
| BFS | 500 / 500 | 0 | 0 | 237 | — | — | — | 3.0 s | 121 | 17.5% | 100.0% | 0.0 ms |

## Medium (31×31)

500 mazes, routes of 131 · 168 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 217 | — | — | 73.2 s | — | 184 | 75.1% | 50.2% | 16.7 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 202 | — | — | 69.7 s | — | 177 | 78.1% | 48.8% | 21.9 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 170 | — | — | 61.9 s | — | 160 | 82.6% | 54.6% | 14.2 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 849 | 718 | 131 | 168.7 s | 9.7 s | 358 | 15.9% | 100.0% | 9.7 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 860 | 729 | 131 | 145.3 s | 8.2 s | 339 | 15.5% | 100.0% | 5.8 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 804 | 673 | 131 | 156.4 s | 8.2 s | 392 | 17.1% | 100.0% | 6.9 ms |
| Mauze AI (Genos) | 500 / 500 | 0 | 0 | 856 | 724 | 131 | 143.4 s | 8.2 s | 333 | 15.7% | 100.0% | 6.1 ms |
| Demo model | 500 / 500 | 0 | 0 | 279 | — | — | 90.3 s | — | 215 | 60.7% | 53.8% | 3.6 ms |
| A* | 500 / 500 | 0 | 0 | 590 | — | — | — | 9.7 s | 404 | 24.4% | 100.0% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 912 | — | — | — | 9.7 s | 459 | 14.9% | 100.0% | 0.1 ms |

## Big (61×61)

500 mazes, routes of 401 · 515 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 819 | — | — | 260.5 s | — | 641 | 68.9% | 47.0% | 62.8 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 688 | — | — | 229.5 s | — | 575 | 75.2% | 48.4% | 72.1 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 545 | — | — | 195.7 s | — | 503 | 81.7% | 49.0% | 58.0 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 2,920 | 2,519 | 401 | 588.9 s | 29.8 s | 1,251 | 13.9% | 100.0% | 63.1 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 2,959 | 2,557 | 401 | 493.1 s | 25.0 s | 1,127 | 13.8% | 100.0% | 44.3 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 2,969 | 2,568 | 401 | 551.7 s | 25.0 s | 1,334 | 14.2% | 100.0% | 51.7 ms |
| Mauze AI (Genos) | 500 / 500 | 0 | 0 | 2,959 | 2,557 | 401 | 493.1 s | 25.0 s | 1,127 | 13.8% | 100.0% | 46.4 ms |
| Demo model | 500 / 500 | 0 | 0 | 1,087 | — | — | 333.6 s | — | 771 | 52.5% | 53.6% | 14.2 ms |
| A* | 500 / 500 | 0 | 0 | 2,280 | — | — | — | 29.8 s | 1,531 | 19.2% | 100.0% | 0.3 ms |
| BFS | 500 / 500 | 0 | 0 | 3,309 | — | — | — | 29.8 s | 1,660 | 12.8% | 100.0% | 0.2 ms |

## Massive (121×121)

500 mazes, routes of 1,211 · 1,543 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Search steps | Fast run steps | Search time | Run time | Cells explored | Optimal ratio | Took the shortest route | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 2,992 | — | — | 907.5 s | — | 2,191 | 62.9% | 47.6% | 223.2 ms |
| Mauze AI (Baryon) | 500 / 500 | 0 | 0 | 2,178 | — | — | 718.6 s | — | 1,792 | 71.6% | 45.8% | 219.6 ms |
| Mauze AI (Cypher) | 500 / 500 | 0 | 0 | 1,672 | — | — | 599.0 s | — | 1,538 | 79.8% | 46.0% | 262.8 ms |
| Mauze AI (Dexis) | 500 / 500 | 0 | 0 | 9,703 | 8,491 | 1,211 | 1,975.0 s | 90.1 s | 4,195 | 12.3% | 100.0% | 525.7 ms |
| Mauze AI (Echelon) | 500 / 500 | 0 | 0 | 9,627 | 8,415 | 1,211 | 1,584.0 s | 75.4 s | 3,581 | 12.6% | 100.0% | 392.3 ms |
| Mauze AI (Fluxion) | 500 / 500 | 0 | 0 | 9,994 | 8,783 | 1,211 | 1,803.2 s | 75.4 s | 4,271 | 12.1% | 100.0% | 439.0 ms |
| Mauze AI (Genos) | 500 / 500 | 0 | 0 | 9,627 | 8,415 | 1,211 | 1,584.0 s | 75.4 s | 3,581 | 12.6% | 100.0% | 404.9 ms |
| Demo model | 499 / 500 | 0 | 1 | 3,898 | — | — | 1,158.5 s | — | 2,656 | 44.5% | 51.8% | 51.0 ms |
| A* | 500 / 500 | 0 | 0 | 8,619 | — | — | — | 90.1 s | 5,741 | 15.7% | 100.0% | 1.2 ms |
| BFS | 500 / 500 | 0 | 0 | 12,005 | — | — | — | 90.1 s | 6,014 | 10.9% | 100.0% | 0.9 ms |
