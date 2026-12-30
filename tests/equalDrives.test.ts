import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadModel } from '../scripts/comparison';
import { buildSeededRoutes } from '../scripts/seededMaze';
import { MAZE_SIZE_PRESETS } from '../src/core/maze';

const mice = {
  echelon: await loadModel('public/models/mauze-ai-echelon.safetensors'),
  fluxion: await loadModel('public/models/mauze-ai-fluxion.safetensors'),
};

// Here the mouse has to choose between drives that are equally quick, and another choice would change its search.
// Recorded while `RaceMap` went by the first times to the exit alone. The newer times are there to save work: if one of
// these fails, they changed where the mouse goes.
it.each([
  ['fluxion', 'medium', 3, 150, 'b9b1aaa388a4d498'],
  ['echelon', 'big', 3, 43, '9cc7a19a7ebec70f'],
  ['echelon', 'big', 5, 48, 'a7a3b7ca0a33f601'],
  ['fluxion', 'big', 2, 84, 'c45fea8f20b6d9b7'],
] as const)('%s takes the same one of equally quick drives on %s with %i routes, maze %i', (mouse, size, routes, i, walk) => {
  const input = buildSeededRoutes(`benchmark-${size}-${i}`, MAZE_SIZE_PRESETS[size], routes);
  const moves = mice[mouse].solve(input).events.flatMap((event) =>
    // Where it goes, and from how many cells worth a look it chose that
    event.type === 'move' ? [`${event.to} ${event.choice?.openings ?? ''}`] : [],
  );
  expect(createHash('sha256').update(moves.join()).digest('hex').slice(0, 16)).toBe(walk);
});
