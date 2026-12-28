# Axion results

Written by `npm run benchmark`. No maze here was used in training.

**Reading the numbers:** the mice do not play the same game. A* and BFS read the whole maze and jump
from one branch to another for a single counted step, and their final route is always the shortest one. An AI mouse sees a 7×7 window and walks every step, dead ends and the way back out
included. So "optimal ratio" compares each mouse's effort with the shortest route, not the route it
ends up drawing. An unsolved maze counts as a ratio of 0. Solve time depends on the machine.

## Small (15×15)

500 mazes, shortest route 100 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Cells explored | Optimal ratio | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 151 | 127 | 74.4% | 14.7 ms |
| v2 demo model | 500 / 500 | 0 | 0 | 193 | 148 | 59.2% | 3.0 ms |
| A* | 500 / 500 | 0 | 0 | 290 | 208 | 34.9% | 0.1 ms |
| BFS | 500 / 500 | 0 | 0 | 396 | 218 | 25.9% | 0.0 ms |

## Medium (31×31)

500 mazes, shortest route 347 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Cells explored | Optimal ratio | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 603 | 476 | 67.5% | 55.4 ms |
| v2 demo model | 500 / 500 | 0 | 0 | 812 | 580 | 49.0% | 12.1 ms |
| A* | 500 / 500 | 0 | 0 | 1,291 | 891 | 27.0% | 0.2 ms |
| BFS | 500 / 500 | 0 | 0 | 1,736 | 917 | 20.2% | 0.1 ms |

## Big (61×61)

500 mazes, shortest route 1,116 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Cells explored | Optimal ratio | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 500 / 500 | 0 | 0 | 2,220 | 1,669 | 59.9% | 204.4 ms |
| v2 demo model | 500 / 500 | 0 | 0 | 3,213 | 2,165 | 40.5% | 48.8 ms |
| A* | 500 / 500 | 0 | 0 | 5,127 | 3,489 | 21.8% | 0.7 ms |
| BFS | 500 / 500 | 0 | 0 | 6,831 | 3,547 | 16.5% | 0.5 ms |

## Massive (121×121)

500 mazes, shortest route 3,652 steps on average.

| Mouse | Solved | Stopped by loop guard | Stopped by step cap | Steps when solved | Cells explored | Optimal ratio | Solve time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mauze AI (Axion) | 498 / 500 | 2 | 0 | 7,848 | 5,751 | 57.8% | 693.5 ms |
| v2 demo model | 498 / 500 | 0 | 2 | 12,465 | 8,085 | 33.7% | 186.8 ms |
| A* | 500 / 500 | 0 | 0 | 20,496 | 13,819 | 17.9% | 2.8 ms |
| BFS | 500 / 500 | 0 | 0 | 27,147 | 13,930 | 13.5% | 2.1 ms |
