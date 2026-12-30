import type { Thought } from '../core/events';

const inSteps = (steps: number): string => `${steps.toLocaleString()} ${steps === 1 ? 'step' : 'steps'}`;

function wordFirstPath({ steps, waysIn }: Extract<Thought, { kind: 'first-path' }>): string {
  if (waysIn === 1) return `My path is ${inSteps(steps)}, and this is the only way in.`;
  const others = waysIn === 2 ? `There's another way in!` : `There are ${waysIn - 1} other ways in!`;
  return `My first path is ${inSteps(steps)}. ${others}`;
}

function wordOtherPath({ steps, first, best }: Extract<Thought, { kind: 'other-path' }>): string {
  const length = `This way it's ${inSteps(steps)}`;
  if (steps < best) return `${length}, ${(first - steps).toLocaleString()} fewer than my first path!`;
  if (steps === best) return `${length}, as short as my best so far.`;
  return `${length}. ${best === first ? 'My first path' : best.toLocaleString()} is still shorter.`;
}

function wordShortcut({ from, to, best = Infinity }: Extract<Thought, { kind: 'shortcut' }>): string {
  const change = `${inSteps(from)} become ${to.toLocaleString()}`;
  if (to < best) return `${change}, my best so far.`;
  return to === best ? `${change}, as short as my best.` : `${change}, but ${best.toLocaleString()} is still shorter.`;
}

/** What a mouse says, one line for each place where it thought something. A line can answer an earlier one. */
export function wordThoughts(places: readonly (readonly Thought[])[]): string[] {
  /** What it went to look for and has not found yet */
  let lookingFor: string | null = null;
  let hasFoundShortcut = false;

  const nothingFound = (): string => {
    const answer = lookingFor ? `No ${lookingFor}. ` : '';
    lookingFor = null;
    return answer;
  };

  const word = (thought: Thought, previous: Thought | undefined): string => {
    switch (thought.kind) {
      case 'look-for-exit':
        return 'Where is the finish?';
      case 'first-path':
        return wordFirstPath(thought);
      case 'try-backward':
        return `Let's try ${thought.ways === 1 ? 'it' : 'them'} backward.`;
      case 'other-path':
        return wordOtherPath(thought);
      case 'dead-end':
        return 'This way leads nowhere.';
      case 'try-first-again':
        lookingFor = 'other shortcut';
        return `Let's try the first path again. Is there any other shortcut?`;
      case 'try-shortcuts':
        lookingFor = 'shortcut';
        return 'Is there a shortcut?';
      case 'shortcut': {
        const opening = lookingFor ? 'There is!' : hasFoundShortcut ? 'Another shortcut!' : 'A shortcut!';
        lookingFor = null;
        hasFoundShortcut = true;
        return `${opening} ${wordShortcut(thought)}`;
      }
      case 'try-quicker':
        return `${nothingFound()}Could a path with fewer turns be quicker?`;
      case 'proven': {
        const { steps, shortest } = thought;
        if (steps === shortest) return `${nothingFound()}Nothing can beat ${inSteps(steps)}.`;
        return `${nothingFound()}My shortest path is ${inSteps(shortest)}, but the one with ${steps.toLocaleString()} is quicker.`;
      }
      case 'run':
        return previous?.kind === 'proven' ? 'Here I go!' : `${inSteps(thought.steps)}. Here I go!`;
    }
  };

  return places.map((thoughts) => thoughts.map((thought, i) => word(thought, thoughts[i - 1])).join(' '));
}
