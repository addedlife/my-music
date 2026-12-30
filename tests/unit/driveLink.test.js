import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { createDriveLink, LINK_SCOPES } from '../../backend/functions/driveLink.mjs';

function setup({ email = 'owner@x.com', scope = LINK_SCOPES.join(' '), expiresAt = 2000 } = {}) {
  const docs = { link: { stateHash: createHash('sha256').update('s').digest('hex'), expiresAt }, webClient: { clientId: 'c', clientSecret: 'k' }, session: { email: 'owner@x.com' } };
  const db = { collection: () => ({ doc: (id) => ({ get: async () => ({ exists: !!docs[id], data: () => docs[id] }), set: async (v) => { docs[id] = v; }, delete: async () => { delete docs[id]; } }) }) };
  const fetchFn = async (url) => ({ ok: true, json: async () => (url.includes('userinfo') ? { email } : { refresh_token: 'r', access_token: 'a', scope }) });
  const h = createDriveLink({ db, fetchFn, now: () => 1000 });
  const call = async (p, q) => { const r = { h: {}, status(c) { this.c = c; }, setHeader(k, v) { this.h[k] = v; }, end() {} }; r.handled = await h(p, q, r); return r; };
  return { docs, call };
}
describe('drive link', () => {
  it('ignores other paths', async () => { expect((await setup().call('/oauth/x', {})).handled).toBe(false); });
  it('needs a live one-time link', async () => {
    expect((await setup().call('/oauth/start', { state: 'no' })).c).toBe(403);
    expect((await setup({ expiresAt: 500 }).call('/oauth/start', { state: 's' })).c).toBe(403);
    expect((await setup().call('/oauth/start', { state: 's' })).h.Location).toContain('access_type=offline');
  });
  it('stores the grant once', async () => {
    const { docs, call } = setup();
    expect((await call('/oauth/callback', { state: 's', code: 'z' })).c).toBe(200);
    expect(docs.webGrant.refreshToken).toBe('r');
    expect((await call('/oauth/callback', { state: 's', code: 'z' })).c).toBe(403);
  });
  it('refuses another account or missing Drive access', async () => {
    for (const o of [{ email: 'other@x.com' }, { scope: LINK_SCOPES[3] }]) {
      const { docs, call } = setup(o);
      expect((await call('/oauth/callback', { state: 's', code: 'z' })).c).toBeGreaterThan(399);
      expect(docs.webGrant).toBeUndefined();
    }
  });
});
