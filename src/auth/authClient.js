import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  OAuthProvider,
  signInWithPopup,
  signInWithCustomToken,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  signOut as fbSignOut,
} from 'firebase/auth';
import { isEmbedded, requestHandoffToken, pauseHandoff, handoffPaused } from './shamashHandoff.js';

const CONFIG_KEY = 'dmp:authConfig:v1';
const DEFAULT_API_BASE = 'https://us-central1-onetaskonly-app.cloudfunctions.net/musicmanApi';
const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyB5UiDE9s0xjWeYa4OQ1LLJ63EwPVoSLrA',
  authDomain: 'onetaskonly-app.firebaseapp.com',
  projectId: 'onetaskonly-app',
  appId: '1:1017463520129:web:b4d8ca01864dfb2a35c680',
};

export function getAuthSettings() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    apiBase: DEFAULT_API_BASE,
    firebase: { ...DEFAULT_FIREBASE_CONFIG },
  };
}

export function saveAuthSettings(cfg) {
  const next = {
    apiBase: String((cfg && cfg.apiBase) || DEFAULT_API_BASE).replace(/\/+$/, ''),
    firebase: (cfg && cfg.firebase && cfg.firebase.apiKey && cfg.firebase.projectId) ? cfg.firebase : { ...DEFAULT_FIREBASE_CONFIG },
  };
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(next)); } catch {}
  return next;
}

export function isMultiUserAuthConfigured() {
  const cfg = getAuthSettings();
  return !!(cfg.firebase && cfg.firebase.apiKey && cfg.firebase.projectId);
}

function isIosStandalonePwa() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  return ios && standalone;
}

function friendlyAuthError(e) {
  const code = (e && e.code) || '';
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account already exists with this email using a different sign-in method (Google, Apple, or Email). Please sign in with the method you used originally.';
  }
  if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') return 'Incorrect email or password.';
  if (code === 'auth/user-not-found') return 'No account found for that email.';
  if (code === 'auth/email-already-in-use') return 'An account with this email already exists. Try signing in instead.';
  if (code === 'auth/weak-password') return 'Password must be at least 6 characters.';
  if (code === 'auth/popup-closed-by-user') return 'Sign-in was canceled.';
  return (e && e.message) || 'Sign-in failed';
}

export class AuthClient {
  constructor({ demo = false, demoRole = '' } = {}) {
    this.demo = demo;
    this.demoRole = demoRole; // '', 'admin', 'listener', 'pending', 'revoked', 'signin'
    this.settings = getAuthSettings();
    this.fbAuth = null;
    this.fbUser = null;
    this.session = null; // { uid, email, displayName, role, status, provider, permissions, providers }
    this._listeners = new Set();
    this._demoUsers = [
      { uid: 'demo-owner', email: 'ydanziger20@gmail.com', displayName: 'Owner (You)', role: 'admin', status: 'active', provider: 'google.com', lastSeenAt: Date.now() - 60000 },
      { uid: 'demo-listener-1', email: 'friend@example.com', displayName: 'Chaim Listener', role: 'listener', status: 'active', provider: 'google.com', lastSeenAt: Date.now() - 3600000 },
      { uid: 'demo-pending-1', email: 'newguest@example.com', displayName: 'Mendel Guest', role: 'listener', status: 'pending', provider: 'password', lastSeenAt: Date.now() - 120000 },
    ];
    this._demoInvites = [
      { id: 'inv-1', email: 'invited@example.com', role: 'listener', invitedBy: 'ydanziger20@gmail.com', createdAt: Date.now() - 86400000 },
    ];
    this._demoSettings = { allowListenerMp3Download: false, allowListenerShare: false, appleSignInEnabled: true };
    this._demoAudit = [
      { id: 'a1', at: Date.now() - 3600000, actorEmail: 'ydanziger20@gmail.com', action: 'invite_created', targetEmail: 'invited@example.com', details: { role: 'listener' } },
    ];
  }

  onChange(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }
  _emit() { for (const fn of this._listeners) { try { fn(this.session); } catch {} } }

  isEnabled() {
    if (this.demo) return !!this.demoRole;
    return isMultiUserAuthConfigured();
  }

