import { describe, it, expect, vi, afterEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { GoogleDriveAdapter } from '../../src/drive/googleDriveAdapter.js';
import { extractArt } from '../../src/art/id3.js';

function adapter() { const a = new GoogleDriveAdapter({ clientId: 'x', folderId: 'y' }); a.token = 't'; a.tokenExpiry = Date.now() + 3600e3; return a; }
const body = new Uint8Array(1000).map((_, i) => i % 251);
afterEach(() => vi.unstubAllGlobals());

describe('Drive Range reads (fetchRange)', () => {
  it('sends the Range header with the bearer token and returns the 206 slice', async () => {
    const seen = [];
    vi.stubGlobal('fetch', async (url, o) => { seen.push([String(url), o.headers]); return new Response(body.slice(10, 20), { status: 206 }); });
    const out = await adapter().fetchRange('FILEID', 10, 19);
    expect([...out]).toEqual([...body.slice(10, 20)]);
    expect(seen[0][0]).toContain('/files/FILEID?alt=media');
    expect(seen[0][1].Range).toBe('bytes=10-19'); expect(seen[0][1].Authorization).toBe('Bearer t');
  });
  it('copes with a server that ignores Range (200 + whole file): keeps only the asked bytes', async () => {
    vi.stubGlobal('fetch', async () => new Response(body, { status: 200 }));
    expect([...(await adapter().fetchRange('F', 5, 14))]).toEqual([...body.slice(5, 15)]);
  });
  it('a range past the end of the file is just empty', async () => {
    vi.stubGlobal('fetch', async () => new Response('Requested range not satisfiable', { status: 416 }));
    expect((await adapter().fetchRange('F', 5000, 6000)).length).toBe(0);
  });
});

const SAMPLE = new URL('../../test-fixtures/art/sample-with-art.mp3', import.meta.url);
describe.skipIf(!existsSync(SAMPLE))('cover extraction through the Drive adapter (real tagged file, served by a fake Drive)', () => {
  it('finds the cover with one Range request and never asks for audio beyond the tag', async () => {
    const file = new Uint8Array(readFileSync(SAMPLE)); const ranges = [];
    vi.stubGlobal('fetch', async (_u, o) => { const m = /bytes=(\d+)-(\d+)/.exec(o.headers.Range); const s = +m[1], e = Math.min(+m[2], file.length - 1); ranges.push([s, e]); return new Response(file.slice(s, e + 1), { status: 206 }); });
    const a = adapter();
    const art = await extractArt((s, e) => a.fetchRange('F', s, e));
    expect(art.mime).toBe('image/jpeg'); expect(art.data[0]).toBe(0xff);
    expect(ranges).toEqual([[0, 131071]]);
  });
});
