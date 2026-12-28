import { escapeHtml as esc } from '../utils/normalize.js';
import { toast } from './components.js';
import { icon } from './icons.js';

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
      '<button class="btn primary" data-testid="auth-check-verified">I’ve verified — Continue</button>' +
      '<button class="btn" data-testid="auth-resend">Resend verification email</button>' +
      '<button class="btn ghost" data-testid="auth-signout">Sign out</button>' +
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
      '<button class="btn primary" data-testid="auth-check-status">Check approval status</button>' +
      '<button class="btn" data-testid="auth-switch">Switch account</button>' +
      '<button class="btn ghost" data-testid="auth-signout">Sign out</button>' +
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
      '<button class="btn primary" data-testid="auth-switch">Switch account</button>' +
      '<button class="btn ghost" data-testid="auth-signout">Sign out</button>' +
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
      '<button class="btn primary auth-prov-btn" data-testid="signin-google">' + icon('user', 17) + '<span>Continue with Google</span></button>' +
      (providers.apple
        ? '<button class="btn auth-prov-btn" data-testid="signin-apple">' + icon('user', 17) + '<span>Continue with Apple</span></button>' +
          '<p class="auth-hint muted">If you were pre-invited by email, choose “Share My Email” rather than Hide My Email so your invite matches automatically.</p>'
        : '') +
      '</div>' +
      '<div class="auth-sep"><span>or with email</span></div>' +
      '<form class="auth-form" data-testid="signin-email-form">' +
      (mode === 'signup' ? '<label class="auth-field"><span>Name</span><input type="text" name="name" autocomplete="name" placeholder="Your name"></label>' : '') +
      '<label class="auth-field"><span>Email</span><input type="email" name="email" required autocomplete="email" placeholder="you@example.com"></label>' +
      '<label class="auth-field"><span>Password</span><input type="password" name="password" required minlength="6" autocomplete="' + (mode === 'signup' ? 'new-password' : 'current-password') + '" placeholder="••••••••"></label>' +
      '<div class="auth-err" data-testid="auth-err" hidden></div>' +
      '<button class="btn primary" type="submit" data-testid="signin-email-submit">' + (mode === 'signup' ? 'Create account' : 'Sign in') + '</button>' +
      '</form>' +
      '<div class="auth-foot">' +
      '<button class="btn ghost sm" type="button" data-testid="auth-toggle-mode">' + (mode === 'signup' ? 'Already have an account? Sign in' : 'New here? Create account') + '</button>' +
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
