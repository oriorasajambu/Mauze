// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { solverRegistry } from '../src/core/solvers/registry';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;
const dialog = () => $<HTMLDialogElement>('#mz-ai-info');
const aiSolvers = solverRegistry.list().filter(({ category }) => category === 'ai');

beforeEach(async () => {
  // happy-dom has no canvas drawing; every call and property on this stand-in is accepted.
  const context: object = new Proxy(() => context, { get: () => context, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.stubGlobal('requestAnimationFrame', () => 0);
  window.location.hash = '#seed=info&size=small&solverA=astar&solverB=bfs';
  document.body.innerHTML = '<div id="app"></div>';
  vi.resetModules();
  await import('../src/main');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('The AI pop-up', () => {
  it('opens from the question mark in Solver Arena and closes on its button and on the backdrop', () => {
    const button = $('#mz-card-solver-arena #mz-ai-info-btn');
    expect(dialog().open).toBe(false);

    button.click();
    expect(dialog().open).toBe(true);
    $('#mz-ai-info p').click(); // reading it closes nothing
    expect(dialog().open).toBe(true);
    $('#mz-ai-info-close').click();
    expect(dialog().open).toBe(false);

    button.click();
    dialog().click();
    expect(dialog().open).toBe(false);
  });

  it('explains every AI in the solver list, and no classic solver', () => {
    const entries = [...document.querySelectorAll('#mz-ai-info section')].map((section) => [
      section.querySelector('h3')?.textContent,
      section.querySelector('p')?.textContent,
    ]);
    expect(entries).toEqual(aiSolvers.map(({ shortName, description }) => [shortName, description]));
    expect(entries.map(([name]) => name)).toEqual(['Axion', 'Baryon', 'Cypher', 'Dexis', 'Echelon', 'Fluxion', 'Genos']);
  });

  // A narrow phone fits about 50 characters on a line.
  it.each(aiSolvers)('has 3 to 4 lines on how $shortName works', ({ description }) => {
    expect(description.length).toBeGreaterThanOrEqual(150);
    expect(description.length).toBeLessThanOrEqual(205);
  });

  it('keeps the playback keys away from the maze while it is open', () => {
    const pressStep = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '.', cancelable: true }));
    const status = () => $('#mz-m-status-a').textContent;
    const before = status();

    $('#mz-ai-info-btn').click();
    pressStep();
    expect(status()).toBe(before);

    $('#mz-ai-info-close').click();
    pressStep();
    expect(status()).not.toBe(before);
  });
});
