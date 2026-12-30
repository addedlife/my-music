import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import {
  createMusicManApiHandler,
  hashEmail,
  sanitizeTrackForListener,
  sanitizePlayerStatePayload,
  signAudioParams,
  verifyAudioParams,
  isOriginAllowed,
} from '../../backend/functions/musicmanApi.mjs';

function makeMockDb() {
  const store = new Map();
  let autoId = 1;
  function keyOf(path) { return path.join('/'); }
  function docRef(path) {
    const k = keyOf(path);
    return {
      id: path[path.length - 1],
      async get() {
        const val = store.get(k);
        return { exists: val !== undefined, id: path[path.length - 1], data: () => (val ? structuredClone(val) : undefined) };
      },
      async set(data) { store.set(k, structuredClone(data)); },
      async delete() { store.delete(k); },
      collection(sub) { return colRef([...path, sub]); },
    };
  }
  function colRef(path) {
    const prefix = keyOf(path) + '/';
    return {
      doc(id) { return docRef([...path, id]); },
      async add(data) {
        const id = 'auto_' + (autoId++);
        await docRef([...path, id]).set(data);
        return { id };
      },
      async get() {
        const docs = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
            const id = k.slice(prefix.length);
            docs.push({ id, data: () => structuredClone(v) });
          }
        }
        return { docs };
      },
    };
  }
  return {
    store,
    collection: (name) => colRef([name]),
    async runTransaction(fn) {
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, data) => ref.set(data),
        delete: (ref) => ref.delete(),
      };
      return fn(tx);
    },
  };
}

async function invoke(handler, { method = 'GET', path = '/', headers = {}, body = undefined } = {}) {
  const resHeaders = {};
  let statusCode = 200;
  const chunks = [];
  const res = {
    status(c) { statusCode = c; return res; },
    setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
    write(chunk) { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); return true; },
    on() {},
    once() {},
    emit() {},
    end(chunk) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      if (res._resolve) res._resolve();
    },
  };
  const done = new Promise((resolve) => { res._resolve = resolve; });
  await handler({ method, path, headers, body }, res);
  await done;
  const raw = Buffer.concat(chunks);
  let json = null;
  try { json = JSON.parse(raw.toString('utf8')); } catch {}
  return { status: statusCode, headers: resHeaders, raw, json };
}

