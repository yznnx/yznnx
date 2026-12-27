import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * `npm run build:file` puts the whole game into dist/TuneGuess.html, which opens with a double-click.
 * Browsers refuse to load separate script files from the disk, so everything goes inside the page.
 */
function singleFile(): Plugin {
  return {
    name: 'single-file',
    enforce: 'post',
    generateBundle(_, bundle) {
      const text = (name: string) => {
        const f = bundle[name];
        return f.type === 'chunk' ? f.code : String(f.source);
      };
      const html = text('index.html')
        .replace(/\s*<link rel="(icon|manifest)"[^>]*>/g, '')
        .replace(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/g, (_, name) => `<style>${text(name)}</style>`)
        .replace(
          /<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g,
          // "</script" inside the code would end the script too early.
          (_, name) => `<script type="module">${text(name).replace(/<\/script/gi, '<\\/script')}</script>`,
        );
      for (const name of Object.keys(bundle)) delete bundle[name];
      this.emitFile({ type: 'asset', fileName: 'TuneGuess.html', source: html });
    },
  };
}

// `base: './'` makes the build work both locally and on GitHub Pages (https://<user>.github.io/<repo>/).
// The dev server listens on 127.0.0.1 because Spotify only accepts loopback IPs (not "localhost")
// as plain-http redirect URIs.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), ...(mode === 'file' ? [singleFile()] : [])],
  publicDir: mode === 'file' ? false : 'public',
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
}));
