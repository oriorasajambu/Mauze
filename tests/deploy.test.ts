import { type Rollup, build } from 'vite';
import { describe, expect, it } from 'vitest';

describe('GitHub Pages build', () => {
  it('links assets relative to the page, so it loads under /Mauze/ as well as /mauze/', async () => {
    const { output } = (await build({
      logLevel: 'silent',
      build: { write: false },
    })) as Rollup.RollupOutput;

    const page = output.find((file) => file.fileName === 'index.html');
    const html = page?.type === 'asset' ? String(page.source) : '';
    const links = Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g), (match) => match[1]);

    expect(links.length).toBeGreaterThanOrEqual(3); // favicon, script, stylesheet
    for (const link of links) expect(link).toMatch(/^\.\//);
  }, 60_000);
});
