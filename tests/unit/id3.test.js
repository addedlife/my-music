import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { parseHeader, findApic, extractArt, readFromBytes, unsync, parseApicBody } from '../../src/art/id3.js';

const A = (s) => [...s].map((c) => c.charCodeAt(0));
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 1, 2, 3, 0xff, 0xd9];
const PNG = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 9, 9, 9];
const ss = (n) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
const be = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

function frame(ver, id, body, flags = [0, 0]) {
  if (ver === 2) return [...A(id), (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255, ...body];
  return [...A(id), ...(ver === 4 ? ss(body.length) : be(body.length)), ...flags, ...body];
}
function tag(ver, frames, { flags = 0, padding = 64, pre = [] } = {}) {
  const body = [...pre, ...frames.flat(), ...new Array(padding).fill(0)];
  return new Uint8Array([...A('ID3'), ver, 0, flags, ...ss(body.length), ...body]);
}
const apic = (enc, mime, type, desc, img) => [enc, ...A(mime), 0, type, ...desc, ...img];

describe('ID3 APIC parser', () => {
  it('reads header sizes (syncsafe) and rejects non-tags', () => {
    const t = tag(3, [frame(3, 'TIT2', [0, 65])], { padding: 10 });
    expect(parseHeader(t)).toMatchObject({ version: 3, size: t.length - 10, total: t.length });
    expect(parseHeader(new Uint8Array(A('RIFF....WAVE')))).toBeNull();
    expect(parseHeader(new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0x80, 0]))).toBeNull(); // not syncsafe
  });
  it('finds an ISO-8859-1 JPEG cover in v2.3', () => {
    const t = tag(3, [frame(3, 'TIT2', [0, 65, 66]), frame(3, 'APIC', apic(0, 'image/jpeg', 3, [...A('Cover'), 0], JPEG))]);
    const p = findApic(t);
    expect(p.mime).toBe('image/jpeg'); expect(p.type).toBe(3); expect([...p.data]).toEqual(JPEG);
  });
  it('handles UTF-16 (with BOM) and UTF-16BE descriptions, UTF-8 too', () => {
    const d16 = [0xff, 0xfe, 67, 0, 111, 0, 118, 0, 0, 0];
    const d16be = [0, 67, 0, 111, 0, 0];
    for (const [enc, desc] of [[1, d16], [2, d16be], [3, [...A('Cövér').slice(0, 5), 0]], [1, [0xff, 0xfe, 0, 0]]]) {
      const t = tag(3, [frame(3, 'APIC', apic(enc, 'image/png', 3, desc, PNG))]);
      const p = findApic(t); expect(p && [...p.data]).toEqual(PNG); expect(p.mime).toBe('image/png');
    }
  });
  it('v2.4: syncsafe frame sizes, skips a footer-less tag with padding, prefers the front cover over other pictures', () => {
    const t = tag(4, [frame(4, 'APIC', apic(0, 'image/png', 4, [0], PNG)), frame(4, 'APIC', apic(0, 'image/jpeg', 3, [0], JPEG))]);
    expect(findApic(t).mime).toBe('image/jpeg');
  });
  it('v2.4: per-frame unsynchronisation + data length indicator', () => {
    const img = [0xff, 0xd8, 0xff, 0x00, 0xff, 0xe0, 1, 2, 3, 4, 5]; // contains FF 00 once unsynced -> FF 00 00
    const raw = apic(0, 'image/jpeg', 3, [0], img);
    const unsynced = []; for (let i = 0; i < raw.length; i++) { unsynced.push(raw[i]); if (raw[i] === 0xff && (raw[i + 1] === 0 || raw[i + 1] >= 0xe0)) unsynced.push(0); }
    const body = [...ss(raw.length), ...unsynced];
    const t = tag(4, [frame(4, 'APIC', body, [0, 0x03])]);
    expect([...findApic(t).data]).toEqual(img);
  });
  it('v2.3: whole-tag unsynchronisation', () => {
    const body = [...frame(3, 'APIC', apic(0, 'image/jpeg', 3, [0], [0xff, 0xd8, 0xff, 0xe0, 7, 7, 7]))];
    const us = []; for (let i = 0; i < body.length; i++) { us.push(body[i]); if (body[i] === 0xff && (body[i + 1] === 0 || body[i + 1] >= 0xe0)) us.push(0); }
    const t = new Uint8Array([...A('ID3'), 3, 0, 0x80, ...ss(us.length), ...us]);
    expect([...findApic(t).data]).toEqual([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7]);
    expect([...unsync(new Uint8Array([1, 0xff, 0, 2]))]).toEqual([1, 0xff, 2]);
  });
  it('v2.2 PIC frames and extended headers', () => {
    const pic = [0, ...A('PNG'), 3, 0, ...PNG];
    expect([...findApic(tag(2, [frame(2, 'PIC', pic)])).data]).toEqual(PNG);
    const ext = [...be(6), 0, 0, ...be(0)]; // v2.3 ext header: size 6 (+4), flags, padding size
    const t = tag(3, [frame(3, 'APIC', apic(0, 'image/png', 3, [0], PNG))], { flags: 0x40, pre: ext });
    expect([...findApic(t).data]).toEqual(PNG);
  });
  it('tolerates a wrong MIME string and returns null when there is no cover / no usable image', () => {
    expect(findApic(tag(3, [frame(3, 'APIC', apic(0, 'image/jpg', 3, [0], PNG))])).mime).toBe('image/png');
    expect(findApic(tag(3, [frame(3, 'TIT2', [0, 65])]))).toBeNull();
    expect(findApic(tag(3, [frame(3, 'APIC', apic(0, 'image/jpeg', 3, [0], [1, 2, 3, 4, 5, 6, 7, 8, 9]))]))).toBeNull();
    expect(findApic(tag(3, [frame(3, 'APIC', apic(0, 'image/jpeg', 3, [0], JPEG), [0, 0x80])]))).toBeNull(); // compressed frame: skipped
    expect(parseApicBody(new Uint8Array([0, 1]))).toBeNull();
  });
  it('does not run off the end of a truncated tag', () => {
    const t = tag(3, [frame(3, 'APIC', apic(0, 'image/jpeg', 3, [0], JPEG))]);
    expect(findApic(t.subarray(0, 30))).toBeNull();
  });
  it('extractArt reads a small tag in one request and a big one in two', async () => {
    const big = new Array(200000).fill(7);
    const small = tag(3, [frame(3, 'APIC', apic(0, 'image/jpeg', 3, [0], JPEG))]);
    const large = tag(3, [frame(3, 'TXXX', big), frame(3, 'APIC', apic(0, 'image/png', 3, [0], PNG))]);
    for (const [bytes, reads, mime] of [[small, 1, 'image/jpeg'], [large, 2, 'image/png']]) {
      const file = new Uint8Array(bytes.length + 5000).fill(0x55); file.set(bytes);
      let n = 0; const rd = readFromBytes(file);
      const p = await extractArt(async (s, e) => { n++; return rd(s, e); });
      expect(n).toBe(reads); expect(p.mime).toBe(mime);
    }
    expect(await extractArt(async () => new Uint8Array(0))).toBeNull();
    expect(await extractArt(readFromBytes(new Uint8Array(500000).fill(1)))).toBeNull();
  });
});

