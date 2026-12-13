import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseTag, writeTag, readTags, editsForChanges, looksLikeMp3, NotMp3Error, readTxxx } from '../../src/edit/id3tag.js';

// Real-song fixture: a gitignored COPY in test-fixtures/edit/ (never committed). Tests that need it skip without it.
const FIX = new URL('../../test-fixtures/edit/a.mp3', import.meta.url);
const hasFix = existsSync(FIX);

// Tiny synthetic MP3: silent MPEG-1 Layer III frames, optionally after a hand-built v2.3 / v2.4 tag.
function silentMp3(frames = 4) { const f = new Uint8Array(417); f.set([0xff, 0xfb, 0x90, 0x64]); const out = new Uint8Array(417 * frames); for (let i = 0; i < frames; i++) out.set(f, i * 417); return out; }
function rawFrame(id, data, v4 = false) { const n = data.length; const sz = v4 ? [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127] : [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]; return [...id].map((c) => c.charCodeAt(0)).concat(sz, [0, 0], [...data]); }
function tagged(version, frames, audio = silentMp3()) {
  const body = frames.flat(); const n = body.length;
  return new Uint8Array([0x49, 0x44, 0x33, version, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127, ...body, ...audio]);
}
const latin = (s) => [...s].map((c) => c.charCodeAt(0));

describe('id3 tag writer', () => {
  it('creates a v2.3 tag on an untagged MP3 and keeps the audio', () => {
    const a = silentMp3();
    const out = writeTag(a, { text: { TIT2: 'שִׁיר חדש', TPE1: 'Someone' }, txxx: { Instrumental: 'No' }, lyrics: 'line 1\nשורה 2' });
    const t = readTags(out);
    expect(t.version).toBe(3);
    expect(t).toMatchObject({ title: 'שִׁיר חדש', artist: 'Someone', lyrics: 'line 1\nשורה 2' });
    expect(t.txxx.Instrumental).toBe('No');
    expect(out.subarray(out.length - a.length)).toEqual(a);
  });

  it('refuses files that are not MP3', () => {
    const wav = new Uint8Array(4000); wav.set(latin('RIFF'), 0);
    expect(looksLikeMp3(wav)).toBe(false);
    expect(() => writeTag(wav, { text: { TIT2: 'x' } })).toThrow(NotMp3Error);
  });

  it('keeps v2.4 tags as v2.4 (UTF-8 text) and preserves unknown frames byte for byte', () => {
    const priv = [...latin('owner'), 0, 1, 2, 3, 255, 0, 9];
    const src = tagged(4, [rawFrame('TIT2', [3, ...latin('Old')], true), rawFrame('PRIV', priv, true), rawFrame('TDRC', [3, ...latin('2026')], true)]);
    const out = writeTag(src, { text: { TIT2: 'Nüe' } });
    const p = parseTag(out);
    expect(p.version).toBe(4);
    expect(p.frames.map((f) => f.id)).toEqual(['TIT2', 'PRIV', 'TDRC']);
    expect([...p.frames[1].data]).toEqual(priv);
    expect(p.frames[0].data[0]).toBe(3);
    expect(readTags(out).title).toBe('Nüe');
  });

  it('removes a frame when the new value is empty and leaves undefined ones alone', () => {
    const src = tagged(3, [rawFrame('TIT2', [0, ...latin('T')]), rawFrame('TALB', [0, ...latin('Alb')]), rawFrame('TPE1', [0, ...latin('Art')])]);
    const out = writeTag(src, { text: { TALB: '', TPE1: undefined } });
    expect(readTags(out)).toMatchObject({ title: 'T', album: '', artist: 'Art' });
  });

  it('maps app fields to frames, keeping album artist in step with artist', () => {
    expect(editsForChanges({ title: 'A', artist: 'B', style: 'S', instrumental: true, lyrics: 'L' }, { artist: 'X', albumArtist: 'X' }))
      .toEqual({ text: { TIT2: 'A', TPE1: 'B', TPE2: 'B', TCON: 'S' }, txxx: { Style: 'S', Instrumental: 'Yes' }, lyrics: 'L' });
    expect(editsForChanges({ artist: 'B' }, { artist: 'X', albumArtist: 'Other' }).text).toEqual({ TPE1: 'B' });
  });

  it.skipIf(!hasFix)('real song: edits only the chosen frames; cover, TXXX, COMM, dates and audio survive', () => {
    const src = new Uint8Array(readFileSync(FIX));
    const before = parseTag(src); const tb = readTags(src);
    expect(tb.cover).toBeTruthy();
    const changes = { title: 'כותרת חדשה (edited)', artist: 'New Artist', album: 'New Album', style: 'Gentle ballad, strings', instrumental: true, lyrics: '[Verse]\nשורה אחת\nline two' };
    const out = writeTag(src, editsForChanges(changes, tb));
    const after = parseTag(out); const ta = readTags(out);
    expect(ta).toMatchObject({ title: changes.title, artist: 'New Artist', albumArtist: tb.albumArtist === tb.artist ? 'New Artist' : tb.albumArtist, album: 'New Album', genre: changes.style, lyrics: changes.lyrics, year: tb.year, comment: tb.comment });
    expect(ta.txxx).toEqual({ ...tb.txxx, Style: changes.style, Instrumental: 'Yes' });
    const edited = new Set(['TIT2', 'TPE1', 'TPE2', 'TALB', 'TCON', 'USLT']);
    const key = (f) => f.id === 'TXXX' ? 'TXXX:' + readTxxx(f.data).desc : f.id;
    const untouched = (fs) => fs.filter((f) => !edited.has(f.id) && !['TXXX:Style', 'TXXX:Instrumental'].includes(key(f)));
    const ub = untouched(before.frames), ua = untouched(after.frames);
    expect(ua.map(key)).toEqual(ub.map(key));
    ua.forEach((f, i) => expect(Buffer.from(f.data).equals(Buffer.from(ub[i].data))).toBe(true)); // APIC etc. byte-identical
    expect(after.frames.map(key).sort()).toEqual(before.frames.map(key).sort());
    expect(Buffer.from(out.subarray(after.audioOffset)).equals(Buffer.from(src.subarray(before.audioOffset)))).toBe(true);
    // round trip: writing the original values back gives the original tag content
    const back = writeTag(out, editsForChanges({ title: tb.title, artist: tb.artist, album: tb.album, style: tb.genre, instrumental: tb.txxx.Instrumental === 'Yes', lyrics: tb.lyrics }, ta));
    expect(readTags(back)).toEqual(tb);
  });
});
