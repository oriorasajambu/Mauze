# Mauze (v2 — Bring Your Own `.safetensors` AI)

**Mauze** is a browser-based deterministic maze generator, pathfinding comparison sandbox, and client-side `.safetensors` AI benchmarking arena built with **TypeScript**, **Vite**, **Tailwind CSS**, and **HTML5 Canvas 2D**, configured for static deployment to GitHub Pages (relative `base: './'`, so it loads under any path).

## Features (v1 + v2)

- **Seeded Determinism (`mulberry32`)**: Every maze layout, Start cell, Exit cell, and solver run is reproducible from a compact shareable seed.
- **Flat Bitmask Wall Grid**: Memory-compact `Uint8Array` grid (`N=1, E=2, S=4, W=8`) supporting **Small** (`15×15`), **Medium** (`31×31`), **Big** (`61×61`), and **Massive** (`121×121`) presets.
- **BFS Farthest-Dead-End Exit Picker**: Guarantees the Exit is placed at a dead-end within the top 10% farthest reachable cells from Start.
- **Bring Your Own AI (`.safetensors` Upload — v2)**:
  - Drag-and-drop or browse for any `.safetensors` file (100% client-side, zero backend upload).
  - Pure TypeScript binary `.safetensors` parser supporting `F32`, `F16`, `BF16`, and `I8` weights.
  - Strict validation against the **`mauze-ai-v1`** Observation/Action Contract (`MLP` or `Conv2d + MLP`, including Actor-Critic checkpoints with optional `value_head`).
  - Built-in safety guardrails: **Step Limit Cap** and **Directed-Edge Stagnation Loop Detection**.
  - Head-to-head benchmarking against **A\*** (`h × 1.001`) or **BFS** on the exact same maze seed with live `[N, E, S, W]` logit inspection.
- **Export & Replay Debug Runs**:
  - Shareable URL hash sync (`#seed=...&size=...&gen=...&solverA=...&solverB=...`).
  - `.json` debug run export/import bundling maze walls (base64), solver configs, AI `modelMeta` (`filename`, `tensorShapes`, `parameterCount`, `terminationReason` — without raw weights), per-step `logits`, and final metrics.

## `mauze-ai-v1` Observation & Action Contract

- **Observation Tensor (`float32[257]`)**:
  - `[0..4)`: Local wall mask `[N, E, S, W]` at current cell (`1.0` = wall, `0.0` = open)
  - `[4..6)`: Normalized relative exit vector `[Δx / max(1, W-1), Δy / max(1, H-1)]`
  - `[6..8)`: Unit exit compass bearing `[Δx / dist, Δy / dist]`
  - `[8..12)`: Reverse doorway mask `[cameFromN, cameFromE, cameFromS, cameFromW]`
  - `[12..257)`: `7×7` ego-centric spatial patch `[5, 7, 7]` (Planes `0..3` = `N, E, S, W` walls; Plane `4` = `min(1.0, visits × 0.25)`)
- **Action Tensor (`float32[4]`)**:
  - 4 raw logits mapped to `[N, E, S, W]` with automatic `-Infinity` invalid-wall masking.

## Development

```bash
npm install
npm run dev      # Start local Vite dev server
npm test         # Run headless Vitest suite (v1 core + v2 .safetensors AI)
npm run build    # Type-check and build production static bundle into ./dist
```
