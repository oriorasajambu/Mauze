/**
 * Deterministic Pseudo-Random Number Generator (mulberry32) and seed utilities.
 * Headless and zero-dependency for reproducible maze generation and solver runs.
 */

export interface Rng {
  readonly seed: string;
  readonly numericSeed: number;
  /** Uniform float in [0, 1) */
  next(): number;
  /** Unsigned 32-bit integer in [0, 2^32 - 1] */
  nextUint32(): number;
  /** Uniform integer in [0, maxExclusive) */
  nextInt(maxExclusive: number): number;
  /** Uniform integer in [minInclusive, maxExclusive) */
  nextRange(minInclusive: number, maxExclusive: number): number;
  /** Deterministically pick a random element from a non-empty array */
  pick<T>(items: readonly T[]): T;
  /** In-place Fisher-Yates shuffle returning the mutated array */
  shuffle<T>(items: T[]): T[];
  /** Fork an isolated deterministic child RNG stream */
  fork(namespace?: string): Rng;
}

/**
 * Mulberry32 32-bit PRNG returning uniform floats in [0, 1).
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return function next(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Hash an arbitrary string or numeric seed into a well-mixed uint32 via FNV-1a + Murmur3 finalizer.
 */
export function hashSeed(seed: string | number): number {
  const text = String(seed).trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // MurmurHash3 32-bit avalanche finalizer so adjacent short seeds diverge cleanly
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Create a full-featured deterministic Rng instance from a string or numeric seed.
 */
export function createRng(seed: string | number): Rng {
  const normalizedSeed = String(seed).trim() || 'mauze';
  const numericSeed = hashSeed(normalizedSeed);
  const nextFloat = mulberry32(numericSeed);

  const rng: Rng = {
    seed: normalizedSeed,
    numericSeed,
    next(): number {
      return nextFloat();
    },
    nextUint32(): number {
      return (nextFloat() * 4294967296) >>> 0;
    },
    nextInt(maxExclusive: number): number {
      if (maxExclusive <= 1) return 0;
      return Math.floor(nextFloat() * maxExclusive);
    },
    nextRange(minInclusive: number, maxExclusive: number): number {
      if (maxExclusive <= minInclusive) return minInclusive;
      return minInclusive + Math.floor(nextFloat() * (maxExclusive - minInclusive));
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error('Cannot pick from an empty array');
      }
      return items[Math.floor(nextFloat() * items.length)];
    },
    shuffle<T>(items: T[]): T[] {
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(nextFloat() * (i + 1));
        const tmp = items[i];
        items[i] = items[j];
        items[j] = tmp;
      }
      return items;
    },
    fork(namespace = 'fork'): Rng {
      const salt = (nextFloat() * 4294967296) >>> 0;
      return createRng(`${normalizedSeed}:${namespace}:${salt}`);
    },
  };

  return rng;
}

/**
 * Generate a fresh human-friendly 8-character seed for new runs and shareable URLs.
 */
export function generateRandomSeed(): string {
  const alphabet = '23456789abcdefghjkmnpqrstuvwxyz';
  const bytes = new Uint8Array(8);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}
