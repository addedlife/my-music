import { createDriveLink } from './driveLink.mjs';
import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createMusicManApiHandler, DEFAULT_OWNER_EMAILS } from './musicmanApi.mjs';

if (!getApps().length) initializeApp();

const GOOGLE_DRIVE_CLIENT_ID = defineSecret('MUSICMAN_OAUTH_CLIENT_ID');
const GOOGLE_DRIVE_CLIENT_SECRET = defineSecret('MUSICMAN_OAUTH_CLIENT_SECRET');
const AUDIO_HMAC_SECRET = defineSecret('MUSICMAN_AUDIO_HMAC_SECRET');

const INDEX_FILE_ID = process.env.MUSICMAN_INDEX_FILE_ID || '1X0p6hAlUEf_viBEfwu-661RPLrUzeCnF';
const EXTRA_FILE_ID = process.env.MUSICMAN_EXTRA_FILE_ID || '1F-yGAYHCF3qmUW1cXpVIJa60CeJuUOPp';
const PLAYER_STATE_FILE_ID = process.env.MUSICMAN_PLAYER_STATE_FILE_ID || '10UblW0WRPZDx68PLs9ZQJHWpHb-BTyko';

let cachedToken = { access_token: '', expiresAt: 0, scope: '' };

async function loadDriveGrant() {
  const col = getFirestore().collection('_musicman_auth');
  const [grant, client] = await Promise.all([col.doc('webGrant').get(), col.doc('webClient').get()]);
  if (grant.exists && client.exists && grant.data().refreshToken) {
    return { client_id: client.data().clientId, client_secret: client.data().clientSecret, refresh_token: grant.data().refreshToken };
  }
  let refreshToken = process.env.MUSICMAN_DRIVE_REFRESH_TOKEN || '';
  if (!refreshToken) {
    const snap = await col.doc('session').get();
    refreshToken = (snap.exists && snap.data().refreshToken) || '';
  }
  if (!refreshToken) throw new Error('Google Drive refresh token not linked in _musicman_auth/session');
  return { client_id: GOOGLE_DRIVE_CLIENT_ID.value(), client_secret: GOOGLE_DRIVE_CLIENT_SECRET.value(), refresh_token: String(refreshToken) };
}

async function mintOwnerAccessToken({ fresh = false } = {}) {
  // The app refreshes 5 minutes early, so never hand out a token with less than 10 left.
  if (!fresh && cachedToken.access_token && cachedToken.expiresAt - Date.now() > 10 * 60_000) {
    return { access_token: cachedToken.access_token, expires_in: Math.floor((cachedToken.expiresAt - Date.now()) / 1000), scope: cachedToken.scope };
  }
  const grant = await loadDriveGrant();
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...grant,
      grant_type: 'refresh_token',
    }),
  });
  if (!resp.ok) { console.error('Drive token refresh failed', resp.status); throw new Error('Drive token refresh failed (' + resp.status + ')'); }
  const data = await resp.json();
  cachedToken = {
    access_token: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
    scope: String(data.scope || ''),
  };
  return { access_token: data.access_token, expires_in: Number(data.expires_in || 3600), scope: cachedToken.scope };
}

async function driveGetJson(fileId) {
  const { access_token } = await mintOwnerAccessToken();
  const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  if (!resp.ok) throw new Error('Drive JSON read failed (' + resp.status + ')');
  return resp.json();
}

const driveAdapter = {
  mintOwnerAccessToken,
  async ownerEmail() {
    const snap = await getFirestore().collection('_musicman_auth').doc('session').get();
    return (snap.exists && snap.data().email) || '';
  },
  async loadLibraryManifest() {
    const [idx, extra, ownerState] = await Promise.all([
      driveGetJson(INDEX_FILE_ID),
      driveGetJson(EXTRA_FILE_ID).catch(() => ({ tracks: [], deleted: [] })),
      driveGetJson(PLAYER_STATE_FILE_ID).catch(() => null),
    ]);
    const ownerTracks = (ownerState && ownerState.tracks && typeof ownerState.tracks === 'object') ? ownerState.tracks : {};
    const map = new Map();
    for (const tr of (idx && idx.tracks) || []) if (tr && tr.fileId) map.set(tr.fileId, tr);
    for (const tr of (extra && extra.tracks) || []) if (tr && tr.fileId) map.set(tr.fileId, { ...(map.get(tr.fileId) || {}), ...tr });
    for (const [fid, tr] of map.entries()) {
      const ost = ownerTracks[fid];
      const mmRating = ost && Number.isFinite(Number(ost.rating)) ? Math.max(0, Math.min(5, Math.round(Number(ost.rating)))) : 0;
      const mmLiked = !!(ost && ost.liked);
      if (mmRating > 0 || mmLiked) {
        map.set(fid, { ...tr, mmRating, mmLiked });
      }
    }
    return {
      tracks: Array.from(map.values()),
      deleted: (extra && extra.deleted) || [],
    };
  },
  async openAudioStream(fileId, { range } = {}) {
    const { access_token } = await mintOwnerAccessToken();
    const headers = { Authorization: `Bearer ${access_token}` };
    if (range) headers.Range = range;
    const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers });
    if (!resp.ok && resp.status !== 206) {
      throw new Error('Drive audio stream failed (' + resp.status + ')');
    }
    return {
      status: resp.status,
      contentType: resp.headers.get('content-type') || 'audio/mpeg',
      contentLength: resp.headers.get('content-length'),
      contentRange: resp.headers.get('content-range'),
      webStream: resp.body,
    };
  },
};

const driveLink = createDriveLink({ db: getFirestore(), onLinked: () => { cachedToken = { access_token: '', expiresAt: 0, scope: '' }; } });

export const musicmanApi = onRequest(
  {
    region: 'us-central1',
    memory: '512MiB',
    timeoutSeconds: 120,
    secrets: [
      GOOGLE_DRIVE_CLIENT_ID,
      GOOGLE_DRIVE_CLIENT_SECRET,
      AUDIO_HMAC_SECRET,
    ],
  },
  async (req, res) => {
    if (req.method === 'GET' && String(req.path || '').startsWith('/oauth/')) {
      try { if (await driveLink(req.path, req.query || {}, res)) return; }
      catch (e) { console.error('drive link error', e && e.message); res.status(500).end('Something went wrong. Try again.'); return; }
    }
    const ownerEmails = (process.env.MUSICMAN_OWNER_EMAILS || DEFAULT_OWNER_EMAILS.join(','))
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const handler = createMusicManApiHandler({
      auth: getAuth(),
      db: getFirestore(),
      drive: driveAdapter,
      hmacSecret: AUDIO_HMAC_SECRET.value(),
      ownerEmails,
      baseUrl: process.env.MUSICMAN_API_BASE_URL || 'https://us-central1-onetaskonly-app.cloudfunctions.net/musicmanApi',
    });
    return handler(req, res);
  },
);
