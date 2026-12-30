import crypto from 'node:crypto';
import { Readable } from 'node:stream';

export const DEFAULT_OWNER_EMAILS = [
  'ydanziger20@gmail.com',
  'weremarried15years@gmail.com',
  'zackpurelooker@gmail.com',
  'rabbidanziger@hocsouthbend.com',
];

// Same list as isAdmin() in Shamash's firestore.rules.
export const SHAMASH_OWNER_EMAILS = ['rabbidanziger@hocsouthbend.com', 'ydanziger20@gmail.com'];

export const PROD_ORIGINS = new Set([
  'https://addedlife.github.io',
  'https://onetaskonly-app.web.app',
  'https://onetaskonly-app.firebaseapp.com',
]);

// Explicit listener-safe track field whitelist (strips Suno IDs/URLs, Drive links, owner notes, upmaster metadata).
export const LISTENER_TRACK_FIELDS = [
  'fileId', 'title', 'artist', 'album', 'filename', 'durationSec', 'durationText',
  'size', 'mimeType', 'model', 'archive', 'style', 'styles', 'lyrics', 'tags',
  'instrumental', 'artId', 'createdAt', 'uploadedAt', 'addedAt', 'modifiedTime',
  'mmRating', 'mmLiked',
];

export const ALLOWED_STATE_KEYS = new Set(['schema', 'tracks', 'playlists', 'recentHistory', 'updatedAt']);
export const HISTORY_CAP = 500;
export const AUDIO_SIGN_TTL_SEC = 10 * 60; // 10 minutes

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function hashEmail(email) {
  return crypto.createHash('sha256').update(normalizeEmail(email)).digest('hex');
}

export function isValidEmail(email) {
  const e = normalizeEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254;
}

export function isOriginAllowed(origin, { emulator = false, extraOrigins = [] } = {}) {
  if (!origin) return false;
  if (PROD_ORIGINS.has(origin) || extraOrigins.includes(origin)) return true;
  if (emulator && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  return false;
}

export function sanitizeTrackForListener(track) {
  if (!track || typeof track !== 'object') return null;
  const out = {};
  for (const k of LISTENER_TRACK_FIELDS) {
    if (track[k] !== undefined) out[k] = track[k];
  }
  return out;
}

export function sanitizePlayerStatePayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'State payload must be a JSON object' };
  }
  for (const k of Object.keys(body)) {
    if (!ALLOWED_STATE_KEYS.has(k)) {
      return { error: 'Disallowed state field: ' + k };
    }
  }
  const tracks = body.tracks && typeof body.tracks === 'object' && !Array.isArray(body.tracks) ? body.tracks : {};
  const playlists = body.playlists && typeof body.playlists === 'object' && !Array.isArray(body.playlists) ? body.playlists : {};
  const rawHist = Array.isArray(body.recentHistory) ? body.recentHistory : [];
  const recentHistory = rawHist.slice(0, HISTORY_CAP);
  return {
    data: {
      schema: Number.isInteger(body.schema) ? body.schema : 1,
      tracks,
      playlists,
      recentHistory,
      updatedAt: Number.isFinite(Number(body.updatedAt)) ? Number(body.updatedAt) : Date.now(),
    },
  };
}

export function signAudioParams({ fileId, uid, exp, secret }) {
  const payload = `${fileId}|${uid}|${exp}`;
  return crypto.createHmac('sha256', String(secret)).update(payload).digest('base64url');
}

