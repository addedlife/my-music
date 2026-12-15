import { describe, it, expect } from 'vitest';
import { mergeLogs, mergeBug, BugStore, makeBug, newId, toRemote, unionNotes } from '../../src/buglog/store.js';
import { appendNote, threadNotes, awaitingCoder, noteAuthor } from '../../src/buglog/notes.js';
import { matchesFilter, truncate, displayText, formatRel, sequenceNumbers, TRUNCATE_AT } from '../../src/buglog/model.js';
import { copyForTeam, runBrief, contextLine, ticketText } from '../../src/buglog/handoff.js';
import { buildPayload, sendToHook, getHook, saveHook, getHookRecord, applyHookRecord, mergeHook, classify, reasonWords, maskKey, validHookUrl, normalizeHookRecord } from '../../src/buglog/hook.js';
import { platformOf } from '../../src/buglog/context.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const mk = (over = {}) => ({ id: 'A'.repeat(20), text: 'Skip glitches', type: 'bug', status: 'unresolved', createdAtMs: 1000, updatedAtMs: 1000, notes: [], ...over });
const newStore = () => { let saved = null; const s = new BugStore({ load: async () => saved, save: async (v) => { saved = JSON.parse(JSON.stringify(v)); } }); return { s, saved: () => saved }; };

describe('ids and tickets', () => {
  it('makes 20-char Firestore-style ids and Shamash-shaped tickets', () => {
    expect(newId()).toMatch(/^[A-Za-z0-9]{20}$/);
    const b = makeBug({ text: '  hi  ', type: 'idea', now: 5 });
    expect(b).toMatchObject({ text: 'hi', type: 'idea', status: 'unresolved', createdAtMs: 5, updatedAtMs: 5, notes: [], source: 'my-music' });
    expect(makeBug({ text: '   ' })).toBeNull();
    expect(makeBug({ text: 'x', type: 'weird' }).type).toBe('bug');
  });
});

describe('merge', () => {
  it('newer edit wins and notes are unioned (a bot answer + an offline note both survive)', () => {
    const local = mk({ updatedAtMs: 2000, notes: appendNote([], 'mine', { by: 'owner', atMs: 1500 }) });
    const remote = mk({ updatedAtMs: 3000, status: 'resolved', notes: appendNote([], 'fixed in 2.2', { atMs: 2500 }) });
    const m = mergeBug(local, remote);
    expect(m.status).toBe('resolved');
    expect(m.notes.map((n) => n.text)).toEqual(['mine', 'fixed in 2.2']);
    expect(mergeBug(remote, local).notes).toHaveLength(2);
  });
  it('unions tickets, keeps newest-first, honours delete tombstones', () => {
    const a = { bugs: [mk({ id: 'a'.repeat(20), createdAtMs: 1 })], deleted: {} };
    const b = { bugs: [mk({ id: 'b'.repeat(20), createdAtMs: 2 })], deleted: { ['a'.repeat(20)]: 5000 } };
    const m = mergeLogs(a, b);
    expect(m.bugs.map((x) => x.id[0])).toEqual(['b']);
    // an edit made AFTER the delete resurrects it
    const c = { bugs: [mk({ id: 'a'.repeat(20), updatedAtMs: 6000 })], deleted: {} };
    expect(mergeLogs(c, b).bugs).toHaveLength(2);
  });
  it('unionNotes de-duplicates and sorts', () => {
    const n1 = { atMs: 2, text: 'b' }, n0 = { atMs: 1, text: 'a' };
    expect(unionNotes([n1, n0], [n0]).map((n) => n.text)).toEqual(['a', 'b']);
  });
});

