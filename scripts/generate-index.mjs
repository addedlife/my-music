// Builds library-index.json from the SongGenerator CSV export. Paths come from CLI args (no data in repo).
// Usage: node scripts/generate-index.mjs <SongGenerator_Library.csv> <mp3s-dir> <out.json>
import { readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [csvPath, mp3Dir, outPath] = process.argv.slice(2);
if (!csvPath || !mp3Dir || !outPath) { console.error('usage: generate-index.mjs <csv> <mp3-dir> <out.json>'); process.exit(1); }

function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}
const parseDur = (t) => { const p = String(t || '').trim().split(':').map(Number); return p.some((n) => !Number.isFinite(n)) ? 0 : p.reduce((a, n) => a * 60 + n, 0); };
const fileIdFrom = (s) => { const m = /\/d\/([A-Za-z0-9_-]{20,})/.exec(String(s || '')) || /[?&]id=([A-Za-z0-9_-]{20,})/.exec(String(s || '')); return m ? m[1] : ''; };

const rows = parseCsv(readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, ''));
const head = rows.shift().map((h) => h.trim());
const col = (name) => { const i = head.indexOf(name); if (i < 0) throw new Error('missing column ' + name); return i; };
const C = { title: col('Title'), created: col('Created (ET)'), dur: col('Duration'), model: col('Model'), style: col('Style / Tags'), lyrics: col('Lyrics'), instr: col('Instrumental'), archive: col('Archive'), fname: col('Drive Filename'), url: col('Drive URL'), songId: col('Song ID'), status: col('Status') };
const tracks = []; let skipped = 0; let missingFile = 0;
for (const r of rows) {
  if ((r[C.status] || '').trim() !== 'Downloaded') { skipped++; continue; }
  const fileId = fileIdFrom(r[C.url]);
  if (!fileId) { skipped++; continue; }
  const filename = (r[C.fname] || '').trim();
  let size = 0; const p = join(mp3Dir, filename);
  if (filename && existsSync(p)) size = statSync(p).size; else missingFile++;
  const durationSec = parseDur(r[C.dur]);
  tracks.push({ fileId, songId: (r[C.songId] || '').trim(), title: (r[C.title] || '').trim() || 'Untitled', created: (r[C.created] || '').trim(), durationSec, durationText: (r[C.dur] || '').trim(), model: (r[C.model] || '').trim(), style: (r[C.style] || '').trim(), lyrics: (r[C.lyrics] || '').replace(/\r\n/g, '\n'), instrumental: /^yes$/i.test((r[C.instr] || '').trim()), archive: (r[C.archive] || '').trim(), filename, size });
}
const ids = new Set(tracks.map((t) => t.fileId));
const out = { version: 1, generatedAt: new Date().toISOString(), count: tracks.length, tracks };
const json = JSON.stringify(out);
const emails = json.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
writeFileSync(outPath, json);
console.log(JSON.stringify({ tracks: tracks.length, uniqueFileIds: ids.size, skipped, missingFileId: tracks.filter((t) => !t.fileId).length, missingLocalFile: missingFile, emailsFound: emails.length, bytes: Buffer.byteLength(json) }));