export function verifyAudioParams({ fileId, uid, exp, sig, secret, nowMs = Date.now() }) {
  if (!fileId || !uid || !exp || !sig || !secret) return false;
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum * 1000 <= nowMs) return false;
  const expected = signAudioParams({ fileId, uid, exp: expNum, secret });
  const a = Buffer.from(String(sig));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sendJson(res, status, body) {
  res.status(status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function bearerToken(req) {
  const h = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || '');
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : '';
}

function parsePath(req) {
  const raw = String(req.path || req.url || '/');
  const qIdx = raw.indexOf('?');
  const p = (qIdx >= 0 ? raw.slice(0, qIdx) : raw).replace(/\/+$/, '') || '/';
  const query = req.query || Object.fromEntries(new URLSearchParams(qIdx >= 0 ? raw.slice(qIdx + 1) : ''));
  return { path: p, query };
}

/**
 * Factory for the MusicMan multi-user Cloud Function v2 handler.
 * Dependencies are injected so every security invariant is unit-testable without live GCP.
 */
export function createMusicManApiHandler({
  auth,
  db,
  drive,
  hmacSecret,
  ownerEmails = DEFAULT_OWNER_EMAILS,
  emulator = process.env.FUNCTIONS_EMULATOR === 'true',
  extraOrigins = [],
  now = () => Date.now(),
  baseUrl = '',
} = {}) {
  const ownerSet = new Set(ownerEmails.map(normalizeEmail));
  let manifestCache = { at: 0, tracks: [], fileIds: new Set(), deleted: [] };

  async function getSettings() {
    const snap = await db.collection('musicman_config').doc('settings').get();
    const d = (snap && snap.exists && snap.data()) || {};
    return {
      allowListenerMp3Download: !!d.allowListenerMp3Download,
      allowListenerShare: !!d.allowListenerShare,
      appleSignInEnabled: !!d.appleSignInEnabled,
    };
  }

  async function writeAudit({ actorUid, actorEmail, action, targetUid = '', targetEmail = '', details = {} }) {
    try {
      await db.collection('musicman_audit_log').add({
        at: now(),
        actorUid,
        actorEmail,
        action,
        targetUid,
        targetEmail,
        details,
      });
    } catch {}
  }

  async function checkRateLimit(key, limit, windowMs) {
    if (!db || !db.runTransaction) return true;
    const ref = db.collection('musicman_rate_limits').doc(key);
    const t = now();
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap && snap.exists ? snap.data() : null;
      if (!cur || !cur.windowStart || t - cur.windowStart >= windowMs) {
        tx.set(ref, { count: 1, windowStart: t, updatedAt: t });
        return true;
      }
      if (cur.count >= limit) return false;
      tx.set(ref, { count: cur.count + 1, windowStart: cur.windowStart, updatedAt: t });
      return true;
    });
  }

  async function getManifest({ force = false } = {}) {
    const t = now();
    if (!force && manifestCache.at && t - manifestCache.at < 60_000 && manifestCache.tracks.length) {
      return manifestCache;
    }
    const { tracks = [], deleted = [] } = await drive.loadLibraryManifest();
    const deletedSet = new Set(deleted.map((d) => (typeof d === 'string' ? d : d && d.fileId)).filter(Boolean));
    const live = tracks.filter((tr) => tr && tr.fileId && !deletedSet.has(tr.fileId));
    manifestCache = {
      at: t,
      tracks: live,
      deleted,
      fileIds: new Set(live.map((tr) => tr.fileId)),
    };
    return manifestCache;
  }

  async function authenticate(req) {
    const token = bearerToken(req);
    if (!token) return { error: 401, message: 'Sign in required' };
    try {
      const decoded = await auth.verifyIdToken(token, true);
      return { decoded };
    } catch (e) {
      return { error: 401, message: 'Session expired or revoked' };
    }
  }

  async function requireActiveUser(req, { adminOnly = false } = {}) {
    const resAuth = await authenticate(req);
    if (resAuth.error) return resAuth;
    const { decoded } = resAuth;
    if (!decoded.email_verified) {
      return { error: 403, code: 'email_unverified', message: 'Please verify your email address first' };
    }
    const snap = await db.collection('musicman_users').doc(decoded.uid).get();
    if (!snap || !snap.exists) {
      return { error: 403, code: 'pending', message: 'Account not initialized' };
    }
    const user = snap.data();
    if (user.status !== 'active') {
      return { error: 403, code: user.status || 'pending', message: user.status === 'revoked' ? 'Access revoked' : 'Access pending admin approval' };
    }
    if (adminOnly && user.role !== 'admin') {
      return { error: 403, code: 'forbidden', message: 'Admin access required' };
    }
    return { decoded, user };
  }

  return async function handleRequest(req, res) {
    const origin = req.headers && (req.headers.origin || req.headers.Origin);
    if (origin && isOriginAllowed(origin, { emulator, extraOrigins })) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, Content-Type');
    } else if (origin) {
      return sendJson(res, 403, { ok: false, error: 'Origin not allowed' });
    }

    if (req.method === 'OPTIONS') {
      res.status(204);
      res.end();
      return;
    }

    const { path, query } = parsePath(req);
    const method = String(req.method || 'GET').toUpperCase();

    try {
      // 1. Public health + enabled auth providers
      if (method === 'GET' && path === '/auth-config') {
        const settings = await getSettings();
        return sendJson(res, 200, {
          ok: true,
          providers: { google: true, email: true, apple: settings.appleSignInEnabled },
        });
      }

      // 2. Transactional session bootstrap & invite claim
      if (method === 'POST' && path === '/session/bootstrap') {
        const resAuth = await authenticate(req);
        if (resAuth.error) return sendJson(res, resAuth.error, { ok: false, error: resAuth.message });
        const { decoded } = resAuth;
        const allowed = await checkRateLimit('bootstrap_' + decoded.uid, 30, 60_000);
        if (!allowed) return sendJson(res, 429, { ok: false, error: 'Too many requests' });

        const email = normalizeEmail(decoded.email);
        const emailVerified = !!decoded.email_verified;
        const signInProvider = (decoded.firebase && decoded.firebase.sign_in_provider) || 'unknown';
        const bodyName = req.body && typeof req.body.displayName === 'string' ? req.body.displayName.trim().slice(0, 120) : '';
        const incomingName = decoded.name || bodyName || '';
        const t = now();
        const userRef = db.collection('musicman_users').doc(decoded.uid);
        const inviteRef = email ? db.collection('musicman_invites').doc(hashEmail(email)) : null;

        const userRecord = await db.runTransaction(async (tx) => {
          const userSnap = await tx.get(userRef);
          const existing = userSnap && userSnap.exists ? userSnap.data() : null;
          const provider = signInProvider === 'custom' && existing && existing.provider ? existing.provider : signInProvider;

          // Never auto-reactivate a revoked user!
          if (existing && existing.status === 'revoked') {
            const updated = { ...existing, lastSeenAt: t };
            tx.set(userRef, updated);
            return updated;
          }

          let role = existing ? existing.role : 'listener';
          let status = existing ? existing.status : 'pending';
          let invitedBy = existing ? (existing.invitedBy || '') : '';

          if (emailVerified && ownerSet.has(email)) {
            role = 'admin';
            status = 'active';
            invitedBy = invitedBy || 'owner-bootstrap';
          } else if (emailVerified && status !== 'active' && inviteRef) {
            const invSnap = await tx.get(inviteRef);
            if (invSnap && invSnap.exists) {
              const inv = invSnap.data();
              const notExpired = !inv.expiresAt || Number(inv.expiresAt) > t;
              if (!inv.claimedByUid && notExpired) {
                role = inv.role === 'admin' ? 'admin' : 'listener';
                status = 'active';
                invitedBy = inv.invitedBy || 'admin';
                tx.set(inviteRef, { ...inv, claimedByUid: decoded.uid, claimedAt: t });
              }
            }
          }

          const record = {
            uid: decoded.uid,
            email,
            emailVerified,
            displayName: (existing && existing.displayName) || incomingName || email.split('@')[0] || 'User',
            photoURL: decoded.picture || (existing && existing.photoURL) || '',
            provider,
            role,
            status: emailVerified ? status : 'unverified',
            invitedBy,
            createdAt: (existing && existing.createdAt) || t,
            updatedAt: t,
            lastSeenAt: t,
          };
          tx.set(userRef, record);
          return record;
        });

        const settings = await getSettings();
        const isAdmin = userRecord.status === 'active' && userRecord.role === 'admin';
        return sendJson(res, 200, {
          ok: true,
          user: {
            uid: userRecord.uid,
            email: userRecord.email,
            emailVerified: userRecord.emailVerified,
            displayName: userRecord.displayName,
            role: userRecord.role,
            status: userRecord.status,
            provider: userRecord.provider,
          },
          permissions: {
            isAdmin,
            allowMp3Download: isAdmin || settings.allowListenerMp3Download,
            allowShare: isAdmin || settings.allowListenerShare,
          },
          providers: { google: true, email: true, apple: settings.appleSignInEnabled },
        });
      }

      // 2b. Shamash hands its signed-in owner over to the MusicMan frame inside it.
      if (method === 'POST' && path === '/session/handoff') {
        const resAuth = await authenticate(req);
        if (resAuth.error) return sendJson(res, resAuth.error, { ok: false, error: resAuth.message });
        const { decoded } = resAuth;
        const email = normalizeEmail(decoded.email);
        if (!decoded.email_verified || decoded.relay_device || !SHAMASH_OWNER_EMAILS.includes(email) || !ownerSet.has(email)) {
          return sendJson(res, 403, { ok: false, code: 'forbidden', error: 'Owner access required' });
        }
        if (!(await checkRateLimit('handoff_' + decoded.uid, 20, 60_000))) return sendJson(res, 429, { ok: false, error: 'Too many requests' });
        const record = async (uid) => { const s = await db.collection('musicman_users').doc(uid).get(); return s && s.exists ? s.data() : null; };
        const own = await record(decoded.uid);
        if (own && own.status === 'revoked') return sendJson(res, 403, { ok: false, code: 'revoked', error: 'Access revoked' });
        // Land in the same account the owner uses on its own: the one that owns the Drive library.
        let targetUid = decoded.uid;
        let targetEmail = email;
        if (!own && drive.ownerEmail && auth.getUserByEmail) {
          try {
            const libEmail = normalizeEmail(await drive.ownerEmail());
            if (libEmail && libEmail !== email && ownerSet.has(libEmail)) {
              const lib = await auth.getUserByEmail(libEmail);
              const rec = lib && !lib.disabled && lib.emailVerified ? await record(lib.uid) : null;
              if (rec && rec.status === 'active' && rec.role === 'admin') { targetUid = lib.uid; targetEmail = libEmail; }
            }
          } catch {}
        }
        const customToken = await auth.createCustomToken(targetUid);
        await writeAudit({ actorUid: decoded.uid, actorEmail: email, action: 'shamash_handoff', targetUid, targetEmail });
        return sendJson(res, 200, { ok: true, customToken });
      }

      // 3. Read-only library index (strict field whitelist for listeners)
      if (method === 'GET' && path === '/library/index') {
        const check = await requireActiveUser(req);
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const manifest = await getManifest({ force: query.fresh === '1' });
        const tracks = check.user.role === 'admin'
          ? manifest.tracks
          : manifest.tracks.map(sanitizeTrackForListener).filter(Boolean);
        return sendJson(res, 200, {
          ok: true,
          updatedAt: manifest.at,
          tracks,
        });
      }

      // 4. Short-lived HMAC-SHA256 signed playback URL (for iOS Safari native Range <audio>)
      const signMatch = /^\/library\/audio\/([^/]+)\/sign$/.exec(path);
      if (method === 'POST' && signMatch) {
        const check = await requireActiveUser(req);
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const fileId = decodeURIComponent(signMatch[1]);
        const manifest = await getManifest();
        if (!manifest.fileIds.has(fileId)) {
          return sendJson(res, 404, { ok: false, error: 'Track not found in library' });
        }
        const exp = Math.floor(now() / 1000) + AUDIO_SIGN_TTL_SEC;
        const sig = signAudioParams({ fileId, uid: check.decoded.uid, exp, secret: hmacSecret });
        const prefix = baseUrl ? baseUrl.replace(/\/+$/, '') : '';
        const url = `${prefix}/library/audio/${encodeURIComponent(fileId)}?uid=${encodeURIComponent(check.decoded.uid)}&exp=${exp}&sig=${encodeURIComponent(sig)}`;
        return sendJson(res, 200, { ok: true, url, expiresAt: exp * 1000 });
      }

      // 5. Streaming audio proxy (accepts valid HMAC signed URL or Bearer token, zero full-file buffering)
      const audioMatch = /^\/library\/audio\/([^/]+)$/.exec(path);
      if (method === 'GET' && audioMatch) {
        const fileId = decodeURIComponent(audioMatch[1]);
        let uid = '';
        if (query.sig && query.uid && query.exp) {
          const validSig = verifyAudioParams({
            fileId,
            uid: query.uid,
            exp: query.exp,
            sig: query.sig,
            secret: hmacSecret,
            nowMs: now(),
          });
          if (!validSig) return sendJson(res, 403, { ok: false, error: 'Invalid or expired audio link' });
          const snap = await db.collection('musicman_users').doc(String(query.uid)).get();
          if (!snap || !snap.exists || snap.data().status !== 'active') {
            return sendJson(res, 403, { ok: false, error: 'Account not active' });
          }
          uid = String(query.uid);
        } else {
          const check = await requireActiveUser(req);
          if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
          uid = check.decoded.uid;
        }

        const manifest = await getManifest();
        if (!manifest.fileIds.has(fileId)) {
          return sendJson(res, 404, { ok: false, error: 'Track not found in library' });
        }

        const range = req.headers && (req.headers.range || req.headers.Range);
        const upstream = await drive.openAudioStream(fileId, { range });
        res.status(upstream.status || (range ? 206 : 200));
        res.setHeader('Content-Type', upstream.contentType || 'audio/mpeg');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'private, max-age=86400');
        if (upstream.contentLength != null) res.setHeader('Content-Length', String(upstream.contentLength));
        if (upstream.contentRange) res.setHeader('Content-Range', upstream.contentRange);

        if (upstream.stream && typeof upstream.stream.pipe === 'function') {
          upstream.stream.pipe(res);
          return;
        }
        if (upstream.webStream && typeof Readable.fromWeb === 'function') {
          Readable.fromWeb(upstream.webStream).pipe(res);
          return;
        }
        res.end(upstream.body || Buffer.alloc(0));
        return;
      }

      // 6. Per-user CRDT ratings, likes, play counts, notes, and playlists
      if (path === '/me/state' && (method === 'GET' || method === 'PUT')) {
        const check = await requireActiveUser(req);
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const ref = db.collection('musicman_users').doc(check.decoded.uid).collection('data').doc('playerState');
        if (method === 'GET') {
          const snap = await ref.get();
          const data = snap && snap.exists ? snap.data() : { schema: 1, tracks: {}, playlists: {}, recentHistory: [], updatedAt: 0 };
          return sendJson(res, 200, { ok: true, state: data });
        }
        const checked = sanitizePlayerStatePayload(req.body);
        if (checked.error) return sendJson(res, 400, { ok: false, error: checked.error });
        await ref.set(checked.data);
        return sendJson(res, 200, { ok: true, updatedAt: checked.data.updatedAt });
      }

      // 7. Admin-only Drive token refresh (replaces legacy unauthenticated musicmanAuth!)
      if (method === 'POST' && path === '/admin/drive-token') {
        const check = await requireActiveUser(req, { adminOnly: true });
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        // The owner's own Drive access is never handed to an invited admin.
        if (!ownerSet.has(normalizeEmail(check.decoded.email))) return sendJson(res, 403, { ok: false, code: 'forbidden', error: 'Owner access required' });
        const tok = await drive.mintOwnerAccessToken({ fresh: !!(req.body && req.body.fresh) });
        return sendJson(res, 200, { ok: true, ...tok });
      }

      // 8. Admin Page API endpoints (strictly adminOnly)
      if (path === '/admin/users' && method === 'GET') {
        const check = await requireActiveUser(req, { adminOnly: true });
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const [usersSnap, invitesSnap, auditSnap, settings] = await Promise.all([
          db.collection('musicman_users').get(),
          db.collection('musicman_invites').get(),
          db.collection('musicman_audit_log').get(),
          getSettings(),
        ]);
        const users = (usersSnap.docs || []).map((d) => d.data()).sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
        const invites = (invitesSnap.docs || [])
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((inv) => !inv.claimedByUid)
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        const audit = (auditSnap.docs || [])
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.at || 0) - (a.at || 0))
          .slice(0, 50);
        return sendJson(res, 200, { ok: true, users, invites, settings, audit });
      }

      if (path === '/admin/invite' && method === 'POST') {
        const check = await requireActiveUser(req, { adminOnly: true });
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const email = normalizeEmail(req.body && req.body.email);
        if (!isValidEmail(email)) return sendJson(res, 400, { ok: false, error: 'Enter a valid email address' });
        const role = req.body && req.body.role === 'admin' ? 'admin' : 'listener';
        const id = hashEmail(email);
        const t = now();
        const expiresAt = t + 30 * 24 * 3600 * 1000;
        const invite = {
          email,
          role,
          invitedBy: check.user.email || check.decoded.uid,
          createdAt: t,
          expiresAt,
          claimedByUid: '',
        };
        await db.collection('musicman_invites').doc(id).set(invite);
        await writeAudit({ actorUid: check.decoded.uid, actorEmail: check.user.email, action: 'invite_created', targetEmail: email, details: { role } });
        return sendJson(res, 200, { ok: true, invite: { id, ...invite } });
      }

      const delInvMatch = /^\/admin\/invite\/([^/]+)$/.exec(path);
      if (method === 'DELETE' && delInvMatch) {
        const check = await requireActiveUser(req, { adminOnly: true });
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const id = decodeURIComponent(delInvMatch[1]);
        await db.collection('musicman_invites').doc(id).delete();
        await writeAudit({ actorUid: check.decoded.uid, actorEmail: check.user.email, action: 'invite_deleted', details: { id } });
        return sendJson(res, 200, { ok: true });
      }

      const userActMatch = /^\/admin\/users\/([^/]+)\/(approve|role|revoke|restore)$/.exec(path);
      if (method === 'POST' && userActMatch) {
        const check = await requireActiveUser(req, { adminOnly: true });
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const targetUid = decodeURIComponent(userActMatch[1]);
        const act = userActMatch[2];
        const targetRef = db.collection('musicman_users').doc(targetUid);
        const snap = await targetRef.get();
        if (!snap || !snap.exists) return sendJson(res, 404, { ok: false, error: 'User not found' });
        const target = snap.data();

        // Owner & self-lockout protection
        if ((act === 'revoke' || (act === 'role' && req.body && req.body.role !== 'admin')) &&
            (targetUid === check.decoded.uid || ownerSet.has(normalizeEmail(target.email)))) {
          return sendJson(res, 400, { ok: false, error: 'Cannot revoke or demote yourself or an owner account' });
        }

        const t = now();
        let next = { ...target, updatedAt: t };
        if (act === 'approve') {
          next.status = 'active';
          next.role = req.body && req.body.role === 'admin' ? 'admin' : 'listener';
        } else if (act === 'role') {
          next.role = req.body && req.body.role === 'admin' ? 'admin' : 'listener';
        } else if (act === 'revoke') {
          next.status = 'revoked';
        } else if (act === 'restore') {
          next.status = 'active';
        }
        await targetRef.set(next);
        if (act === 'revoke' && auth.revokeRefreshTokens) {
          await auth.revokeRefreshTokens(targetUid);
        }
        await writeAudit({
          actorUid: check.decoded.uid,
          actorEmail: check.user.email,
          action: 'user_' + act,
          targetUid,
          targetEmail: target.email || '',
          details: { role: next.role, status: next.status },
        });
        return sendJson(res, 200, { ok: true, user: next });
      }

      if (path === '/admin/settings' && method === 'PATCH') {
        const check = await requireActiveUser(req, { adminOnly: true });
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const cur = await getSettings();
        const next = {
          allowListenerMp3Download: typeof (req.body && req.body.allowListenerMp3Download) === 'boolean'
            ? req.body.allowListenerMp3Download : cur.allowListenerMp3Download,
          allowListenerShare: typeof (req.body && req.body.allowListenerShare) === 'boolean'
            ? req.body.allowListenerShare : cur.allowListenerShare,
          appleSignInEnabled: typeof (req.body && req.body.appleSignInEnabled) === 'boolean'
            ? req.body.appleSignInEnabled : cur.appleSignInEnabled,
          updatedAt: now(),
        };
        await db.collection('musicman_config').doc('settings').set(next);
        await writeAudit({ actorUid: check.decoded.uid, actorEmail: check.user.email, action: 'settings_updated', details: next });
        return sendJson(res, 200, { ok: true, settings: next });
      }

      // 9. Per-song listener-to-admin messages & personal song notes
      if (path === '/messages' && method === 'GET') {
        const check = await requireActiveUser(req);
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const snap = await db.collection('musicman_track_messages').get();
        const isAdmin = check.user.role === 'admin';
        const messages = (snap.docs || [])
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((m) => isAdmin || m.uid === check.decoded.uid)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        return sendJson(res, 200, { ok: true, messages });
      }

      if (path === '/messages' && method === 'POST') {
        const check = await requireActiveUser(req);
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const trackId = String((req.body && req.body.trackId) || '').trim().slice(0, 200);
        const trackTitle = String((req.body && req.body.trackTitle) || '').trim().slice(0, 300);
        const text = String((req.body && req.body.text) || '').trim().slice(0, 2000);
        if (!trackId) return sendJson(res, 400, { ok: false, error: 'trackId is required' });
        const docId = encodeURIComponent(trackId) + '__' + check.decoded.uid;
        const ref = db.collection('musicman_track_messages').doc(docId);
        if (!text) {
          await ref.delete();
          return sendJson(res, 200, { ok: true, deleted: true, trackId });
        }
        const existingSnap = await ref.get();
        const existing = existingSnap && existingSnap.exists ? existingSnap.data() : null;
        const t = now();
        const isAdmin = check.user.role === 'admin';
        const msg = {
          trackId,
          trackTitle,
          uid: check.decoded.uid,
          email: check.user.email || '',
          displayName: check.user.displayName || check.user.email || 'Listener',
          role: check.user.role || 'listener',
          text,
          createdAt: (existing && existing.createdAt) || t,
          updatedAt: t,
          readByAdmin: isAdmin,
          readAt: isAdmin ? t : 0,
        };
        await ref.set(msg);
        return sendJson(res, 200, { ok: true, message: { id: docId, ...msg } });
      }

      if (path === '/messages/read' && method === 'POST') {
        const check = await requireActiveUser(req, { adminOnly: true });
        if (check.error) return sendJson(res, check.error, { ok: false, code: check.code, error: check.message });
        const trackId = String((req.body && req.body.trackId) || '').trim().slice(0, 200);
        if (!trackId) return sendJson(res, 400, { ok: false, error: 'trackId is required' });
        const snap = await db.collection('musicman_track_messages').get();
        const t = now();
        let marked = 0;
        for (const d of (snap.docs || [])) {
          const data = d.data();
          if (data && data.trackId === trackId && !data.readByAdmin) {
            await db.collection('musicman_track_messages').doc(d.id).set({ ...data, readByAdmin: true, readAt: t });
            marked++;
          }
        }
        return sendJson(res, 200, { ok: true, marked });
      }

      return sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (e) {
      return sendJson(res, 500, { ok: false, error: (e && e.message) || 'Internal error' });
    }
  };
}