  async init() {
    if (this.demo) {
      if (this.demoRole === 'listener') {
        this.session = {
          uid: 'demo-listener-1',
          email: 'friend@example.com',
          emailVerified: true,
          displayName: 'Chaim Listener',
          role: 'listener',
          status: 'active',
          provider: 'google.com',
          permissions: { isAdmin: false, allowMp3Download: this._demoSettings.allowListenerMp3Download, allowShare: this._demoSettings.allowListenerShare },
          providers: { google: true, email: true, apple: true },
        };
      } else if (this.demoRole === 'pending') {
        this.session = {
          uid: 'demo-pending-1',
          email: 'newguest@example.com',
          emailVerified: true,
          displayName: 'Mendel Guest',
          role: 'listener',
          status: 'pending',
          provider: 'password',
          permissions: { isAdmin: false, allowMp3Download: false, allowShare: false },
          providers: { google: true, email: true, apple: true },
        };
      } else if (this.demoRole === 'revoked') {
        this.session = {
          uid: 'demo-revoked-1',
          email: 'revoked@example.com',
          emailVerified: true,
          displayName: 'Revoked User',
          role: 'listener',
          status: 'revoked',
          provider: 'google.com',
          permissions: { isAdmin: false, allowMp3Download: false, allowShare: false },
          providers: { google: true, email: true, apple: true },
        };
      } else if (this.demoRole === 'signin') {
        this.session = null;
      } else {
        // Default demo or demoRole === 'admin'
        this.session = {
          uid: 'demo-owner',
          email: 'ydanziger20@gmail.com',
          emailVerified: true,
          displayName: 'Owner',
          role: 'admin',
          status: 'active',
          provider: 'google.com',
          permissions: { isAdmin: true, allowMp3Download: true, allowShare: true },
          providers: { google: true, email: true, apple: true },
        };
      }
      this._emit();
      return this.session;
    }

    if (!isMultiUserAuthConfigured()) {
      // Legacy owner-only Drive mode (backward compatible until Firebase web config is connected)
      this.session = {
        uid: 'owner-local',
        email: '',
        emailVerified: true,
        displayName: 'Owner',
        role: 'admin',
        status: 'active',
        provider: 'drive-legacy',
        permissions: { isAdmin: true, allowMp3Download: true, allowShare: true },
        providers: { google: true, email: true, apple: false },
      };
      return this.session;
    }

    const app = getApps().length ? getApps()[0] : initializeApp(this.settings.firebase);
    this.fbAuth = getAuth(app);
    try { await setPersistence(this.fbAuth, browserLocalPersistence); } catch {}
    try {
      const redir = await getRedirectResult(this.fbAuth);
      if (redir && redir.user) this.fbUser = redir.user;
    } catch {}
    if (typeof this.fbAuth.authStateReady === "function") {
      try { await this.fbAuth.authStateReady(); } catch {}
    }
    if (!this.fbAuth.currentUser && isEmbedded() && !handoffPaused()) {
      try {
        const custom = await requestHandoffToken();
        if (custom) await signInWithCustomToken(this.fbAuth, custom);
      } catch {} // fall through to the normal sign-in screen
    }

    return new Promise((resolve) => {
      let resolved = false;
      onAuthStateChanged(this.fbAuth, async (user) => {
        this.fbUser = user;
        if (!user) {
          this.session = null;
          this._emit();
          if (!resolved) { resolved = true; resolve(null); }
          return;
        }
        try {
          await this.bootstrap({ displayName: user.displayName || '' });
        } catch {
          this.session = {
            uid: user.uid,
            email: user.email || '',
            emailVerified: !!user.emailVerified,
            displayName: user.displayName || '',
            role: 'listener',
            status: user.emailVerified ? 'pending' : 'unverified',
            provider: (user.providerData && user.providerData[0] && user.providerData[0].providerId) || 'password',
            permissions: { isAdmin: false, allowMp3Download: false, allowShare: false },
            providers: { google: true, email: true, apple: false },
          };
        }
        this._emit();
        if (!resolved) { resolved = true; resolve(this.session); }
      });
    });
  }

