import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // Relative on purpose: GitHub Pages paths are case-sensitive and this repo is served from
  // /Mauze/, so an absolute '/mauze/' base makes every script and stylesheet 404. A relative
  // base works under any path, including after a repo rename or on a custom domain.
  base: './',
  plugins: [tailwindcss()],
});