describe('musicmanApi hardened backend', () => {
  let db;
  let tokens;
  let revokedUids;
  let auth;
  let drive;
  let nowMs;
  let handler;

  beforeEach(() => {
    db = makeMockDb();
    nowMs = 1_760_000_000_000;
    revokedUids = new Set();
    tokens = {
      'tok-owner': { uid: 'uid-owner', email: 'ydanziger20@gmail.com', email_verified: true, name: 'Owner', firebase: { sign_in_provider: 'google.com' } },
      'tok-bob': { uid: 'uid-bob', email: 'bob@example.com', email_verified: true, name: 'Bob Listener', firebase: { sign_in_provider: 'google.com' } },
      'tok-unverified': { uid: 'uid-unv', email: 'unv@example.com', email_verified: false, name: 'Unv', firebase: { sign_in_provider: 'password' } },
      'tok-apple': { uid: 'uid-apple', email: 'apple@example.com', email_verified: true, firebase: { sign_in_provider: 'apple.com' } },
    };
    auth = {
      async verifyIdToken(tok) {
        const d = tokens[tok];
        if (!d || revokedUids.has(d.uid)) throw new Error('revoked or invalid');
        return d;
      },
      revokeRefreshTokens: vi.fn(async (uid) => { revokedUids.add(uid); }),
    };
    drive = {
      mintOwnerAccessToken: vi.fn(async () => ({ access_token: 'owner-drive-secret', expires_in: 3600 })),
      loadLibraryManifest: vi.fn(async () => ({
        tracks: [
          {
            fileId: 'song-1',
            title: 'Horeini',
            artist: 'Rigshei Lev',
            durationSec: 210,
            sunoId: 'suno-secret-123',
            sunoUrl: 'https://suno.com/song/suno-secret-123',
            driveUrl: 'https://drive.google.com/file/d/song-1',
            ownerNotes: 'private studio note',
          },
          { fileId: 'song-deleted', title: 'Deleted Song' },
        ],
        deleted: [{ fileId: 'song-deleted' }],
      })),
      openAudioStream: vi.fn(async (fileId, { range } = {}) => ({
        status: range ? 206 : 200,
        contentType: 'audio/mpeg',
        contentLength: 5,
        contentRange: range ? 'bytes 0-4/100' : undefined,
        stream: Readable.from([Buffer.from('AUDIO')]),
      })),
    };
    handler = createMusicManApiHandler({
      auth,
      db,
      drive,
      hmacSecret: 'test-hmac-secret-32-bytes-minimum',
      emulator: false,
      now: () => nowMs,
      baseUrl: 'https://api.example.com/musicmanApi',
    });
  });

  it('enforces strict production CORS (rejects evil origins and localhost outside emulator)', async () => {
    expect(isOriginAllowed('https://addedlife.github.io', { emulator: false })).toBe(true);
    expect(isOriginAllowed('https://onetaskonly-app.web.app', { emulator: false })).toBe(true);
    expect(isOriginAllowed('http://localhost:5173', { emulator: false })).toBe(false);
    expect(isOriginAllowed('http://localhost:5173', { emulator: true })).toBe(true);
    const bad = await invoke(handler, { path: '/auth-config', headers: { origin: 'https://evil.example' } });
    expect(bad.status).toBe(403);
  });

  it('bootstraps owner as active admin and new non-invited user as pending', async () => {
    const ownerRes = await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-owner' } });
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.json.user.role).toBe('admin');
    expect(ownerRes.json.user.status).toBe('active');
    expect(ownerRes.json.permissions.isAdmin).toBe(true);

    const bobRes = await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-bob' } });
    expect(bobRes.status).toBe(200);
    expect(bobRes.json.user.status).toBe('pending');
    expect(bobRes.json.permissions.isAdmin).toBe(false);

    // Pending user cannot read library
    const lib = await invoke(handler, { path: '/library/index', headers: { authorization: 'Bearer tok-bob' } });
    expect(lib.status).toBe(403);
    expect(lib.json.code).toBe('pending');
  });

  it('blocks unverified email accounts from active access and invite claiming', async () => {
    await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-owner' } });
    await invoke(handler, {
      method: 'POST',
      path: '/admin/invite',
      headers: { authorization: 'Bearer tok-owner' },
      body: { email: 'unv@example.com', role: 'listener' },
    });
    const unv = await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-unverified' } });
    expect(unv.json.user.status).toBe('unverified');
    const lib = await invoke(handler, { path: '/library/index', headers: { authorization: 'Bearer tok-unverified' } });
    expect(lib.status).toBe(403);
    expect(lib.json.code).toBe('email_unverified');
  });

  it('claims invite transactionally, strips owner-only fields for listeners, and blocks admin endpoints', async () => {
    await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-owner' } });
    const inv = await invoke(handler, {
      method: 'POST',
      path: '/admin/invite',
      headers: { authorization: 'Bearer tok-owner' },
      body: { email: 'BOB@Example.com ', role: 'listener' },
    });
    expect(inv.status).toBe(200);

    const bob = await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-bob' } });
    expect(bob.json.user.status).toBe('active');
    expect(bob.json.user.role).toBe('listener');

    // Library index strips Suno/Drive/owner fields for listener, excludes tombstoned tracks
    const libListener = await invoke(handler, { path: '/library/index', headers: { authorization: 'Bearer tok-bob' } });
    expect(libListener.status).toBe(200);
    expect(libListener.json.tracks).toHaveLength(1);
    expect(libListener.json.tracks[0].title).toBe('Horeini');
    expect(libListener.json.tracks[0].sunoId).toBeUndefined();
    expect(libListener.json.tracks[0].sunoUrl).toBeUndefined();
    expect(libListener.json.tracks[0].driveUrl).toBeUndefined();
    expect(libListener.json.tracks[0].ownerNotes).toBeUndefined();

    // Admin still gets full fields
    const libAdmin = await invoke(handler, { path: '/library/index', headers: { authorization: 'Bearer tok-owner' } });
    expect(libAdmin.json.tracks[0].sunoId).toBe('suno-secret-123');

    // Listener gets 403 on admin drive token and admin user management
    const driveTok = await invoke(handler, { method: 'POST', path: '/admin/drive-token', headers: { authorization: 'Bearer tok-bob' } });
    expect(driveTok.status).toBe(403);
    const adminUsers = await invoke(handler, { path: '/admin/users', headers: { authorization: 'Bearer tok-bob' } });
    expect(adminUsers.status).toBe(403);
  });

  it('issues short-lived HMAC signed playback URLs, enforces manifest allowlist (no IDOR), and streams Range audio', async () => {
    await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-owner' } });
    await invoke(handler, { method: 'POST', path: '/admin/invite', headers: { authorization: 'Bearer tok-owner' }, body: { email: 'bob@example.com' } });
    await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-bob' } });

    // Arbitrary Drive file ID outside manifest is rejected (IDOR protection)
    const idor = await invoke(handler, { method: 'POST', path: '/library/audio/secret-tax-return-id/sign', headers: { authorization: 'Bearer tok-bob' } });
    expect(idor.status).toBe(404);

    // Valid track signs cleanly without Firebase token
    const signed = await invoke(handler, { method: 'POST', path: '/library/audio/song-1/sign', headers: { authorization: 'Bearer tok-bob' } });
    expect(signed.status).toBe(200);
    expect(signed.json.url).toContain('/library/audio/song-1?');
    expect(signed.json.url).not.toContain('tok-bob');

    const u = new URL(signed.json.url);
    const streamRes = await invoke(handler, {
      path: u.pathname.replace('/musicmanApi', '') + u.search,
      headers: { range: 'bytes=0-4' },
    });
    expect(streamRes.status).toBe(206);
    expect(streamRes.raw.toString('utf8')).toBe('AUDIO');
    expect(streamRes.headers['content-range']).toBe('bytes 0-4/100');

    // Tampered signature rejected
    const badSig = await invoke(handler, {
      path: u.pathname.replace('/musicmanApi', '') + u.search.replace(/sig=[^&]+/, 'sig=tampered'),
    });
    expect(badSig.status).toBe(403);

    // Expired signature rejected
    nowMs += 15 * 60 * 1000;
    const expRes = await invoke(handler, { path: u.pathname.replace('/musicmanApi', '') + u.search });
    expect(expRes.status).toBe(403);
  });

  it('enforces strict playerState allowlist and blocks mmHooks/upmasterJobs', async () => {
    await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-owner' } });
    await invoke(handler, { method: 'POST', path: '/admin/invite', headers: { authorization: 'Bearer tok-owner' }, body: { email: 'bob@example.com' } });
    await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-bob' } });

    const bad = await invoke(handler, {
      method: 'PUT',
      path: '/me/state',
      headers: { authorization: 'Bearer tok-bob' },
      body: { schema: 1, tracks: {}, playlists: {}, recentHistory: [], updatedAt: 1, mmHooks: { url: 'evil' } },
    });
    expect(bad.status).toBe(400);

    const good = await invoke(handler, {
      method: 'PUT',
      path: '/me/state',
      headers: { authorization: 'Bearer tok-bob' },
      body: { schema: 1, tracks: { 'song-1': { rating: 5 } }, playlists: {}, recentHistory: ['song-1'], updatedAt: 123 },
    });
    expect(good.status).toBe(200);

    const readBack = await invoke(handler, { path: '/me/state', headers: { authorization: 'Bearer tok-bob' } });
    expect(readBack.json.state.tracks['song-1'].rating).toBe(5);
  });

  it('revokes access immediately, prevents owner self-lockout, and never auto-reactivates revoked users', async () => {
    await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-owner' } });
    await invoke(handler, { method: 'POST', path: '/admin/invite', headers: { authorization: 'Bearer tok-owner' }, body: { email: 'bob@example.com' } });
    await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-bob' } });

    // Owner cannot revoke self
    const selfRev = await invoke(handler, { method: 'POST', path: '/admin/users/uid-owner/revoke', headers: { authorization: 'Bearer tok-owner' } });
    expect(selfRev.status).toBe(400);

    // Revoke Bob
    const rev = await invoke(handler, { method: 'POST', path: '/admin/users/uid-bob/revoke', headers: { authorization: 'Bearer tok-owner' } });
    expect(rev.status).toBe(200);
    expect(auth.revokeRefreshTokens).toHaveBeenCalledWith('uid-bob');

    // Even if a fresh token were minted for Bob and a new invite existed, bootstrap must keep Bob revoked!
    revokedUids.delete('uid-bob');
    await invoke(handler, { method: 'POST', path: '/admin/invite', headers: { authorization: 'Bearer tok-owner' }, body: { email: 'bob@example.com' } });
    const reBoot = await invoke(handler, { method: 'POST', path: '/session/bootstrap', headers: { authorization: 'Bearer tok-bob' } });
    expect(reBoot.json.user.status).toBe('revoked');

    // Audit log recorded actions
    const adminData = await invoke(handler, { path: '/admin/users', headers: { authorization: 'Bearer tok-owner' } });
    expect(adminData.json.audit.some((a) => a.action === 'user_revoke' && a.targetUid === 'uid-bob')).toBe(true);
  });

  it('captures Apple first-login displayName when decoded token omits name', async () => {
    const res = await invoke(handler, {
      method: 'POST',
      path: '/session/bootstrap',
      headers: { authorization: 'Bearer tok-apple' },
      body: { displayName: 'Apple User' },
    });
    expect(res.status).toBe(200);
    expect(res.json.user.displayName).toBe('Apple User');
    expect(res.json.user.provider).toBe('apple.com');
  });

  it('helper sanity checks', () => {
    expect(sanitizeTrackForListener({ fileId: 'a', title: 'T', sunoId: 'x', driveUrl: 'y' })).toEqual({ fileId: 'a', title: 'T' });
    expect(sanitizePlayerStatePayload({ schema: 1, upmasterJobs: [] }).error).toContain('Disallowed');
    const exp = Math.floor(Date.now() / 1000) + 60;
    const sig = signAudioParams({ fileId: 'f1', uid: 'u1', exp, secret: 's' });
    expect(verifyAudioParams({ fileId: 'f1', uid: 'u1', exp, sig, secret: 's' })).toBe(true);
    expect(verifyAudioParams({ fileId: 'f2', uid: 'u1', exp, sig, secret: 's' })).toBe(false);
    expect(hashEmail('A@B.com')).toBe(hashEmail(' a@b.com '));
  });

  it('hands a Shamash owner over to the library owner account only', async () => {
    const call = (t) => invoke(handler, { method: 'POST', path: '/session/handoff', headers: t ? { authorization: 'Bearer ' + t } : {} });
    auth.createCustomToken = vi.fn(async (uid) => 'custom-' + uid);
    auth.getUserByEmail = vi.fn(async () => ({ uid: 'uid-lib', emailVerified: true }));
    drive.ownerEmail = async () => 'weremarried15years@gmail.com';
    expect((await call()).status).toBe(401);
    await db.collection('musicman_users').doc('uid-bob').set({ uid: 'uid-bob', role: 'admin', status: 'active' });
    expect((await call('tok-bob')).status).toBe(403);
    expect((await invoke(handler, { method: 'POST', path: '/admin/drive-token', headers: { authorization: 'Bearer tok-bob' } })).status).toBe(403);
    tokens['tok-unv2'] = { ...tokens['tok-owner'], email_verified: false };
    expect((await call('tok-unv2')).status).toBe(403);
    expect(auth.createCustomToken).not.toHaveBeenCalled();
    expect((await call('tok-owner')).json.customToken).toBe('custom-uid-owner');
    await db.collection('musicman_users').doc('uid-lib').set({ uid: 'uid-lib', role: 'admin', status: 'active' });
    expect((await call('tok-owner')).json.customToken).toBe('custom-uid-lib');
    await db.collection('musicman_users').doc('uid-owner').set({ uid: 'uid-owner', role: 'admin', status: 'revoked' });
    expect((await call('tok-owner')).status).toBe(403);
  });
});
