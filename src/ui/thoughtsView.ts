import type { Thought } from '../core/events';
import type { MouseTrackState } from '../engine/runner';
import { wordThoughts } from './thoughts';

type Slot = MouseTrackState['slot'];

/** In the colors of the two mice. Tailwind finds class names only where they are written out. */
const STRIP_COLORS: Record<Slot, string> = {
  A: 'border-sky-500/50 text-sky-200',
  B: 'border-orange-500/50 text-orange-200',
};
const TITLE_COLORS: Record<Slot, string> = { A: 'text-sky-300', B: 'text-orange-300' };

/** The line over the maze with the newest thought of a mouse */
export function thoughtStripHtml(slot: Slot): string {
  return `<div id="mz-thought-${slot.toLowerCase()}" aria-live="polite" class="hidden max-w-full px-3.5 py-1.5 rounded-lg shadow-lg border bg-slate-900/85 backdrop-blur ${STRIP_COLORS[slot]}"></div>`;
}

/** The list in the panel with all the thoughts of a mouse in this run */
export function thoughtListHtml(slot: Slot): string {
  return `
    <div id="mz-thoughts-${slot.toLowerCase()}" class="hidden rounded-lg bg-slate-900/75 border border-slate-800 px-2.5 py-2 space-y-1">
      <h3 class="text-[10px] font-semibold uppercase tracking-wider ${TITLE_COLORS[slot]}">Mouse ${slot}'s thoughts</h3>
      <ol class="space-y-1 text-[11px] text-slate-200"></ol>
    </div>`;
}

/** Shows what one mouse thinks. It stays empty and hidden for every mouse that doesn't. */
export class ThoughtsView {
  private readonly strip: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly list: HTMLElement;
  private shown: readonly (readonly Thought[])[] = [];
  private shownCount = 0;

  constructor(root: HTMLElement, slot: Slot) {
    this.strip = root.querySelector(`#mz-thought-${slot.toLowerCase()}`) as HTMLElement;
    this.panel = root.querySelector(`#mz-thoughts-${slot.toLowerCase()}`) as HTMLElement;
    this.list = this.panel.querySelector('ol') as HTMLElement;
  }

  /** Called on every frame, but it touches the lines only when there are others. `isOnMaze` is whether the mouse is drawn. */
  update(thoughts: readonly (readonly Thought[])[], isOnMaze: boolean): void {
    this.strip.classList.toggle('hidden', thoughts.length === 0 || !isOnMaze);
    if (thoughts === this.shown && thoughts.length === this.shownCount) return;
    this.shown = thoughts;
    this.shownCount = thoughts.length;

    const lines = wordThoughts(thoughts);
    const newest = lines.at(-1) ?? '';
    if (this.strip.textContent !== newest) this.strip.textContent = newest; // Screen readers read out every change.
    this.panel.classList.toggle('hidden', lines.length === 0);
    this.list.replaceChildren(
      ...lines.map((line) => {
        const item = document.createElement('li');
        item.textContent = line;
        return item;
      }),
    );
  }
}
