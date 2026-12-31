// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COACHMARKS_STORAGE_KEY,
  COACHMARKS_VERSION,
  Coachmarks,
  hasSeenCoachmarks,
  isBareUrlHash,
  markCoachmarksSeen,
  resetCoachmarksSessionFlag,
} from '../src/ui/coachmarks';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;

async function openAppWithHash(hash: string) {
  const rafQueue: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});

  window.location.hash = hash;
  document.body.innerHTML = '<div id="app"></div>';
  await new Promise((resolve) => setTimeout(resolve));
  vi.resetModules();
  rafQueue.length = 0;
  await import('../src/main');

  const flushRaf = () => {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const cb of batch) cb(performance.now());
  };

  return { flushRaf };
}

function dispatchKey(key: string, extra: KeyboardEventInit = {}, target: EventTarget = window) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...extra,
  });
  target.dispatchEvent(event);
  return event;
}

describe('coachmarks helpers & persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetCoachmarksSessionFlag();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('distinguishes bare URL hashes from shared state hashes', () => {
    expect(isBareUrlHash('')).toBe(true);
    expect(isBareUrlHash('   ')).toBe(true);
    expect(isBareUrlHash('#')).toBe(true);
    expect(isBareUrlHash('#seed=abc&size=small')).toBe(false);
    expect(isBareUrlHash('#solverA=astar')).toBe(false);
  });

  it('persists versioned completed/skipped states and rejects corrupt entries', () => {
    expect(hasSeenCoachmarks()).toBe(false);

    markCoachmarksSeen('completed');
    expect(hasSeenCoachmarks()).toBe(true);
    expect(JSON.parse(window.localStorage.getItem(COACHMARKS_STORAGE_KEY)!)).toEqual({
      version: COACHMARKS_VERSION,
      status: 'completed',
    });

    resetCoachmarksSessionFlag();
    expect(hasSeenCoachmarks()).toBe(true);

    window.localStorage.setItem(COACHMARKS_STORAGE_KEY, JSON.stringify({ version: 1, status: 'completed' }));
    expect(hasSeenCoachmarks()).toBe(true);

    for (const damaged of ['{not-json', 'null', '{"version":0,"status":"completed"}', '{"version":"1","status":"completed"}', '{"version":1}']) {
      window.localStorage.setItem(COACHMARKS_STORAGE_KEY, damaged);
      expect(hasSeenCoachmarks()).toBe(false);
    }

    markCoachmarksSeen('skipped');
    expect(JSON.parse(window.localStorage.getItem(COACHMARKS_STORAGE_KEY)!)).toEqual({
      version: COACHMARKS_VERSION,
      status: 'skipped',
    });
  });

  it('falls back to in-memory session state when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });

    expect(hasSeenCoachmarks()).toBe(false);
    expect(() => markCoachmarksSeen('skipped')).not.toThrow();
    expect(hasSeenCoachmarks()).toBe(true);
  });
});

