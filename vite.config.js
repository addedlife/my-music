import { defineConfig } from 'vite';
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { APP_VERSION, MIN_SAFE_VERSION } from './src/version.js';
import { CHANGELOG } from './src/changelog.js';

// Fills public/sw.js's PRECACHE list with every built file so an offline launch works
// right after the first online visit, and versions the cache so updates replace it.
function swPrecache() {
  let outDir = 'dist';
  return {
    name: 'dmp-sw-precache', apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const files = [];
      const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
      walk(outDir);
      const swPath = join(outDir, 'sw.js');
      const list = files.filter((p) => p !== swPath).map((p) => './' + relative(outDir, p).split('\\').join('/')).sort();
      const h = createHash('sha256');
      for (const p of files) if (p !== swPath) h.update(p).update(readFileSync(p));
      h.update(readFileSync(swPath)); // sw.js changes also bump the cache version
      const build = h.digest('hex').slice(0, 12);
      const src = readFileSync(swPath, 'utf8').replace("const BUILD = 'dev';", "const BUILD = '" + build + "';").replace('const PRECACHE = [];', 'const PRECACHE = ' + JSON.stringify(list) + ';');
      writeFileSync(swPath, src);
      // version.json: what the running app polls to learn a newer build is live (never precached, never cached by the SW)
      const entry = CHANGELOG.find((e) => e.version === APP_VERSION);
      writeFileSync(join(outDir, 'version.json'), JSON.stringify({ version: APP_VERSION, build, buildTime: BUILD_TIME, minSafeVersion: MIN_SAFE_VERSION, notes: entry ? entry.notes : [] }) + '\n');
    },
  };
}

// One build moment, used for the page's release stamp and version.json alike (absolute ISO time, shown in each device's own zone)
const BUILD_TIME = new Date().toISOString();

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION), __BUILD_TIME__: JSON.stringify(BUILD_TIME) },
  plugins: [swPrecache()],
  build: { target: 'es2020', sourcemap: false },
  test: { include: ['tests/unit/**/*.test.js'], environment: 'node' },
});