describe('BugStore (local-first)', () => {
  it('adds, persists and counts unresolved', async () => {
    const { s, saved } = newStore(); await s.init();
    const b = s.add({ text: 'a bug', type: 'bug' }); s.add({ text: 'an idea', type: 'idea' });
    expect(s.bugs).toHaveLength(2); expect(s.unresolved).toBe(2); expect(s.pending).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(saved().bugs).toHaveLength(2);
    s.setStatus(b.id, 'paused'); expect(s.unresolved).toBe(1);
  });
  it('resolve needs a note and records verification; owner reply on a resolved ticket reopens it', async () => {
    const { s } = newStore(); await s.init();
    const b = s.add({ text: 'x' });
    expect(s.resolve(b.id, '   ')).toBeNull();
    const r = s.resolve(b.id, 'Fixed the skip.', 'test');
    expect(r.status).toBe('resolved'); expect(r.verifiedBy).toBe('test'); expect(r.notes[0].verifiedBy).toBe('test');
    const re = s.addNote(b.id, 'still happens', { replyTo: r.notes[0].atMs });
    expect(re.status).toBe('unresolved'); expect(re.verifiedBy).toBeFalsy();
    expect(noteAuthor(re.notes[1])).toBe('owner'); expect(awaitingCoder(re)).toBe(true);
  });
  it('delete leaves a tombstone', async () => {
    const { s } = newStore(); await s.init(); const b = s.add({ text: 'x' });
    expect(s.remove(b.id)).toBe(true); expect(s.bugs).toHaveLength(0); expect(s.deleted[b.id]).toBeGreaterThan(0);
  });
  it('syncs offline entries up, pulls bot edits down, uploads screenshots once', async () => {
    const { s } = newStore(); await s.init();
    const b = s.add({ text: 'queued offline', attachments: [{ name: 'bug-shot-1.jpg' }] });
    const files = {}; let uploads = 0; let writes = 0;
    const botBug = mk({ id: 'z'.repeat(20), text: 'bot-visible', createdAtMs: 1 });
    files.log = toRemote({ bugs: [botBug], deleted: {} });
    const remote = {
      find: async () => (files.log ? { id: 'f1' } : null), read: async () => JSON.parse(JSON.stringify(files.log)),
      write: async (o) => { writes++; files.log = JSON.parse(JSON.stringify(o)); }, uploadShot: async () => { uploads++; return { id: 'shot1' }; },
    };
    const shots = { get: async () => new Blob(['x']) };
    expect(await s.sync(remote, { shots })).toBe(true);
    expect(s.pending).toBe(false); expect(s.syncState).toBe('ok');
    expect(files.log.bugs.map((x) => x.text).sort()).toEqual(['bot-visible', 'queued offline']);
    expect(files.log.repo).toBe('addedlife/my-music');
    expect(s.get(b.id).attachments[0].fileId).toBe('shot1');
    // a bot resolves one with a note; the app pulls it
    files.log.bugs.find((x) => x.id === b.id).status = 'resolved'; files.log.bugs.find((x) => x.id === b.id).updatedAtMs = Date.now() + 5000;
    await s.sync(remote, { shots });
    expect(s.get(b.id).status).toBe('resolved');
    // no change -> no extra write, no re-upload
    const w = writes; await s.sync(remote, { shots }); expect(writes).toBe(w); expect(uploads).toBe(1);
  });
  it('a failed sync keeps the entries and reports the state', async () => {
    const { s } = newStore(); await s.init(); s.add({ text: 'keep me' });
    const err = Object.assign(new Error('Reconnect'), { name: 'AuthRequiredError' });
    expect(await s.sync({ find: async () => { throw err; } })).toBe(false);
    expect(s.syncState).toBe('needs-signin'); expect(s.pending).toBe(true); expect(s.bugs).toHaveLength(1);
    expect(await s.sync({ find: async () => { throw new Error('boom'); } })).toBe(false); expect(s.syncState).toBe('error');
  });
});