const SAMPLE = new URL('../../test-fixtures/art/sample-with-art.mp3', import.meta.url);
describe.skipIf(!existsSync(SAMPLE))('ID3 APIC parser on a real tagged MP3 (local fixture, never committed)', () => {
  it('extracts a valid JPEG cover from a real file with a full tag', async () => {
    const file = new Uint8Array(readFileSync(SAMPLE));
    const h = parseHeader(file);
    expect(h.version).toBe(3); expect(h.total).toBeGreaterThan(10000);
    const p = findApic(file.subarray(0, h.total));
    expect(p.mime).toBe('image/jpeg'); expect(p.type).toBe(3);
    expect(p.data[0]).toBe(0xff); expect(p.data[1]).toBe(0xd8);
    expect(p.data[p.data.length - 2]).toBe(0xff); expect(p.data[p.data.length - 1]).toBe(0xd9);
    expect(p.data.length).toBeGreaterThan(5000);
  });
  it('extractArt only touches the tag, never the audio', async () => {
    const file = new Uint8Array(readFileSync(SAMPLE)); const h = parseHeader(file);
    let maxEnd = 0; const rd = readFromBytes(file);
    const p = await extractArt(async (s, e) => { maxEnd = Math.max(maxEnd, Math.min(e + 1, file.length)); return rd(s, e); });
    expect(p).not.toBeNull();
    expect(maxEnd).toBeLessThanOrEqual(Math.max(h.total, 131072));
    expect(maxEnd).toBeLessThan(file.length / 10);
  });
});