  async getIdToken(forceRefresh = false) {
    if (!this.fbUser) throw new Error('Not signed in');
    return this.fbUser.getIdToken(forceRefresh);
  }

  /**
   * Authenticated request to musicmanApi with automatic single retry on 401 (RedTeam #8).
   */
  async apiFetch(path, { method = 'GET', body = undefined, _retried = false } = {}) {
    const token = await this.getIdToken(_retried);
    const headers = { Authorization: 'Bearer ' + token };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const resp = await fetch(this.settings.apiBase + path, {
      method,
      headers,
      cache: "no-store",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (resp.status === 401 && !_retried) {
      return this.apiFetch(path, { method, body, _retried: true });
    }
    const data = await resp.json().catch(() => ({ ok: false, error: 'Invalid response' }));
    if (!resp.ok) {
      const code = data.code || '';
      if (resp.status === 403 && (code === 'revoked' || code === 'pending' || code === 'email_unverified')) {
        const nextStatus = code === 'email_unverified' ? 'unverified' : code;
        if (!this.session || this.session.status !== nextStatus) {
          this.session = { ...(this.session || {}), status: nextStatus };
          this._emit();
        }
      } else if (resp.status === 401 && _retried && /revoked/i.test(String(data.error || ''))) {
        if (!this.session || this.session.status !== 'revoked') {
          this.session = { ...(this.session || {}), status: 'revoked' };
          this._emit();
        }
      }
      const err = new Error(data.error || 'Request failed (' + resp.status + ')');
      err.status = resp.status;
      err.code = code;
      throw err;
    }
    return data;
  }

  async getPublicProviders() {
    if (this.demo) return { google: true, email: true, apple: this._demoSettings.appleSignInEnabled };
    try {
      const resp = await fetch(this.settings.apiBase + '/auth-config');
      const data = await resp.json();
      if (data && data.providers) return data.providers;
    } catch {}
    return { google: true, email: true, apple: false };
  }

  async bootstrap({ displayName = '' } = {}) {
    if (this.demo) return this.session;
    if (this._bootstrapPromise) return this._bootstrapPromise;
    this._bootstrapPromise = (async () => {
      try {
        const data = await this.apiFetch('/session/bootstrap', { method: 'POST', body: displayName ? { displayName } : {} });
        this.session = {
          ...data.user,
          permissions: data.permissions || { isAdmin: false, allowMp3Download: false, allowShare: false },
          providers: data.providers || { google: true, email: true, apple: false },
        };
        return this.session;
      } finally {
        this._bootstrapPromise = null;
      }
    })();
    return this._bootstrapPromise;
  }

  async _signInWithProvider(provider) {
    try {
      const cred = await signInWithPopup(this.fbAuth, provider);
      if (cred && cred.user) this.fbUser = cred.user;
      return this.bootstrap({ displayName: (cred && cred.user && cred.user.displayName) || '' });
    } catch (e) {
      const code = (e && e.code) || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        await signInWithRedirect(this.fbAuth, provider);
        return null;
      }
      throw new Error(friendlyAuthError(e));
    }
  }

  async signInWithGoogle() {
    if (this.demo) {
      this.demoRole = 'listener';
      return this.init();
    }
    if (!this.fbAuth) throw new Error('Multi-user sign-in is not configured yet.');
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    return this._signInWithProvider(provider);
  }

  async signInWithApple() {
    if (this.demo) {
      this.demoRole = 'listener';
      return this.init();
    }
    if (!this.fbAuth) throw new Error('Multi-user sign-in is not configured yet.');
    const provider = new OAuthProvider('apple.com');
    provider.addScope('email');
    provider.addScope('name');
    return this._signInWithProvider(provider);
  }

  async signInWithEmail(email, password) {
    if (this.demo) {
      this.demoRole = email.includes('admin') ? 'admin' : 'listener';
      return this.init();
    }
    if (!this.fbAuth) throw new Error('Multi-user sign-in is not configured yet.');
    try {
      const cred = await signInWithEmailAndPassword(this.fbAuth, email.trim(), password);
      if (cred && cred.user) this.fbUser = cred.user;
      return this.bootstrap({ displayName: (cred && cred.user && cred.user.displayName) || '' });
    } catch (e) { throw new Error(friendlyAuthError(e)); }
  }

  async signUpWithEmail(email, password, displayName = '') {
    if (this.demo) {
      this.demoRole = 'pending';
      return this.init();
    }
    if (!this.fbAuth) throw new Error('Multi-user sign-in is not configured yet.');
    try {
      const cred = await createUserWithEmailAndPassword(this.fbAuth, email.trim(), password);
      if (cred && cred.user) this.fbUser = cred.user;
      await sendEmailVerification(cred.user);
      return this.bootstrap({ displayName });
    } catch (e) { throw new Error(friendlyAuthError(e)); }
  }

  async resendVerificationEmail() {
    if (this.demo || !this.fbUser) return;
    await sendEmailVerification(this.fbUser);
  }

  async sendPasswordReset(email) {
    if (this.demo || !this.fbAuth) return;
    try { await sendPasswordResetEmail(this.fbAuth, email.trim()); }
    catch (e) { throw new Error(friendlyAuthError(e)); }
  }

  async reloadAndBootstrap() {
    if (this.demo) return this.session;
    if (this.fbUser) await this.fbUser.reload();
    return this.bootstrap();
  }

  getOwnerDriveToken({ fresh = false } = {}) {
    return this.apiFetch('/admin/drive-token', { method: 'POST', body: { fresh } });
  }

  async signOut() {
    if (!this.demo && isEmbedded()) pauseHandoff();
    if (this.fbAuth) { try { await fbSignOut(this.fbAuth); } catch {} }
    this.fbUser = null;
    this.session = null;
    this._emit();
  }

  // ---------- Admin API wrappers (also work in demo mode for E2E testing) ----------
  async adminGetDirectory() {
    if (this.demo) {
      return {
        ok: true,
        users: this._demoUsers.map((u) => ({ ...u })),
        invites: this._demoInvites.map((i) => ({ ...i })),
        settings: { ...this._demoSettings },
        audit: this._demoAudit.map((a) => ({ ...a })),
      };
    }
    return this.apiFetch('/admin/users');
  }

  async adminInvite(email, role = 'listener') {
    if (this.demo) {
      const inv = { id: 'inv-' + Date.now(), email: email.trim().toLowerCase(), role, invitedBy: 'ydanziger20@gmail.com', createdAt: Date.now() };
      this._demoInvites.unshift(inv);
      this._demoAudit.unshift({ id: 'a' + Date.now(), at: Date.now(), actorEmail: 'ydanziger20@gmail.com', action: 'invite_created', targetEmail: inv.email, details: { role } });
      return { ok: true, invite: inv };
    }
    return this.apiFetch('/admin/invite', { method: 'POST', body: { email, role } });
  }

  async adminDeleteInvite(id) {
    if (this.demo) {
      this._demoInvites = this._demoInvites.filter((i) => i.id !== id);
      return { ok: true };
    }
    return this.apiFetch('/admin/invite/' + encodeURIComponent(id), { method: 'DELETE' });
  }

  async adminUserAction(uid, action, body = {}) {
    if (this.demo) {
      const u = this._demoUsers.find((x) => x.uid === uid);
      if (u) {
        if (action === 'approve') { u.status = 'active'; u.role = body.role || 'listener'; }
        else if (action === 'role') { u.role = body.role || 'listener'; }
        else if (action === 'revoke') { u.status = 'revoked'; }
        else if (action === 'restore') { u.status = 'active'; }
        this._demoAudit.unshift({ id: 'a' + Date.now(), at: Date.now(), actorEmail: 'ydanziger20@gmail.com', action: 'user_' + action, targetEmail: u.email, details: { role: u.role, status: u.status } });
      }
      return { ok: true, user: u };
    }
    return this.apiFetch('/admin/users/' + encodeURIComponent(uid) + '/' + action, { method: 'POST', body });
  }

  async adminUpdateSettings(patch) {
    if (this.demo) {
      this._demoSettings = { ...this._demoSettings, ...patch };
      return { ok: true, settings: { ...this._demoSettings } };
    }
    return this.apiFetch('/admin/settings', { method: 'PATCH', body: patch });
  }
}