describe('model / notes / hand-off', () => {
  it('filters, truncates, sequences', () => {
    const bugs = [mk({ id: 'c', type: 'idea' }), mk({ id: 'b', status: 'resolved' }), mk({ id: 'a' })];
    expect(bugs.filter((b) => matchesFilter(b, 'idea'))).toHaveLength(1);
    expect(bugs.filter((b) => matchesFilter(b, 'resolved'))).toHaveLength(1);
    expect(bugs.filter((b) => matchesFilter(b, 'unresolved'))).toHaveLength(2);
    const long = 'word '.repeat(100); expect(truncate(long).length).toBeLessThanOrEqual(TRUNCATE_AT);
    expect(displayText({ text: long, summary: 'short' })).toBe('short');
    const seq = sequenceNumbers(bugs); expect(seq.get('c')).toEqual({ all: 3, open: 1 }); expect(seq.get('b').open).toBeNull(); expect(seq.get('a')).toEqual({ all: 1, open: 2 });
    expect(formatRel(Date.now() - 5 * 60000)).toBe('5m ago');
  });
  it('threads replies two levels deep', () => {
    const n1 = appendNote([], 'fixed', { atMs: 1 }); const n2 = appendNote(n1, 'no', { by: 'owner', replyTo: 1, atMs: 2 }); const n3 = appendNote(n2, 'again', { by: 'owner', replyTo: 2, atMs: 3 });
    const th = threadNotes(n3); expect(th).toHaveLength(1); expect(th[0].replies).toHaveLength(2);
  });
  it('copy-for-team carries ids and context; brief names the repo and where tickets live', () => {
    const b = mk({ id: 'Q'.repeat(20), context: { screen: 'Library', appVersion: '2.1.0', viewport: '390x844', track: { title: 'Song', playing: true, positionSec: 12 } }, notes: appendNote([], 'ok?', { by: 'owner', atMs: 3 }) });
    const t = copyForTeam([b, mk({ id: 'R'.repeat(20), status: 'resolved' })], { appVersion: '2.1.0' });
    expect(t).toContain('[' + 'Q'.repeat(20) + ']'); expect(t).toContain('repo: addedlife/my-music'); expect(t).not.toContain('R'.repeat(20));
    expect(t).toContain('context: screen: Library'); expect(t).toContain('reply from the owner, unanswered: ok?');
    const brief = runBrief([b]); expect(brief).toContain('PRIVATE MUSIC PLAYER'); expect(brief).toContain('bug-log.json'); expect(brief).toContain('id: ' + 'Q'.repeat(20));
    expect(copyForTeam([])).toContain('all clear');
    expect(ticketText(b)).toContain('[Bug]'); expect(contextLine(b.context)).toContain('playing: "Song" @12s');
  });
  it('platform string', () => { expect(platformOf('Mozilla/5.0 (iPad; CPU OS 17_0) AppleWebKit Safari/604.1')).toBe('iPad · Safari'); });
});

describe('Send hook (runtime config, tagged for my-music)', () => {
  const bugs = [mk({ id: 'a'.repeat(20), text: 'one' }), mk({ id: 'b'.repeat(20), text: 'two', status: 'resolved' })];
  it('payload is tagged my-music, lists open ids, carries no secrets', () => {
    const p = buildPayload(bugs, { appVersion: '2.1.0', logFileId: 'LOGID' });
    expect(p).toMatchObject({ source: 'my-music', repo: 'addedlife/my-music', event: 'buglog.run', count: 1, ids: ['a'.repeat(20)], appVersion: '2.1.0' });
    expect(p.logFile).toEqual({ name: 'bug-log.json', id: 'LOGID' });
    expect(JSON.stringify(p)).not.toMatch(/Bearer|secret|key/i);
    expect(buildPayload(bugs, { ids: ['b'.repeat(20)] }).count).toBe(1);
  });
  it('stores url+key only in storage, masks the key', () => {
    const st = mem(); expect(getHook(st)).toBeNull();
    saveHook({ url: ' https://hook.example/x ', key: ' secretkey1234 ' }, st);
    expect(getHook(st)).toEqual({ url: 'https://hook.example/x', key: 'secretkey1234' });
    expect(maskKey('secretkey1234')).toBe('••••1234'); saveHook({}, st); expect(getHook(st)).toBeNull();
    expect(validHookUrl('http://x')).toBe(false); expect(validHookUrl('https://x.y/z')).toBe(true);
  });
  it('POSTs with a bearer key, one try, and classifies answers in plain words', async () => {
    let seen; const hook = { url: 'https://hook.example/x', key: 'K123' };
    const ok = await sendToHook({ a: 1 }, { hook, online: () => true, fetchImpl: async (u, o) => { seen = { u, o }; return { status: 200 }; } });
    expect(ok.ok).toBe(true); expect(seen.u).toBe(hook.url); expect(seen.o.method).toBe('POST'); expect(seen.o.headers.Authorization).toBe('Bearer K123'); expect(JSON.parse(seen.o.body)).toEqual({ a: 1 });
    expect((await sendToHook({}, { hook, online: () => true, fetchImpl: async () => ({ status: 401 }) })).reason).toBe('bad_key');
    expect((await sendToHook({}, { hook, online: () => true, fetchImpl: async () => ({ status: 429 }) })).reason).toBe('rate_limited');
    expect((await sendToHook({}, { hook, online: () => false, fetchImpl: async () => ({ status: 200 }) })).reason).toBe('offline');
    expect((await sendToHook({}, { hook: null })).reason).toBe('not_configured');
    expect(classify(500)).toEqual({ ok: false, reason: 'failed' }); expect(reasonWords('failed', 500)).toContain('HTTP 500');
  });
  // The webhook's POST reply has no Access-Control-Allow-Origin: delivered, but unreadable by the page (fetch throws a TypeError)
  it('a TypeError while online means "sent, unconfirmed" (no failure, no retry); offline or timeout stay real failures', async () => {
    const hook = { url: 'https://hook.example/x', key: 'K123' }; let calls = 0;
    const blocked = async () => { calls++; throw new TypeError('Failed to fetch'); };
    const r = await sendToHook({ a: 1 }, { hook, online: () => true, fetchImpl: blocked });
    expect(r).toEqual({ ok: true, status: 0, unconfirmed: true }); expect(calls).toBe(1);   // one POST only, never retried
    const wentOffline = (() => { let n = 0; return () => n++ === 0; })();                     // online when it started, offline when it failed
    expect(await sendToHook({}, { hook, online: wentOffline, fetchImpl: blocked })).toMatchObject({ ok: false, reason: 'offline' });
    const aborted = async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
    expect(await sendToHook({}, { hook, online: () => true, fetchImpl: aborted })).toMatchObject({ ok: false, reason: 'timeout' });
    expect(await sendToHook({}, { hook, online: () => false, fetchImpl: blocked })).toMatchObject({ ok: false, reason: 'offline' }); expect(calls).toBe(2);
  });
});