describe('coachmarks component behavior', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetCoachmarksSessionFlag();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('skips CSS-hidden targets, uses fallbackSelector when available, and avoids NaN on zero rects', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div id="visible-a">A</div>
      <div id="hidden-b" style="display: none;">B</div>
      <div id="hidden-c" style="display: none;">C</div>
      <div id="fallback-c">Fallback C</div>
      <button id="replay">?</button>
    `;
    document.body.appendChild(root);

    const replay = root.querySelector('#replay') as HTMLButtonElement;
    const cm = new Coachmarks({
      root,
      restoreFocusTarget: replay,
      steps: [
        { id: 'a', targetSelector: '#visible-a', preferredPlacement: 'right', title: 'A', body: 'Body A' },
        { id: 'b', targetSelector: '#hidden-b', preferredPlacement: 'right', title: 'B', body: 'Body B' },
        {
          id: 'c',
          targetSelector: '#hidden-c',
          fallbackSelector: '#fallback-c',
          preferredPlacement: 'bottom',
          title: 'C',
          body: 'Body C',
        },
      ],
    });

    expect(cm.start(0)).toBe(true);
    expect(cm.getVisibleStepCount()).toBe(2);
    expect(cm.getCurrentStepId()).toBe('a');

    const popover = root.querySelector('.mz-cm-popover') as HTMLElement;
    expect(popover.style.left).not.toContain('NaN');
    expect(popover.style.top).not.toContain('NaN');

    cm.next();
    expect(cm.getCurrentStepId()).toBe('c');
    expect((root.querySelector('#mz-cm-next') as HTMLButtonElement).textContent).toBe('Done');

    cm.next();
    expect(cm.isOpen()).toBe(false);
    expect(document.activeElement).toBe(replay);
    cm.destroy();
  });
});

describe('coachmarks integration in the app', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetCoachmarksSessionFlag();
    const context: object = new Proxy(() => context, { get: () => context, set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('auto-starts on bare first visit and skips auto-start on shared URL hashes', async () => {
    const bare = await openAppWithHash('');
    bare.flushRaf();
    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(false);
    expect($('#mz-cm-step-badge').textContent).toBe('Step 1 of 12');

    // Dismiss so next test simulates a brand-new visitor arriving via a shared link.
    $('#mz-cm-close').click();
    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(true);

    window.localStorage.clear();
    resetCoachmarksSessionFlag();

    const shared = await openAppWithHash('#seed=friend&size=small&solverA=astar&solverB=bfs');
    shared.flushRaf();
    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(true);
  });

  it('walks all 12 steps without mutating URL hash or solver state, and replays via ?', async () => {
    const { flushRaf } = await openAppWithHash('');
    flushRaf();

    const initialHash = window.location.hash;
    const initialPhase = $('#mz-phase-badge').textContent;
    const nextBtn = $<HTMLButtonElement>('#mz-cm-next');
    const backBtn = $<HTMLButtonElement>('#mz-cm-back');

    expect(backBtn.disabled).toBe(true);

    for (let step = 1; step < 12; step++) {
      expect($('#mz-cm-step-badge').textContent).toBe(`Step ${step} of 12`);
      expect(nextBtn.textContent).toBe('Next');
      nextBtn.click();
    }

    expect($('#mz-cm-step-badge').textContent).toBe('Step 12 of 12');
    expect(nextBtn.textContent).toBe('Done');
    nextBtn.click();

    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(true);
    expect(window.location.hash).toBe(initialHash);
    expect($('#mz-phase-badge').textContent).toBe(initialPhase);
    expect(JSON.parse(window.localStorage.getItem(COACHMARKS_STORAGE_KEY)!)).toEqual({
      version: COACHMARKS_VERSION,
      status: 'completed',
    });

    // Clicking ? replays from Step 1 even after completion.
    $('#mz-tour-btn').click();
    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(false);
    expect($('#mz-cm-step-badge').textContent).toBe('Step 1 of 12');

    // Escape closes and restores focus to #mz-tour-btn.
    dispatchKey('Escape');
    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(true);
    expect(document.activeElement).toBe($('#mz-tour-btn'));
  });

  describe('for someone who saw the tour before Follow Mouse', () => {
    const isTourOpen = () => !$('#mz-coachmarks').classList.contains('hidden');
    const store = (status: string, version = 3) =>
      window.localStorage.setItem(COACHMARKS_STORAGE_KEY, JSON.stringify({ version, status }));

    async function visit(hash = '') {
      const { flushRaf } = await openAppWithHash(hash);
      flushRaf();
    }

    it('shows only the new step, once', async () => {
      store('completed');
      await visit();
      expect(isTourOpen()).toBe(true);
      expect($('#mz-cm-title').textContent).toBe('Follow Mouse');
      expect($('#mz-cm-step-badge').textContent).toBe('New');
      expect($('#mz-cm-next').textContent).toBe('Done');
      for (const id of ['#mz-cm-back', '#mz-cm-skip', '#mz-cm-dots']) expect($(id).classList.contains('invisible')).toBe(true);
      dispatchKey('Tab');
      expect(document.activeElement).toBe($('#mz-cm-close'));
      dispatchKey('Tab');
      expect(document.activeElement).toBe($('#mz-cm-next'));

      $('#mz-cm-next').click();
      expect(isTourOpen()).toBe(false);
      expect(JSON.parse(window.localStorage.getItem(COACHMARKS_STORAGE_KEY)!)).toEqual({
        version: COACHMARKS_VERSION,
        status: 'completed',
      });

      await visit();
      expect(isTourOpen()).toBe(false);
    });

    it('shows every step that is new to someone who has not seen Mouse POV either', async () => {
      store('completed', 1);
      await visit();
      const titles: Array<string | null> = [];
      while (isTourOpen()) {
        expect($('#mz-cm-step-badge').textContent).toBe('New');
        titles.push($('#mz-cm-title').textContent);
        $('#mz-cm-next').click();
      }
      expect(titles).toEqual(['A Mouse That Thinks Out Loud', 'Mouse POV', 'Follow Mouse']);
      expect([$<HTMLInputElement>('#mz-pov').checked, $<HTMLInputElement>('#mz-follow').checked]).toEqual([false, false]);
    });

    it('still opens the whole tour from ?, right after the new step too', async () => {
      store('completed');
      await visit();
      $('#mz-cm-next').click();
      $('#mz-tour-btn').click();
      expect($('#mz-cm-step-badge').textContent).toBe('Step 1 of 12');
      expect($('#mz-cm-skip').classList.contains('invisible')).toBe(false);
      for (let i = 0; i < 5; i++) $('#mz-cm-next').click();
      expect($('#mz-cm-title').textContent).toBe('Follow Mouse');
      expect($('#mz-cm-step-badge').textContent).toBe('Step 6 of 12');
    });

    it('shows nothing to someone who skipped it, or who opens a shared link', async () => {
      store('skipped');
      await visit();
      expect(isTourOpen()).toBe(false);

      store('completed');
      await visit('#seed=friend&size=small&solverA=astar&solverB=bfs');
      expect(isTourOpen()).toBe(false);
    });

    it('starts over with the whole tour when the saved entry is damaged', async () => {
      window.localStorage.setItem(COACHMARKS_STORAGE_KEY, '{not-json');
      await visit();
      expect($('#mz-cm-step-badge').textContent).toBe('Step 1 of 12');
    });
  });

  it('blocks global playback/camera shortcuts while active and avoids double-advance on button Enter', async () => {
    await openAppWithHash('#seed=keys&size=small&solverA=astar&solverB=bfs');
    $('#mz-tour-btn').click();

    expect($('#mz-phase-badge').textContent).toBe('Ready · Mice at Start');
    expect($('#mz-cm-step-badge').textContent).toBe('Step 1 of 12');

    // Space / R / F must not trigger playback/restart/reset behind the tour.
    dispatchKey(' ', { code: 'Space' });
    dispatchKey('r');
    dispatchKey('f');
    expect($('#mz-phase-badge').textContent).toBe('Ready · Mice at Start');
    expect($('#mz-cm-step-badge').textContent).toBe('Step 1 of 12');

    // ArrowRight advances the tour (not solver Step +1).
    dispatchKey('ArrowRight');
    expect($('#mz-cm-step-badge').textContent).toBe('Step 2 of 12');
    expect($('#mz-phase-badge').textContent).toBe('Ready · Mice at Start');

    // Enter while focused on Next button lets native click fire once (not double-advance).
    const nextBtn = $<HTMLButtonElement>('#mz-cm-next');
    nextBtn.focus();
    const enterEvent = dispatchKey('Enter', {}, nextBtn);
    expect(enterEvent.defaultPrevented).toBe(false);
    expect($('#mz-cm-step-badge').textContent).toBe('Step 2 of 12');
    nextBtn.click();
    expect($('#mz-cm-step-badge').textContent).toBe('Step 3 of 12');

    // ArrowLeft goes back.
    dispatchKey('ArrowLeft');
    expect($('#mz-cm-step-badge').textContent).toBe('Step 2 of 12');
  });

  it('closes and persists skipped when AI Contract opens or a file drag begins', async () => {
    await openAppWithHash('');
    $('#mz-tour-btn').click();
    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(false);

    $('#mz-open-spec-top').click();
    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(true);
    expect($('#mz-contract-modal').classList.contains('hidden')).toBe(false);
    expect(JSON.parse(window.localStorage.getItem(COACHMARKS_STORAGE_KEY)!)).toEqual({
      version: COACHMARKS_VERSION,
      status: 'skipped',
    });

    $('#mz-close-modal').click();
    $('#mz-tour-btn').click();
    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(false);

    const dragEvent = new Event('dragenter', { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(dragEvent, 'dataTransfer', {
      value: { types: ['Files'] },
    });
    window.dispatchEvent(dragEvent);
    expect($('#mz-coachmarks').classList.contains('hidden')).toBe(true);
  });
});
