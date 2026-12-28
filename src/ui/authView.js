import { escapeHtml as esc } from '../utils/normalize.js';
import { toast } from './components.js';
import { icon } from './icons.js';

const GOOGLE_LOGO_SVG = '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.71H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.97 10.71a5.41 5.41 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3.01-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.59A8.96 8.96 0 0 0 9 0 9 9 0 0 0 .96 4.96l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>';
const APPLE_LOGO_SVG = '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z"/></svg>';

function gateTopBar(session) {
  if (!session) return '';
  const label = session.displayName || session.email || 'Signed in';
  return '<div class="auth-topbar">' +
    '<div class="auth-top-brand"><img src="./icon-192.png" alt=""><span>MusicMan</span></div>' +
    '<div class="hdr-user" data-testid="header-user" title="Signed in as ' + esc(session.email || label) + '"><span class="hdr-user-name">' + esc(label) + '</span></div>' +
    '</div>';
}

export function renderAuthGate({ root, authClient, onSignedIn, onSignOut }) {
  const session = authClient.session;

  // 1. Unverified email screen
  if (session && session.status === 'unverified') {
    root.innerHTML =
      '<div class="auth-gate" data-testid="auth-unverified">' +
      '<div class="auth-card">' +
      '<div class="auth-brand"><img src="./icon-192.png" alt=""><h1>MusicMan</h1></div>' +
      '<h2>Verify your email</h2>' +
      '<p class="muted">We sent a verification link to <strong>' + esc(session.email) + '</strong>. Open the link in your inbox, then tap the button below.</p>' +
      '<div class="auth-actions">' +
      '<button class="auth-pill auth-pill-accent" type="button" data-testid="auth-check-verified">I’ve verified — Continue</button>' +
      '<button class="auth-pill" type="button" data-testid="auth-resend">Resend verification email</button>' +
      '<button class="auth-pill" type="button" data-testid="auth-signout">Sign out</button>' +
      '</div></div></div>';
    root.querySelector('[data-testid="auth-check-verified"]').onclick = async () => {
      try {
        const s = await authClient.reloadAndBootstrap();
        if (s && s.status === 'active') onSignedIn(s);
        else renderAuthGate({ root, authClient, onSignedIn, onSignOut });
      } catch (e) { toast((e && e.message) || 'Could not check status', { kind: 'err' }); }
    };
    root.querySelector('[data-testid="auth-resend"]').onclick = async () => {
      try { await authClient.resendVerificationEmail(); toast('Verification email sent'); }
      catch (e) { toast((e && e.message) || 'Could not send email', { kind: 'err' }); }
    };
    root.querySelector('[data-testid="auth-signout"]').onclick = () => onSignOut();
    return;
  }

  // 2. Pending approval screen
  if (session && session.status === 'pending') {
    root.innerHTML =
      '<div class="auth-gate with-top" data-testid="auth-pending">' +
      gateTopBar(session) +
      '<div class="auth-card">' +
      '<h2>Access pending approval</h2>' +
      '<p class="muted">Signed in as <strong>' + esc(session.email || session.displayName) + '</strong>. Contact the admin to approve your account, or switch to another account.</p>' +
      '<div class="auth-actions">' +
      '<button class="auth-pill auth-pill-accent" type="button" data-testid="auth-check-status">Check approval status</button>' +
      '<button class="auth-pill" type="button" data-testid="auth-switch">Switch account</button>' +
      '<button class="auth-pill" type="button" data-testid="auth-signout">Sign out</button>' +
      '</div></div></div>';
    root.querySelector('[data-testid="auth-check-status"]').onclick = async () => {
      try {
        const s = await authClient.reloadAndBootstrap();
        if (s && s.status === 'active') onSignedIn(s);
        else toast('Still pending approval');
      } catch (e) { toast((e && e.message) || 'Could not check status', { kind: 'err' }); }
    };
    root.querySelector('[data-testid="auth-switch"]').onclick = () => onSignOut();
    root.querySelector('[data-testid="auth-signout"]').onclick = () => onSignOut();
    return;
  }

  // 3. Revoked screen
  if (session && session.status === 'revoked') {
    root.innerHTML =
      '<div class="auth-gate with-top" data-testid="auth-revoked">' +
      gateTopBar(session) +
      '<div class="auth-card">' +
      '<h2>Contact the admin for access</h2>' +
      '<p class="muted">You’re signed in as <strong>' + esc(session.email || session.displayName || 'this account') + '</strong>, which doesn’t currently have access to MusicMan. Contact the admin to restore access, or switch to an approved account.</p>' +
      '<div class="auth-actions">' +
      '<button class="auth-pill auth-pill-accent" type="button" data-testid="auth-switch">Switch account</button>' +
      '<button class="auth-pill" type="button" data-testid="auth-signout">Sign out</button>' +
      '</div></div></div>';
    root.querySelector('[data-testid="auth-switch"]').onclick = () => onSignOut();
    root.querySelector('[data-testid="auth-signout"]').onclick = () => onSignOut();
    return;
  }

  // 4. Sign-In / Create Account screen (Google, optional Apple, Email/Password)
  let mode = 'signin';
  let providers = { google: true, email: true, apple: false };

  const draw = () => {
    root.innerHTML =
      '<div class="auth-gate" data-testid="auth-signin">' +
      '<div class="auth-card">' +
      '<div class="auth-brand"><img src="./icon-192.png" alt=""><h1>MusicMan</h1></div>' +
      '<p class="muted">Sign in to access your private library, ratings, and playlists.</p>' +
      '<div class="auth-providers">' +
      '<button class="auth-pill auth-pill-google" type="button" data-testid="signin-google">' + GOOGLE_LOGO_SVG + '<span>Sign in with Google</span></button>' +
      (providers.apple
        ? '<button class="auth-pill" type="button" data-testid="signin-apple">' + APPLE_LOGO_SVG + '<span>Sign in with Apple</span></button>' +
          '<p class="auth-hint muted">If you were pre-invited by email, choose “Share My Email” rather than Hide My Email so your invite matches automatically.</p>'
        : '') +
      '</div>' +
      '<div class="auth-sep"><span>or with email</span></div>' +
      '<form class="auth-form" data-testid="signin-email-form">' +
      (mode === 'signup' ? '<label class="auth-field"><span>Name</span><input type="text" name="name" autocomplete="name" placeholder="Your name"></label>' : '') +
      '<label class="auth-field"><span>Email</span><input type="email" name="email" required autocomplete="email" placeholder="you@example.com"></label>' +
      '<label class="auth-field"><span>Password</span><input type="password" name="password" required minlength="6" autocomplete="' + (mode === 'signup' ? 'new-password' : 'current-password') + '" placeholder="••••••••"></label>' +
      '<div class="auth-err" data-testid="auth-err" hidden></div>' +
      '<button class="auth-pill auth-pill-accent" type="submit" data-testid="signin-email-submit">' + (mode === 'signup' ? 'Create account' : 'Sign in') + '</button>' +
      '</form>' +
      '<div class="auth-foot">' +
      '<button class="auth-pill auth-pill-sm" type="button" data-testid="auth-toggle-mode">' + (mode === 'signup' ? 'Already have an account? Sign in' : 'New here? Create account') + '</button>' +
      (mode === 'signin' ? '<button class="btn ghost sm" type="button" data-testid="auth-forgot">Forgot password?</button>' : '') +
      '</div></div></div>';

    const showErr = (msg) => {
      const el = root.querySelector('[data-testid="auth-err"]');
      if (!el) return;
      el.textContent = msg || '';
      el.hidden = !msg;
    };

    const handleSession = (s) => {
      if (s && s.status === 'active') onSignedIn(s);
      else renderAuthGate({ root, authClient, onSignedIn, onSignOut });
    };

    root.querySelector('[data-testid="signin-google"]').onclick = async () => {
      showErr('');
      try { const s = await authClient.signInWithGoogle(); if (s) handleSession(s); }
      catch (e) { showErr((e && e.message) || 'Google sign-in failed'); }
    };

    const appleBtn = root.querySelector('[data-testid="signin-apple"]');
    if (appleBtn) {
      appleBtn.onclick = async () => {
        showErr('');
        try { const s = await authClient.signInWithApple(); if (s) handleSession(s); }
        catch (e) { showErr((e && e.message) || 'Apple sign-in failed'); }
      };
    }

    root.querySelector('[data-testid="signin-email-form"]').onsubmit = async (ev) => {
      ev.preventDefault();
      showErr('');
      const fd = new FormData(ev.currentTarget);
      const email = String(fd.get('email') || '').trim();
      const password = String(fd.get('password') || '');
      const name = String(fd.get('name') || '').trim();
      try {
        const s = mode === 'signup'
          ? await authClient.signUpWithEmail(email, password, name)
          : await authClient.signInWithEmail(email, password);
        handleSession(s);
      } catch (e) { showErr((e && e.message) || 'Sign-in failed'); }
    };

    root.querySelector('[data-testid="auth-toggle-mode"]').onclick = () => {
      mode = mode === 'signup' ? 'signin' : 'signup';
      draw();
    };

    const forgot = root.querySelector('[data-testid="auth-forgot"]');
    if (forgot) {
      forgot.onclick = async () => {
        const emailInput = root.querySelector('input[name="email"]');
        const email = emailInput ? emailInput.value.trim() : '';
        if (!email) { showErr('Enter your email above first, then tap Forgot password.'); return; }
        try { await authClient.sendPasswordReset(email); toast('Password reset email sent'); }
        catch (e) { showErr((e && e.message) || 'Could not send reset email'); }
      };
    }
  };

  draw();
  authClient.getPublicProviders().then((p) => {
    if (p && p.apple !== providers.apple) { providers = p; draw(); }
  }).catch(() => {});
}
