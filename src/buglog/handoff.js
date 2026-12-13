// Hand-off text a human (or MusicMan) gets: the open list and the full run brief.
// Convention from Shamash: EVERY line carries its ticket id, so nobody has to re-fetch the queue to learn which is which.
import { typeOf, statusId } from './model.js';
import { awaitingCoder } from './notes.js';

export const APP_NAME = 'MusicMan';
export const REPO = 'addedlife/my-music';
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const openOf = (bugs) => (Array.isArray(bugs) ? bugs : []).filter((b) => statusId(b) === 'unresolved');

// isolate=true wraps the song title in Unicode isolates so Hebrew titles don't scramble the surrounding line when displayed.
export function contextLine(c, { isolate = false } = {}) {
  if (!c) return '';
  const bits = [];
  if (c.screen) bits.push('screen: ' + c.screen);
  if (c.track && c.track.title) bits.push('playing: ' + (isolate ? '\u2068' : '') + '"' + c.track.title + '"' + (isolate ? '\u2069' : '') + (c.track.playing ? '' : ' (paused)') + (c.track.positionSec != null ? ' @' + Math.round(c.track.positionSec) + 's' : ''));
  if (c.appVersion) bits.push('v' + c.appVersion);
  if (c.viewport) bits.push(c.viewport + (c.dpr ? '@' + c.dpr + 'x' : ''));
  if (c.platform) bits.push(c.platform);
  if (c.standalone) bits.push('installed app');
  if (c.online === false) bits.push('offline');
  return bits.join(' · ');
}

export function copyForTeam(bugs, { appVersion = '' } = {}) {
  const open = openOf(bugs);
  const L = ['Unresolved tickets — ' + APP_NAME + ' (repo: ' + REPO + (appVersion ? ', currently v' + appVersion : '') + ')'];
  if (!open.length) { L.push('', '(none — all clear)'); return L.join('\n'); }
  L.push('', 'The code in brackets is the ticket id. Use it to write notes and resolve — no need to fetch the list again.', '');
  open.forEach((b, i) => {
    const when = b.createdAtMs ? new Date(b.createdAtMs).toLocaleString() : '';
    L.push((i + 1) + '. [' + b.id + '] [' + typeOf(b.type).label + '] ' + oneLine(b.text));
    if (when) L.push('   logged ' + when);
    const cl = contextLine(b.context); if (cl) L.push('   context: ' + cl);
    const shots = (b.attachments || []).filter((a) => a && a.name);
    if (shots.length) L.push('   ' + shots.length + ' screenshot(s): ' + shots.map((a) => a.name).join(', '));
    if (awaitingCoder(b)) L.push('   ↳ reply from the owner, unanswered: ' + oneLine(b.notes[b.notes.length - 1].text));
  });
  return L.join('\n');
}

export function runBrief(bugs, { appVersion = '', logFileName = 'bug-log.json' } = {}) {
  const open = openOf(bugs);
  const L = [];
  L.push('Run a buglog session on ' + APP_NAME + ' (repo: ' + REPO + (appVersion ? ', currently v' + appVersion : '') + '). This is the PRIVATE MUSIC PLAYER app, not Shamash.');
  L.push('', 'WHERE THE TICKETS LIVE',
    '  ' + logFileName + ' in the music library folder on the owner’s Google Drive (written by the app).',
    '  Each ticket: { id, text, type: bug|idea, status: unresolved|paused|resolved|future, createdAtMs, updatedAtMs, notes[], context, attachments[] }.',
    '  To answer one: append to its notes array ({ at, atMs, text }) and set updatedAtMs to now; never replace the notes array.',
    '  To close one: add a note, set status "resolved", verifiedBy (runtime|test|static|unverified), verifiedAtMs, updatedAtMs.');
  L.push('', 'WHAT A FINISHED TICKET LOOKS LIKE',
    '  Fix it in the app repo, run Vitest + Playwright, push main, update gh-pages, then write a 3-5 sentence plain-English note.',
    '  App code is public: never put IDs, emails, keys or personal data in it.');
  L.push('', 'THE OPEN QUEUE — ' + open.length + ' ticket' + (open.length === 1 ? '' : 's') + ', verbatim, as of ' + new Date().toLocaleString(), '');
  if (!open.length) { L.push('  (none — the queue is clear)'); return L.join('\n'); }
  open.forEach((b, i) => {
    L.push((i + 1) + '. id: ' + b.id);
    L.push('   type: ' + typeOf(b.type).label + ' · filed: ' + (b.createdAtMs ? new Date(b.createdAtMs).toLocaleString() : 'unknown'));
    L.push('   text: ' + oneLine(b.text));
    const cl = contextLine(b.context); if (cl) L.push('   context: ' + cl);
    for (const n of Array.isArray(b.notes) ? b.notes : []) { const t = oneLine(n && n.text); if (t) L.push('   earlier note: ' + t); }
    L.push('');
  });
  return L.join('\n');
}

export function ticketText(b) {
  const L = ['[' + b.id + '] [' + typeOf(b.type).label + '] ' + statusId(b), oneLine(b.text)];
  const cl = contextLine(b.context); if (cl) L.push('context: ' + cl);
  for (const n of b.notes || []) L.push('note: ' + oneLine(n.text));
  return L.join('\n');
}
