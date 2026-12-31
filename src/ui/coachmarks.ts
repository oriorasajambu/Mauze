export const COACHMARKS_STORAGE_KEY = 'mauze:coachmarks';
/** Raise it together with the `addedIn` of a new step. People who finished an older tour then see only that step, once. */
export const COACHMARKS_VERSION = 4;

export type CoachmarksStatus = 'completed' | 'skipped';

export type CoachmarkPlacement = 'right' | 'left' | 'bottom' | 'top' | 'inset';

export interface CoachmarkStep {
  id: string;
  targetSelector: string;
  fallbackSelector?: string;
  preferredPlacement: CoachmarkPlacement;
  mobilePlacement?: CoachmarkPlacement;
  title: string;
  body: string;
  note?: string;
  /** The tour version that brought this step, if not the first */
  addedIn?: number;
}

interface StoredCoachmarksState {
  version: number;
  status: CoachmarksStatus;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface CoachmarksOptions {
  root: HTMLElement;
  restoreFocusTarget?: HTMLElement | null;
  steps?: CoachmarkStep[];
  isBlocked?: () => boolean;
}

export interface CoachmarksCloseOptions {
  restoreFocus?: boolean;
  persist?: boolean;
}

export interface CoachmarksStartOptions {
  autoStarted?: boolean;
}

export const DEFAULT_COACHMARK_STEPS: CoachmarkStep[] = [
  {
    id: 'generator',
    targetSelector: '#mz-card-generator',
    preferredPlacement: 'right',
    mobilePlacement: 'bottom',
    title: 'Maze Generator',
    body: 'Pick a size preset (Small to Massive), algorithm, or deterministic seed, and choose 1 to 5 routes to the exit. Toggle Animate Carve to watch walls open up—the same seed always reproduces the same maze.',
  },
  {
    id: 'byo-ai',
    targetSelector: '#mz-card-byo-ai',
    preferredPlacement: 'right',
    mobilePlacement: 'bottom',
    title: 'Bring Your Own AI',
    body: 'Drop or browse a local .safetensors policy model (F32, F16, BF16, or I8). Everything parses and runs 100% locally in your browser with zero server uploads.',
  },
  {
    id: 'solver-arena',
    targetSelector: '#mz-card-solver-arena',
    preferredPlacement: 'right',
    mobilePlacement: 'bottom',
    title: 'Solver Arena',
    body: 'Pair Mouse A (sky) and Mouse B (orange) to race classical solvers (A*, BFS) against built-in or custom Mauze AI models—or pick None for a solo run.',
  },
  {
    id: 'thoughts',
    targetSelector: '#mz-card-solver-arena',
    preferredPlacement: 'right',
    mobilePlacement: 'bottom',
    title: 'A Mouse That Thinks Out Loud',
    body: 'Pick Fluxion and release it. It questions its own route: it counts its first path, tries the exit’s other way in backward, then looks for shortcuts. Its newest thought shows over the maze, and all of them stay in a list under the stats.',
    note: 'Choose 2 to 5 routes to the exit. With one route there is no other way in to try.',
    addedIn: 3,
  },
  {
    id: 'mouse-pov',
    targetSelector: '#mz-pov-toggle',
    preferredPlacement: 'right',
    mobilePlacement: 'bottom',
    title: 'Mouse POV',
    body: 'Tick Mouse POV to see the maze the way one mouse knows it. Cells it hasn’t seen go dark. With two mice, pick Mouse A or Mouse B to watch. The mice run exactly the same either way.',
    note: 'The colored frame or lines are what an AI mouse sees right now. A* and BFS only know the cells they have explored.',
    addedIn: 2,
  },
  {
    id: 'follow-mouse',
    targetSelector: '#mz-follow-toggle',
    preferredPlacement: 'right',
    mobilePlacement: 'bottom',
    title: 'Follow Mouse',
    body: 'Tick Follow Mouse to zoom in on one mouse and glide along with it at 1x speed. With two mice, pick Mouse A or Mouse B. Drag the maze or press Fit View to let go.',
    note: 'A faster speed lets go too, until you are back at 1x. A* and BFS jump between branches, so the view stays wider for them.',
    addedIn: 4,
  },
  {
    id: 'release-mice',
    targetSelector: '#mz-release-btn',
    preferredPlacement: 'right',
    mobilePlacement: 'bottom',
    title: 'Release Mice',
    body: 'Solves the maze first, records every step, and immediately starts playback. When a built-in AI model downloads on first use, playback buttons wait automatically.',
  },
  {
    id: 'playback',
    targetSelector: '#mz-card-playback',
    preferredPlacement: 'right',
    mobilePlacement: 'top',
    title: 'Playback & Speed',
    body: 'Play/Pause (Space), step one event forward (→ or .) or back (← or ,), restart (R), scrub speed from 1x to Instant, or jump directly to the outcome with Skip to End.',
  },
  {
    id: 'telemetry',
    targetSelector: '#mz-card-telemetry',
    preferredPlacement: 'right',
    mobilePlacement: 'top',
    title: 'Live Telemetry',
    body: 'Compare status, steps taken, cells explored, backtracks, optimal ratio, and solve time against the shortest path. With several routes to the exit, see which one each mouse took. Dexis, Echelon, Fluxion and Genos explore first and then run, so their search and their fast run get rows of their own. Search Time and Run Time are what the walk would take a robot in a real maze.',
    note: 'When an AI mouse takes a step, a live panel with its scores appears inside this card.',
  },
  {
    id: 'canvas',
    targetSelector: '#mz-viewport',
    preferredPlacement: 'inset',
    mobilePlacement: 'inset',
    title: 'Maze Canvas',
    body: 'Green dot is Start, amber square is Exit (a far dead end, or a spot with two ways in when there are several routes), and sky/orange dots are Mice A & B. The green line is the shortest route; with more routes, red is the longest and yellow to orange are the ones between. Scroll to zoom, drag to pan, press F (or Fit View) to reset, and hover any cell for coordinates.',
  },
  {
    id: 'ai-contract',
    targetSelector: '#mz-open-spec-top',
    preferredPlacement: 'bottom',
    mobilePlacement: 'bottom',
    title: 'AI Contract',
    body: 'Inspect the frozen mauze-ai-v1 (257 inputs) and mauze-ai-v2 (617 inputs) tensor specs, what v3 to v6 do differently, PyTorch export snippets, and a built-in demo .safetensors model you can load or download.',
  },
  {
    id: 'data-actions',
    targetSelector: '#mz-data-actions',
    preferredPlacement: 'bottom',
    mobilePlacement: 'bottom',
    title: 'Share, Export & Import',
    body: 'Share Link encodes your seed, size, generator, routes, and solvers in the URL hash. Export JSON saves a full replay bundle (no model weights); Import JSON replays it immediately—even via drag-and-drop.',
  },
];

const SPOTLIGHT_PADDING = 6;
const SPOTLIGHT_RADIUS = 12;
const POPOVER_GAP = 12;
const VIEWPORT_MARGIN = 12;
const SETTLE_DURATION_MS = 380;
const SVG_NS = 'http://www.w3.org/2000/svg';

/** What was last stored, in case the browser blocks or loses its storage */
let sessionState: StoredCoachmarksState | null = null;

/** Reset in-memory fallback flag (intended for tests). */
export function resetCoachmarksSessionFlag(): void {
  sessionState = null;
}

/** True only when the user landed without any URL hash state (bare visit). */
export function isBareUrlHash(hash: string): boolean {
  const trimmed = hash.trim();
  return trimmed === '' || trimmed === '#';
}

function isValidStoredState(value: unknown): value is StoredCoachmarksState {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    Number.isInteger(candidate.version) &&
    (candidate.version as number) >= 1 &&
    (candidate.status === 'completed' || candidate.status === 'skipped')
  );
}

