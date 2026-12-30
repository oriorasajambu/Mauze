/**
 * Writes mazes from the app's own code to a file that `training/hunt_env.py` reads, so that training needs no copy of
 * the route builder. Every seed gives one maze for each number of routes, up to 3 unless `--routes` says otherwise.
 *
 *   npm run mazes -- --prefix train --size small --count 4000              # training/mazes/train-small.bin
 *   npm run mazes -- --prefix train --size small --count 4000 --routes 5
 *
 * Each maze is five little-endian int32 (width, start, exit, shortest route, number of routes) and one byte of wall
 * bits per cell, row by row.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { MAZE_SIZE_PRESETS, type MazeSizeKey } from '../src/core/maze';
import { ROUTE_COUNTS } from '../src/core/routes';
import { routeCount } from './comparison';
import { buildSeededRoutes } from './seededMaze';

const FOLDER = 'training/mazes';

const { values: options } = parseArgs({
  options: {
    prefix: { type: 'string' },
    size: { type: 'string' },
    count: { type: 'string' },
    routes: { type: 'string', default: '3' },
  },
});
const { prefix, size } = options;
const count = Number(options.count);
const routeCounts = ROUTE_COUNTS.slice(0, ROUTE_COUNTS.indexOf(routeCount(options.routes)) + 1);
if (!prefix || prefix.startsWith('compare') || prefix.startsWith('benchmark')) {
  throw new Error('--prefix needs a name, and the compare- and benchmark- mazes are not for training.');
}
if (!size || !(size in MAZE_SIZE_PRESETS)) {
  throw new Error(`--size must be one of: ${Object.keys(MAZE_SIZE_PRESETS).join(', ')}.`);
}
if (!Number.isInteger(count) || count < 1) throw new Error('--count needs a whole number above zero.');

const parts: Uint8Array[] = [];
for (let i = 0; i < count; i++) {
  for (const routes of routeCounts) {
    const { maze, start, exit, shortestPathLength } = buildSeededRoutes(
      `${prefix}-${size}-${i}`,
      MAZE_SIZE_PRESETS[size as MazeSizeKey],
      routes,
    );
    const header = Buffer.alloc(20);
    [maze.width, start, exit, shortestPathLength, routes].forEach((value, at) => header.writeInt32LE(value, at * 4));
    parts.push(header, maze.walls);
  }
}
mkdirSync(FOLDER, { recursive: true });
const file = `${FOLDER}/${prefix}-${size}.bin`;
writeFileSync(file, Buffer.concat(parts));
console.log(`Wrote ${parts.length / 2} mazes to ${file}`);
