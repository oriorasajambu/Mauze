import type { MazeSolverPlugin } from '../core/solvers/registry';

/**
 * A pop-up with the name and the description of every AI among `solvers`, in the order of the solver list.
 * It is a native dialog, so the browser holds the focus inside, closes it on Esc or Android's Back, and then returns to
 * the button that opened it.
 */
export function createAiInfoDialog(solvers: readonly MazeSolverPlugin[]): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.id = 'mz-ai-info';
  dialog.setAttribute('aria-labelledby', 'mz-ai-info-title');
  dialog.className =
    'open:flex flex-col m-auto w-[calc(100%-2rem)] max-w-md max-h-[88dvh] rounded-2xl bg-slate-900 text-slate-100 border border-slate-700/90 shadow-2xl overflow-hidden select-text backdrop:bg-slate-950/80 backdrop:backdrop-blur-sm';
  dialog.innerHTML = `
    <div class="flex items-center justify-between pl-4 pr-3 py-2.5 border-b border-slate-800 shrink-0">
      <h2 id="mz-ai-info-title" class="text-sm font-bold">How Each AI Works</h2>
      <button id="mz-ai-info-close" type="button" aria-label="Close" title="Close (Esc)"
        class="w-8 h-8 rounded-lg inline-flex items-center justify-center text-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer">
        ×
      </button>
    </div>
    <div class="p-3 space-y-2.5 overflow-y-auto overscroll-contain">
      ${solvers
        .filter(({ category }) => category === 'ai')
        .map(
          ({ shortName, description }) => `
            <section class="rounded-xl bg-slate-950/65 border border-slate-800 p-3 space-y-1">
              <h3 class="text-sm font-semibold text-violet-300">${shortName}</h3>
              <p class="text-xs text-slate-300 leading-relaxed">${description}</p>
            </section>`,
        )
        .join('')}
    </div>
  `;

  (dialog.querySelector('#mz-ai-info-close') as HTMLButtonElement).addEventListener('click', () => dialog.close());
  // The content covers the whole dialog, so a click on the dialog itself landed on the backdrop.
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  return dialog;
}
