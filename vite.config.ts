import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Der Build erzeugt genau eine HTML-Datei: ohne Server startbar, leicht zu verteilen
// (Browser, Desktop-Hülle, Mobile-WebView).
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