describe('hook follows Drive sign-in (bug-log.json sync)', () => {
  it('mergeHook: newest wins, tombstone removal wins, missing side loses', () => {
    const old = { url: 'https://hook.example/x', key: 'K1', updatedAtMs: 100 };
    const tomb = { url: '', key: '', updatedAtMs: 200 };
    expect(mergeHook(old, tomb)).toEqual(normalizeHookRecord(tomb));
    expect(mergeHook(tomb, old)).toEqual(normalizeHookRecord(tomb));
    expect(mergeHook(null, old)).toEqual(normalizeHookRecord(old));
    expect(mergeHook(old, null)).toEqual(normalizeHookRecord(old));
    expect(mergeHook(null, null)).toBeNull();
  });
  it('saveHook stamps updatedAtMs and removal leaves a tombstone, not a blank', () => {
    const st = mem();
    saveHook({ url: 'https://hook.example/x', key: 'K1' }, st, 100);
    expect(getHookRecord(st)).toMatchObject({ url: 'https://hook.example/x', key: 'K1', updatedAtMs: 100, hooks: [{ url: 'https://hook.example/x', key: 'K1' }] });
    saveHook({}, st, 200);
    expect(getHook(st)).toBeNull();
    expect(getHookRecord(st)).toMatchObject({ url: '', key: '', updatedAtMs: 200, hooks: [] });
  });
  it('mergeLogs and toRemote carry the hook; a fresh device restores it', () => {
    const hook = { url: 'https://hook.example/x', key: 'K1', updatedAtMs: 100 };
    const merged = mergeLogs({ bugs: [], deleted: {} }, { bugs: [], deleted: {}, hook });
    expect(merged.hook).toEqual(normalizeHookRecord(hook));
    expect(toRemote(merged).hook).toEqual(normalizeHookRecord(hook));
    expect(toRemote({ bugs: [], deleted: {} }).hook).toBeUndefined();
    const fresh = mem();
    expect(applyHookRecord(merged.hook, fresh)).toEqual({ url: hook.url, key: hook.key });
    expect(getHook(fresh)).toEqual({ url: hook.url, key: hook.key });
    // A newer tombstone from Drive clears the restored hook again.
    applyHookRecord({ url: '', key: '', updatedAtMs: 300 }, fresh);
    expect(getHook(fresh)).toBeNull();
  });
});
