import { describe, it, expect } from 'vitest';
import { normalizeHookRecord, liveHookOf, saveHookRecord, getHook, getHookRecord, newHookId, validEmail, mergeHook, sendToHook } from '../../src/buglog/hook.js';
import { museEmailDraft, MAX_HREF } from '../../src/buglog/email.js';
import { historyList, historyCounts, resolvedAtMs } from '../../src/buglog/history.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const mk = (over = {}) => ({ id: 'T'.repeat(20), text: 'Skip glitches', type: 'bug', status: 'unresolved', createdAtMs: 1000, updatedAtMs: 1000, notes: [], ...over });

describe('several bot credentials, one live', () => {
  const rec = { hooks: [{ id: 'h1', name: 'CodeGeek', url: 'https://a.example/x', key: 'KA' }, { id: 'h2', name: 'Other', url: 'https://b.example/y', key: 'KB' }], liveId: 'h2', muse: { live: false, email: '' } };
  it('Send uses only the live one', () => {
    const st = mem(); saveHookRecord(rec, st, 100);
    expect(getHook(st)).toEqual({ url: 'https://b.example/y', key: 'KB' });
    expect(liveHookOf(getHookRecord(st)).name).toBe('Other');
    saveHookRecord({ ...rec, liveId: 'h1' }, st, 200);
    expect(getHook(st)).toEqual({ url: 'https://a.example/x', key: 'KA' });
  });
  it('a missing live id falls back to the first credential, and an incomplete live one sends nowhere', () => {
    expect(normalizeHookRecord({ ...rec, liveId: 'gone' }).liveId).toBe('h1');
    expect(liveHookOf(normalizeHookRecord({ hooks: [{ id: 'h1', url: 'https://a.example/x', key: '' }] }))).toBeNull();
  });
  it('an older single {url,key} record reads as one live credential, and the live one is mirrored for older copies', () => {
    const r = normalizeHookRecord({ url: 'https://a.example/x', key: 'KA', updatedAtMs: 5 });
    expect(r.hooks).toHaveLength(1); expect(r.liveId).toBe(r.hooks[0].id); expect(r.updatedAtMs).toBe(5);
    expect(normalizeHookRecord(rec)).toMatchObject({ url: 'https://b.example/y', key: 'KB' });
  });
  it('the newest record wins the merge, credentials and Muse settings included', () => {
    const a = normalizeHookRecord({ ...rec, updatedAtMs: 100 }); const b = normalizeHookRecord({ ...rec, liveId: 'h1', muse: { live: true, email: 'm@example.com' }, updatedAtMs: 200 });
    expect(mergeHook(a, b)).toEqual(b); expect(mergeHook(b, a)).toEqual(b);
  });
  it('new ids never collide', () => { expect(newHookId([{ id: 'h1' }, { id: 'h2' }])).toBe('h3'); expect(newHookId([{ id: 'h2' }])).toBe('h3'); });
  it('Muse settings travel with the record and removing every credential keeps them', () => {
    const st = mem(); saveHookRecord({ ...rec, muse: { live: true, email: ' muse@example.com ' } }, st, 1);
    expect(getHookRecord(st).muse).toEqual({ live: true, email: 'muse@example.com' });
    saveHookRecord({ hooks: [], liveId: '', muse: getHookRecord(st).muse }, st, 2);
    expect(getHook(st)).toBeNull(); expect(getHookRecord(st).muse.live).toBe(true);
  });
  it('sending uses the credential it is given', async () => {
    let seen; await sendToHook({ a: 1 }, { hook: { url: 'https://b.example/y', key: 'KB' }, online: () => true, fetchImpl: async (u, o) => { seen = { u, auth: o.headers.Authorization }; return { status: 200 }; } });
    expect(seen).toEqual({ u: 'https://b.example/y', auth: 'Bearer KB' });
  });
  it('checks email addresses loosely but sensibly', () => {
    for (const ok of ['a@b.co', 'muse.bot+x@mail.example.com']) expect(validEmail(ok)).toBe(true);
    for (const bad of ['', 'nope', 'a@b', 'a b@c.de', 'a@b.c,d@e.fg', '<a@b.co>']) expect(validEmail(bad)).toBe(false);
  });
});

describe('Muse email draft (mailto)', () => {
  const bugs = [mk({ id: 'a'.repeat(20), text: 'First one' }), mk({ id: 'b'.repeat(20), text: 'Second one' })];
  it('addresses the typed Muse address and carries the ticket text', () => {
    const d = museEmailDraft({ to: 'muse@example.com', bugs, appVersion: '2.9.0' });
    expect(d.href.startsWith('mailto:muse@example.com?subject=')).toBe(true);
    const body = decodeURIComponent(d.href.split('&body=')[1]);
    expect(body).toContain('First one'); expect(body).toContain('a'.repeat(20)); expect(body).toContain('v2.9.0');
    expect(d.subject).toContain('2'); expect(d.shortened).toBe(false);
    expect(d.fullText).toContain('Second one');
  });
  it('shortens long lists to fit a mail link and points at the clipboard', () => {
    const many = Array.from({ length: 40 }, (_, i) => mk({ id: String(i).padStart(20, 'x'), text: 'Ticket number ' + i + ' ' + 'word '.repeat(30) }));
    const d = museEmailDraft({ to: 'muse@example.com', bugs: many });
    expect(d.href.length).toBeLessThanOrEqual(MAX_HREF); expect(d.shortened).toBe(true);
    expect(decodeURIComponent(d.href)).toContain('clipboard'); expect(d.fullText).toContain('Ticket number 39');
  });
  it('keeps a single huge ticket inside the limit', () => {
    const d = museEmailDraft({ to: 'muse@example.com', bugs: [mk({ text: 'long '.repeat(2000) })] });
    expect(d.href.length).toBeLessThanOrEqual(MAX_HREF);
  });
});

describe('View all tickets (history list)', () => {
  const bugs = [
    mk({ id: 'o'.repeat(20), text: 'Open one', createdAtMs: 3000 }),
    mk({ id: 'r'.repeat(20), text: 'Fixed star bug', status: 'resolved', createdAtMs: 1000, verifiedAtMs: 5000, notes: [{ at: 'x', atMs: 4000, text: 'changed the rating row' }] }),
    mk({ id: 'p'.repeat(20), text: 'Paused one', status: 'paused', createdAtMs: 2000 }),
  ];
  it('lists open and resolved together, newest first', () => { expect(historyList(bugs).map((b) => b.text)).toEqual(['Open one', 'Paused one', 'Fixed star bug']); });
  it('narrows to open or resolved, and by words in the text or notes', () => {
    expect(historyList(bugs, { filter: 'resolved' }).map((b) => b.text)).toEqual(['Fixed star bug']);
    expect(historyList(bugs, { filter: 'open' })).toHaveLength(2);
    expect(historyList(bugs, { query: 'rating row' }).map((b) => b.text)).toEqual(['Fixed star bug']);
    expect(historyList(bugs, { query: 'zzz' })).toEqual([]);
  });
  it('counts and says when a ticket was resolved', () => {
    expect(historyCounts(bugs)).toEqual({ all: 3, open: 2, resolved: 1 });
    expect(resolvedAtMs(bugs[1])).toBe(5000); expect(resolvedAtMs(bugs[0])).toBe(0);
  });
});