/** Which tour this person last closed and how, or null if they never saw one. */
function readStoredState(): StoredCoachmarksState | null {
  if (sessionState) return sessionState;
  if (typeof window === 'undefined') return null;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(COACHMARKS_STORAGE_KEY) ?? 'null');
    return isValidStoredState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function hasSeenCoachmarks(): boolean {
  return readStoredState() !== null;
}

export function markCoachmarksSeen(status: CoachmarksStatus): void {
  sessionState = { version: COACHMARKS_VERSION, status };
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(COACHMARKS_STORAGE_KEY, JSON.stringify(sessionState));
  } catch {
    // Storage may be disabled or full; in-memory sessionState still guards this session.
  }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function toRect(r: DOMRect): Rect {
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

function intersectRects(a: Rect, b: Rect): Rect {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function isScrollableOverflow(value: string): boolean {
  return value === 'auto' || value === 'scroll' || value === 'overlay';
}

/**
 * Distinguishes CSS-hidden elements (display: none / visibility: hidden) from
 * zero-size rects in headless DOM environments like happy-dom.
 */
function isElementVisible(el: HTMLElement): boolean {
  let node: HTMLElement | null = el;
  while (node) {
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    if (node === document.body) break;
    node = node.parentElement;
  }
  return true;
}

function getViewportSize(): { vw: number; vh: number } {
  return {
    vw: Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1024),
    vh: Math.max(1, window.innerHeight || document.documentElement.clientHeight || 768),
  };
}

function getClampedSpotlightRect(el: HTMLElement): Rect | null {
  const raw = toRect(el.getBoundingClientRect());
  if (raw.width <= 0 || raw.height <= 0) {
    return null;
  }

  const { vw, vh } = getViewportSize();
  let rect: Rect = {
    left: raw.left - SPOTLIGHT_PADDING,
    top: raw.top - SPOTLIGHT_PADDING,
    right: raw.right + SPOTLIGHT_PADDING,
    bottom: raw.bottom + SPOTLIGHT_PADDING,
    width: raw.width + SPOTLIGHT_PADDING * 2,
    height: raw.height + SPOTLIGHT_PADDING * 2,
  };

  // Clamp to scrollable ancestors' inner client boxes (inset 1px for the 2px ring stroke)
  // so tall cards inside <aside> never bleed across pane borders or scrollbars.
  let ancestor = el.parentElement;
  while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
    const style = window.getComputedStyle(ancestor);
    if (isScrollableOverflow(style.overflowY) || isScrollableOverflow(style.overflowX)) {
      const aRect = toRect(ancestor.getBoundingClientRect());
      if (aRect.width > 0 && aRect.height > 0) {
        const borderLeft = parseFloat(style.borderLeftWidth) || 0;
        const borderTop = parseFloat(style.borderTopWidth) || 0;
        const innerWidth = ancestor.clientWidth > 0 ? ancestor.clientWidth : aRect.width;
        const innerHeight = ancestor.clientHeight > 0 ? ancestor.clientHeight : aRect.height;
        const strokeInset = 1;
        const clipRect: Rect = {
          left: aRect.left + borderLeft + strokeInset,
          top: aRect.top + borderTop + strokeInset,
          right: aRect.left + borderLeft + innerWidth - strokeInset,
          bottom: aRect.top + borderTop + innerHeight - strokeInset,
          width: Math.max(0, innerWidth - strokeInset * 2),
          height: Math.max(0, innerHeight - strokeInset * 2),
        };
        rect = intersectRects(rect, clipRect);
      }
    }
    ancestor = ancestor.parentElement;
  }

  const viewportRect: Rect = { left: 0, top: 0, right: vw, bottom: vh, width: vw, height: vh };
  rect = intersectRects(rect, viewportRect);
  return rect.width > 0 && rect.height > 0 ? rect : null;
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Zero-dependency guided coachmarks overlay with SVG cutout spotlighting,
 * scroll-ancestor clamping, responsive placement, focus trapping, and
 * capture-phase keyboard/pointer isolation.
 */
export class Coachmarks {
  private readonly root: HTMLElement;
  private readonly restoreFocusTarget: HTMLElement | null;
  private readonly steps: CoachmarkStep[];
  private readonly isBlocked: () => boolean;

  private readonly overlay: HTMLDivElement;
  private readonly svgMaskRect: SVGRectElement;
  private readonly spotlightRing: SVGRectElement;
  private readonly popover: HTMLDivElement;
  private readonly stepBadge: HTMLSpanElement;
  private readonly progressDots: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly bodyEl: HTMLParagraphElement;
  private readonly noteEl: HTMLParagraphElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly skipBtn: HTMLButtonElement;
  private readonly backBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;

  /** The steps of the open tour: all of them, or only the ones added since the last tour */
  private offeredSteps: readonly CoachmarkStep[] = [];
  private activeIndices: number[] = [];
  private currentPos = 0;
  private open = false;
  private suspended = false;
  private autoStarted = false;
  private lastOpenedByUser = false;
  private activeTarget: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private settleRafId: number | null = null;
  private measureRafId: number | null = null;
  private lastRectSignature = '';

  constructor(options: CoachmarksOptions) {
    this.root = options.root;
    this.restoreFocusTarget = options.restoreFocusTarget ?? null;
    this.steps = options.steps ?? DEFAULT_COACHMARK_STEPS;
    this.isBlocked = options.isBlocked ?? (() => false);

    // Overlay root mounted inside app root so test teardowns clear it automatically.
    const overlay = document.createElement('div');
    overlay.id = 'mz-coachmarks';
    overlay.className = 'hidden fixed inset-0 z-[60] select-none';

    const svg = createSvgElement('svg', {
      class: 'absolute inset-0 w-full h-full pointer-events-none',
      width: '100%',
      height: '100%',
      'aria-hidden': 'true',
    });

    const defs = createSvgElement('defs', {});
    const maskId = `mz-cm-mask-${Math.random().toString(36).slice(2, 8)}`;
    const mask = createSvgElement('mask', { id: maskId });
    mask.appendChild(
      createSvgElement('rect', { x: 0, y: 0, width: '100%', height: '100%', fill: 'white' }),
    );
    const cutout = createSvgElement('rect', {
      class: 'mz-cm-cutout',
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rx: SPOTLIGHT_RADIUS,
      ry: SPOTLIGHT_RADIUS,
      fill: 'black',
    });
    mask.appendChild(cutout);
    defs.appendChild(mask);
    svg.appendChild(defs);

    svg.appendChild(
      createSvgElement('rect', {
        x: 0,
        y: 0,
        width: '100%',
        height: '100%',
        fill: 'rgba(2, 6, 23, 0.76)',
        mask: `url(#${maskId})`,
      }),
    );

    const ring = createSvgElement('rect', {
      class: 'mz-cm-ring pointer-events-none',
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rx: SPOTLIGHT_RADIUS,
      ry: SPOTLIGHT_RADIUS,
      fill: 'none',
      stroke: 'rgba(56, 189, 248, 0.85)',
      'stroke-width': 2,
    });
    svg.appendChild(ring);
    overlay.appendChild(svg);

    // Transparent shield above the SVG guarantees consistent click/wheel blocking inside the cutout.
    const shield = document.createElement('div');
    shield.className = 'absolute inset-0 pointer-events-auto cursor-default';
    shield.setAttribute('aria-hidden', 'true');
    const blockPointer = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    shield.addEventListener('click', blockPointer);
    shield.addEventListener('pointerdown', blockPointer);
    shield.addEventListener('mousedown', blockPointer);
    shield.addEventListener('wheel', blockPointer, { passive: false });
    overlay.appendChild(shield);

    // Popover dialog card
    const popover = document.createElement('div');
    popover.className =
      'mz-cm-popover fixed w-[min(340px,calc(100vw-24px))] rounded-2xl bg-slate-900 border border-slate-700/90 shadow-2xl p-4 text-slate-100 pointer-events-auto flex flex-col gap-3 outline-none';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-modal', 'true');
    popover.setAttribute('aria-labelledby', 'mz-cm-title');
    popover.setAttribute('aria-describedby', 'mz-cm-body');
    popover.tabIndex = -1;

    popover.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span id="mz-cm-step-badge" class="text-[11px] font-mono font-semibold text-sky-300 bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 rounded-full shrink-0"></span>
          <div id="mz-cm-dots" class="flex items-center gap-1" aria-hidden="true"></div>
        </div>
        <button id="mz-cm-close" type="button" aria-label="Close tour" title="Close (Esc)"
          class="w-6 h-6 rounded-md inline-flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer shrink-0">
          ×
        </button>
      </div>
      <div class="space-y-1.5">
        <h3 id="mz-cm-title" class="text-sm font-bold text-slate-100 leading-snug"></h3>
        <p id="mz-cm-body" class="text-xs text-slate-300 leading-relaxed"></p>
        <p id="mz-cm-note" class="hidden text-[11px] text-violet-200/90 bg-violet-500/10 border border-violet-500/25 rounded-lg px-2.5 py-1.5 leading-relaxed"></p>
      </div>
      <div class="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/90">
        <button id="mz-cm-skip" type="button" class="text-xs text-slate-400 hover:text-slate-200 transition cursor-pointer">
          Skip tour
        </button>
        <div class="flex items-center gap-1.5">
          <button id="mz-cm-back" type="button" class="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer">
            Back
          </button>
          <button id="mz-cm-next" type="button" class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 transition cursor-pointer">
            Next
          </button>
        </div>
      </div>
    `;
    overlay.appendChild(popover);
    this.root.appendChild(overlay);

    this.overlay = overlay;
    this.svgMaskRect = cutout;
    this.spotlightRing = ring;
    this.popover = popover;
    this.stepBadge = popover.querySelector('#mz-cm-step-badge') as HTMLSpanElement;
    this.progressDots = popover.querySelector('#mz-cm-dots') as HTMLDivElement;
    this.titleEl = popover.querySelector('#mz-cm-title') as HTMLHeadingElement;
    this.bodyEl = popover.querySelector('#mz-cm-body') as HTMLParagraphElement;
    this.noteEl = popover.querySelector('#mz-cm-note') as HTMLParagraphElement;
    this.closeBtn = popover.querySelector('#mz-cm-close') as HTMLButtonElement;
    this.skipBtn = popover.querySelector('#mz-cm-skip') as HTMLButtonElement;
    this.backBtn = popover.querySelector('#mz-cm-back') as HTMLButtonElement;
    this.nextBtn = popover.querySelector('#mz-cm-next') as HTMLButtonElement;

    this.closeBtn.addEventListener('click', () => this.close('skipped', { restoreFocus: true }));
    this.skipBtn.addEventListener('click', () => this.close('skipped', { restoreFocus: true }));
    this.backBtn.addEventListener('click', () => this.prev());
    this.nextBtn.addEventListener('click', () => this.next());
  }

  shouldAutoStart(): boolean {
    return this.getUnseenSteps().length > 0;
  }

  /** Every step on a first visit, the ones added since for someone who finished the tour, none after a skip. */
  private getUnseenSteps(): readonly CoachmarkStep[] {
    const seen = readStoredState();
    if (!seen) return this.steps;
    if (seen.status === 'skipped') return [];
    return this.steps.filter(({ addedIn = 1 }) => addedIn > seen.version);
  }

  isOpen(): boolean {
    return this.open;
  }

  getCurrentStepId(): string | null {
    if (!this.open || this.activeIndices.length === 0) return null;
    return this.steps[this.activeIndices[this.currentPos]]?.id ?? null;
  }

  getCurrentStepIndex(): number {
    return this.currentPos;
  }

  getVisibleStepCount(): number {
    return this.activeIndices.length;
  }

  start(initialIndex = 0, options: CoachmarksStartOptions = {}): boolean {
    if (!this.root.isConnected || this.isBlocked()) return false;

    this.offeredSteps = options.autoStarted ? this.getUnseenSteps() : this.steps;
    const indices = this.computeVisibleStepIndices();
    if (indices.length === 0) return false;

    this.activeIndices = indices;
    this.currentPos = clamp(initialIndex, 0, indices.length - 1);
    this.autoStarted = options.autoStarted === true;
    this.lastOpenedByUser = !this.autoStarted;
    this.open = true;
    this.suspended = false;

    this.overlay.classList.remove('hidden');
    this.attachGlobalListeners();
    this.renderCurrentStep(true);
    this.focusInitialButton();
    return true;
  }

  /** Hide or reveal the active tour temporarily (e.g., during programmatic solver loading). */
  setSuspended(suspended: boolean): void {
    if (!this.open || this.suspended === suspended) return;
    this.suspended = suspended;
    this.overlay.classList.toggle('hidden', suspended);
    if (!suspended) {
      this.scheduleMeasure();
    }
  }

  next(): void {
    if (!this.open) return;
    if (this.currentPos >= this.activeIndices.length - 1) {
      this.close('completed', { restoreFocus: true });
      return;
    }
    this.currentPos++;
    this.renderCurrentStep(true);
  }

  prev(): void {
    if (!this.open || this.currentPos <= 0) return;
    this.currentPos--;
    this.renderCurrentStep(true);
  }

  close(status: CoachmarksStatus = 'skipped', options: CoachmarksCloseOptions = {}): void {
    if (!this.open) return;
    this.open = false;
    this.suspended = false;
    this.overlay.classList.add('hidden');
    this.detachGlobalListeners();
    this.stopTrackingTarget();
    this.cancelTimers();
    this.activeTarget = null;

    if (options.persist !== false) {
      markCoachmarksSeen(status);
    }

    const shouldRestoreFocus = options.restoreFocus ?? this.lastOpenedByUser;
    if (shouldRestoreFocus && this.restoreFocusTarget?.isConnected) {
      this.restoreFocusTarget.focus();
    }
  }

  destroy(): void {
    this.detachGlobalListeners();
    this.stopTrackingTarget();
    this.cancelTimers();
    this.open = false;
    this.overlay.remove();
  }

  private computeVisibleStepIndices(): number[] {
    const result: number[] = [];
    for (let i = 0; i < this.steps.length; i++) {
      if (this.offeredSteps.includes(this.steps[i]) && this.resolveTarget(this.steps[i])) {
        result.push(i);
      }
    }
    return result;
  }

  private resolveTarget(step: CoachmarkStep): HTMLElement | null {
    const primary = this.root.querySelector<HTMLElement>(step.targetSelector);
    if (primary && isElementVisible(primary)) {
      return primary;
    }
    if (step.fallbackSelector) {
      const fallback = this.root.querySelector<HTMLElement>(step.fallbackSelector);
      if (fallback && isElementVisible(fallback)) {
        return fallback;
      }
    }
    return null;
  }

  private renderCurrentStep(shouldScroll: boolean): void {
    if (!this.root.isConnected) {
      this.destroy();
      return;
    }

    const stepIndex = this.activeIndices[this.currentPos];
    const step = this.steps[stepIndex];
    if (!step) {
      this.close('completed');
      return;
    }

    const target = this.resolveTarget(step);
    if (!target) {
      // Target became hidden (e.g., after viewport resize); recompute visible steps.
      const nextVisible = this.computeVisibleStepIndices();
      if (nextVisible.length === 0) {
        this.close('skipped', { restoreFocus: false });
        return;
      }
      this.activeIndices = nextVisible;
      this.currentPos = clamp(this.currentPos, 0, nextVisible.length - 1);
      this.renderCurrentStep(shouldScroll);
      return;
    }

    const total = this.activeIndices.length;
    const isFirst = this.currentPos === 0;
    const isLast = this.currentPos === total - 1;

    const isOnlyNews = this.offeredSteps.length < this.steps.length;

    this.stepBadge.textContent = isOnlyNews ? 'New' : `Step ${this.currentPos + 1} of ${total}`;
    this.titleEl.textContent = step.title;
    this.bodyEl.textContent = step.body;

    if (step.note) {
      this.noteEl.textContent = step.note;
      this.noteEl.classList.remove('hidden');
    } else {
      this.noteEl.textContent = '';
      this.noteEl.classList.add('hidden');
    }

    this.progressDots.innerHTML = '';
    for (let i = 0; i < total; i++) {
      const dot = document.createElement('span');
      dot.className =
        i === this.currentPos
          ? 'w-2 h-1.5 rounded-full bg-sky-400 transition-all'
          : i < this.currentPos
            ? 'w-1.5 h-1.5 rounded-full bg-sky-500/50'
            : 'w-1.5 h-1.5 rounded-full bg-slate-700';
      this.progressDots.appendChild(dot);
    }

    // A single step has nothing to go back to or to skip, so Done is its only button.
    this.progressDots.classList.toggle('invisible', total === 1);
    this.skipBtn.classList.toggle('invisible', total === 1);
    this.backBtn.classList.toggle('invisible', total === 1);
    this.backBtn.disabled = isFirst;
    this.nextBtn.textContent = isLast ? 'Done' : 'Next';

    this.trackTarget(target);

    if (shouldScroll) {
      target.scrollIntoView?.({
        block: 'nearest',
        inline: 'nearest',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }

    this.updateGeometry(target, step);
    if (shouldScroll && !prefersReducedMotion()) {
      this.startSettlingLoop();
    }
  }

  private updateGeometry(target: HTMLElement, step: CoachmarkStep): void {
    const rect = getClampedSpotlightRect(target);
    this.applySpotlightRect(rect);
    this.positionPopover(rect, step);
  }

  private applySpotlightRect(rect: Rect | null): void {
    if (!rect) {
      this.svgMaskRect.setAttribute('width', '0');
      this.svgMaskRect.setAttribute('height', '0');
      this.spotlightRing.setAttribute('width', '0');
      this.spotlightRing.setAttribute('height', '0');
      return;
    }

    const attrs: Array<[string, number]> = [
      ['x', rect.left],
      ['y', rect.top],
      ['width', rect.width],
      ['height', rect.height],
    ];
    for (const [key, value] of attrs) {
      const rounded = String(Math.round(value * 10) / 10);
      this.svgMaskRect.setAttribute(key, rounded);
      this.spotlightRing.setAttribute(key, rounded);
    }
  }

  private positionPopover(targetRect: Rect | null, step: CoachmarkStep): void {
    const { vw, vh } = getViewportSize();
    const popRect = this.popover.getBoundingClientRect();
    const popW = popRect.width > 0 ? popRect.width : Math.min(340, Math.max(200, vw - 24));
    const popH = popRect.height > 0 ? popRect.height : 190;

    if (!targetRect) {
      this.popover.style.left = `${Math.round(clamp((vw - popW) / 2, VIEWPORT_MARGIN, vw - popW - VIEWPORT_MARGIN))}px`;
      this.popover.style.top = `${Math.round(clamp((vh - popH) / 2, VIEWPORT_MARGIN, vh - popH - VIEWPORT_MARGIN))}px`;
      return;
    }

    const isMobile = vw < 1024;
    const preferred = isMobile && step.mobilePlacement ? step.mobilePlacement : step.preferredPlacement;

    if (preferred === 'inset') {
      // On short stacked mobile canvases, place the card above the viewport so the
      // maze and bottom legend remain unobstructed.
      if (isMobile && targetRect.height < popH + 140 && targetRect.top >= popH + POPOVER_GAP + VIEWPORT_MARGIN) {
        const left = clamp((vw - popW) / 2, VIEWPORT_MARGIN, vw - popW - VIEWPORT_MARGIN);
        const top = targetRect.top - popH - POPOVER_GAP;
        this.popover.style.left = `${Math.round(left)}px`;
        this.popover.style.top = `${Math.round(top)}px`;
        return;
      }

      const innerLeft = clamp(
        targetRect.right - popW - POPOVER_GAP,
        targetRect.left + VIEWPORT_MARGIN,
        targetRect.right - popW - VIEWPORT_MARGIN,
      );
      const innerTop = clamp(
        targetRect.top + POPOVER_GAP,
        VIEWPORT_MARGIN,
        vh - popH - VIEWPORT_MARGIN,
      );
      const fitsInsideHorizontally = targetRect.width >= popW + VIEWPORT_MARGIN * 2;
      const fitsInsideVertically = targetRect.height >= popH + VIEWPORT_MARGIN * 2;

      const left = fitsInsideHorizontally ? innerLeft : (vw - popW) / 2;
      const top = fitsInsideVertically
        ? clamp(innerTop, targetRect.top + VIEWPORT_MARGIN, targetRect.bottom - popH - VIEWPORT_MARGIN)
        : clamp(targetRect.top + (targetRect.height - popH) / 2, VIEWPORT_MARGIN, vh - popH - VIEWPORT_MARGIN);

      this.popover.style.left = `${Math.round(clamp(left, VIEWPORT_MARGIN, vw - popW - VIEWPORT_MARGIN))}px`;
      this.popover.style.top = `${Math.round(clamp(top, VIEWPORT_MARGIN, vh - popH - VIEWPORT_MARGIN))}px`;
      return;
    }

    const candidates: Array<Exclude<CoachmarkPlacement, 'inset'>> = [
      preferred,
      'right',
      'left',
      'bottom',
      'top',
    ];
    const seen = new Set<string>();

    for (const side of candidates) {
      if (seen.has(side)) continue;
      seen.add(side);

      if (side === 'right' && vw - targetRect.right >= popW + POPOVER_GAP + VIEWPORT_MARGIN) {
        const left = targetRect.right + POPOVER_GAP;
        const top = clamp(targetRect.top, VIEWPORT_MARGIN, vh - popH - VIEWPORT_MARGIN);
        this.popover.style.left = `${Math.round(left)}px`;
        this.popover.style.top = `${Math.round(top)}px`;
        return;
      }

      if (side === 'left' && targetRect.left >= popW + POPOVER_GAP + VIEWPORT_MARGIN) {
        const left = targetRect.left - popW - POPOVER_GAP;
        const top = clamp(targetRect.top, VIEWPORT_MARGIN, vh - popH - VIEWPORT_MARGIN);
        this.popover.style.left = `${Math.round(left)}px`;
        this.popover.style.top = `${Math.round(top)}px`;
        return;
      }

      if (side === 'bottom' && vh - targetRect.bottom >= popH + POPOVER_GAP + VIEWPORT_MARGIN) {
        const preferredLeft = isMobile ? (vw - popW) / 2 : targetRect.left;
        const left = clamp(preferredLeft, VIEWPORT_MARGIN, vw - popW - VIEWPORT_MARGIN);
        const top = targetRect.bottom + POPOVER_GAP;
        this.popover.style.left = `${Math.round(left)}px`;
        this.popover.style.top = `${Math.round(top)}px`;
        return;
      }

      if (side === 'top' && targetRect.top >= popH + POPOVER_GAP + VIEWPORT_MARGIN) {
        const preferredLeft = isMobile ? (vw - popW) / 2 : targetRect.left;
        const left = clamp(preferredLeft, VIEWPORT_MARGIN, vw - popW - VIEWPORT_MARGIN);
        const top = targetRect.top - popH - POPOVER_GAP;
        this.popover.style.left = `${Math.round(left)}px`;
        this.popover.style.top = `${Math.round(top)}px`;
        return;
      }
    }

    // Final fallback: center cleanly inside the viewport.
    this.popover.style.left = `${Math.round(clamp((vw - popW) / 2, VIEWPORT_MARGIN, vw - popW - VIEWPORT_MARGIN))}px`;
    this.popover.style.top = `${Math.round(clamp((vh - popH) / 2, VIEWPORT_MARGIN, vh - popH - VIEWPORT_MARGIN))}px`;
  }

  private getFocusableButtons(): HTMLButtonElement[] {
    return [this.closeBtn, this.skipBtn, this.backBtn, this.nextBtn].filter(
      (btn) => !btn.disabled && !btn.classList.contains('invisible'),
    );
  }

  private focusInitialButton(): void {
    this.nextBtn.focus();
  }

  private trackTarget(target: HTMLElement): void {
    this.stopTrackingTarget();
    this.activeTarget = target;
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.scheduleMeasure());
      this.resizeObserver.observe(target);
      if (target.parentElement) {
        this.resizeObserver.observe(target.parentElement);
      }
    }
  }

  private stopTrackingTarget(): void {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
  }

  private startSettlingLoop(): void {
    if (this.settleRafId !== null) {
      window.cancelAnimationFrame(this.settleRafId);
      this.settleRafId = null;
    }

    const startTime = performance.now();
    let stableFrames = 0;

    const tick = (now: number) => {
      if (!this.open || this.suspended || !this.activeTarget) {
        this.settleRafId = null;
        return;
      }
      const step = this.steps[this.activeIndices[this.currentPos]];
      if (!step) {
        this.settleRafId = null;
        return;
      }

      const rect = getClampedSpotlightRect(this.activeTarget);
      const signature = rect
        ? `${rect.left.toFixed(1)},${rect.top.toFixed(1)},${rect.width.toFixed(1)},${rect.height.toFixed(1)}`
        : 'none';

      if (signature === this.lastRectSignature) {
        stableFrames++;
      } else {
        stableFrames = 0;
        this.lastRectSignature = signature;
        this.applySpotlightRect(rect);
        this.positionPopover(rect, step);
      }

      if (stableFrames >= 3 || now - startTime >= SETTLE_DURATION_MS) {
        this.settleRafId = null;
        return;
      }

      this.settleRafId = window.requestAnimationFrame(tick);
    };

    this.settleRafId = window.requestAnimationFrame(tick);
  }

  private cancelTimers(): void {
    if (this.settleRafId !== null) {
      window.cancelAnimationFrame(this.settleRafId);
      this.settleRafId = null;
    }
    if (this.measureRafId !== null) {
      window.cancelAnimationFrame(this.measureRafId);
      this.measureRafId = null;
    }
  }

  private readonly scheduleMeasure = (): void => {
    if (!this.open || this.suspended) return;
    if (this.measureRafId !== null) return;
    this.measureRafId = window.requestAnimationFrame(() => {
      this.measureRafId = null;
      if (!this.open || this.suspended) return;
      const step = this.steps[this.activeIndices[this.currentPos]];
      if (!step) return;
      const target = this.resolveTarget(step);
      if (!target) {
        this.renderCurrentStep(false);
        return;
      }
      this.updateGeometry(target, step);
    });
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.open || this.suspended) return;
    if (!this.root.isConnected) {
      this.destroy();
      return;
    }

    const target = e.target as HTMLElement | null;
    const isInsidePopoverButton =
      target instanceof HTMLButtonElement && this.popover.contains(target);

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close('skipped', { restoreFocus: true });
      return;
    }

    if (e.key === 'Tab') {
      const focusables = this.getFocusableButtons();
      if (focusables.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const idx = focusables.indexOf(document.activeElement as HTMLButtonElement);
      const nextIdx = e.shiftKey
        ? idx <= 0
          ? focusables.length - 1
          : idx - 1
        : idx === -1 || idx >= focusables.length - 1
          ? 0
          : idx + 1;
      focusables[nextIdx].focus();
      return;
    }

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      if (this.currentPos < this.activeIndices.length - 1) {
        this.next();
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      if (this.currentPos > 0) {
        this.prev();
      }
      return;
    }

    if (e.key === 'Enter') {
      if (isInsidePopoverButton) {
        // Let the native button click run, but stop global listeners underneath.
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this.next();
      return;
    }

    // Block Mauze's global playback/camera shortcuts while the tour is open.
    if (
      e.code === 'Space' ||
      e.key === '.' ||
      e.key === 'r' ||
      e.key === 'R' ||
      e.key === 'f' ||
      e.key === 'F'
    ) {
      if (e.code === 'Space' && isInsidePopoverButton) {
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    }
  };

  private attachGlobalListeners(): void {
    window.addEventListener('keydown', this.handleKeyDown, true);
    window.addEventListener('resize', this.scheduleMeasure);
    document.addEventListener('scroll', this.scheduleMeasure, true);
  }

  private detachGlobalListeners(): void {
    window.removeEventListener('keydown', this.handleKeyDown, true);
    window.removeEventListener('resize', this.scheduleMeasure);
    document.removeEventListener('scroll', this.scheduleMeasure, true);
  }
}
