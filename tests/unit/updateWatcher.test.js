import { describe, it, expect, beforeEach } from 'vitest';
import { isNewer, evaluateManifest, recordBootVersion, readJustUpdated, checkForUpdate, pendingUpdateInfo } from '../../src/update/updateWatcher.js';
import { APP_VERSION } from '../../src/version.js';
import { CHANGELOG, changelogFor } from '../../src/changelog.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

describe('version compare + manifest', () => {
  it('isNewer compares numbers, not strings', () => {
    expect(isNewer('2.10.0', '2.9.0')).toBe(true); expect(isNewer('2.2.0', '2.2.0')).toBe(false); expect(isNewer('2.1.9', '2.2.0')).toBe(false);
    expect(isNewer('3', '2.9.9')).toBe(true); expect(isNewer('', '1.0.0')).toBe(false); expect(isNewer(undefined, '1.0.0')).toBe(false);
  });
  it('evaluateManifest: available with notes, none when same/older, force when below the minimum safe version', () => {
    expect(evaluateManifest({ version: '2.3.0', notes: ['a', ' ', 7, 'b'] }, '2.2.0')).toEqual({ kind: 'available', info: { version: '2.3.0', buildTime: null, notes: ['a', 'b'] } });
    expect(evaluateManifest({ version: '2.2.0' }, '2.2.0').kind).toBe('none');
    expect(evaluateManifest({ version: '2.1.0' }, '2.2.0').kind).toBe('none');
    expect(evaluateManifest({ version: '2.3.0', minSafeVersion: '2.3.0' }, '2.2.0').kind).toBe('force');
    expect(evaluateManifest(null).kind).toBe('none');
  });
  it('the current version has a changelog entry with plain notes (it is what version.json publishes)', () => {
    expect(changelogFor(APP_VERSION)).not.toBeNull();
    expect(CHANGELOG[0].version).toBe(APP_VERSION);
    for (const e of CHANGELOG) { expect(e.notes.length).toBeGreaterThan(0); for (const n of e.notes) expect(n.length).toBeLessThan(260); }
  });
});

describe('just updated', () => {
  beforeEach(() => { globalThis.localStorage = mem(); });
  it('first launch records nothing; a launch on a different version marks "just updated"', () => {
    recordBootVersion('2.1.0'); expect(readJustUpdated('2.1.0')).toBeNull();
    recordBootVersion('2.2.0'); const j = readJustUpdated('2.2.0'); expect(j.from).toBe('2.1.0'); expect(j.version).toBe('2.2.0');
    recordBootVersion('2.2.0'); expect(readJustUpdated('2.2.0').from).toBe('2.1.0'); // reloading the same version keeps the note
  });
});

describe('checkForUpdate', () => {
  it('announces a newer version once, ignores a failing or older manifest', async () => {
    globalThis.window = { dispatchEvent: () => true, location: { reload() {} } }; globalThis.document = { baseURI: 'https://x.test/my-music/' };
    globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
    const mk = (body, ok = true) => async () => ({ ok, json: async () => body });
    expect(await checkForUpdate({ force: true, fetchImpl: mk({ version: '0.0.1' }) })).toMatchObject({ kind: 'none' });
    expect(pendingUpdateInfo()).toBeNull();
    expect(await checkForUpdate({ force: true, fetchImpl: mk({}, false) })).toBeNull();
    const r = await checkForUpdate({ force: true, fetchImpl: mk({ version: '99.0.0', notes: ['x'] }) });
    expect(r.kind).toBe('available'); expect(pendingUpdateInfo()).toMatchObject({ version: '99.0.0', notes: ['x'] });
  });
});
