import { escapeHtml as esc } from '../utils/normalize.js';
import { toast, confirmBox } from './components.js';
import { getAuthSettings, saveAuthSettings, isMultiUserAuthConfigured } from '../auth/authClient.js';

function fmtTime(ts) {
  if (!ts) return '—';
  try { return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  catch { return '—'; }
}

function provLabel(p) {
  if (!p) return 'Email';
  if (p.includes('google')) return 'Google';
  if (p.includes('apple')) return 'Apple';
  if (p === 'password') return 'Email';
  return p;
}

export function adminView(ctx, root) {
  const auth = ctx.auth;
  let data = null;
  let loading = true;
  let err = '';
  let search = '';
  let showAudit = false;

  const draw = () => {
    const configured = auth.demo || isMultiUserAuthConfigured();
    const cfg = getAuthSettings();

    if (!configured) {
      root.innerHTML =
        '<div class="head"><h1>Admin</h1></div>' +
        '<section class="card" data-testid="admin-setup-card">' +
        '<h2>Connect Multi-User Sign-In</h2>' +
        '<p class="muted">Enter your Firebase Web App config and deployed <code>musicmanApi</code> URL to enable Google, Apple, and Email sign-in for listeners.</p>' +
        '<form class="admin-setup-form" data-testid="admin-firebase-form">' +
        '<label class="auth-field"><span>API Base URL</span><input type="url" name="apiBase" required value="' + esc(cfg.apiBase || '') + '"></label>' +
        '<label class="auth-field"><span>Firebase apiKey</span><input type="text" name="apiKey" required placeholder="AIza..."></label>' +
        '<label class="auth-field"><span>Firebase authDomain</span><input type="text" name="authDomain" required placeholder="onetaskonly-app.firebaseapp.com"></label>' +
        '<label class="auth-field"><span>Firebase projectId</span><input type="text" name="projectId" required value="onetaskonly-app"></label>' +
        '<label class="auth-field"><span>Firebase appId</span><input type="text" name="appId" required placeholder="1:...:web:..."></label>' +
        '<button class="btn primary" type="submit">Save &amp; Enable Multi-User Sign-In</button>' +
        '</form></section>';
      root.querySelector('[data-testid="admin-firebase-form"]').onsubmit = (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.currentTarget);
        saveAuthSettings({
          apiBase: String(fd.get('apiBase') || '').trim(),
          firebase: {
            apiKey: String(fd.get('apiKey') || '').trim(),
            authDomain: String(fd.get('authDomain') || '').trim(),
            projectId: String(fd.get('projectId') || '').trim(),
            appId: String(fd.get('appId') || '').trim(),
          },
        });
        toast('Saved — reloading into multi-user mode');
        setTimeout(() => location.reload(), 400);
      };
      return;
    }

    if (loading && !data) {
      root.innerHTML = '<div class="head"><h1>Admin</h1></div><p class="muted">Loading users &amp; permissions…</p>';
      return;
    }
    if (err && !data) {
      root.innerHTML = '<div class="head"><h1>Admin</h1></div><section class="card"><p class="muted">' + esc(err) + '</p><button class="btn" data-reload>Retry</button></section>';
      root.querySelector('[data-reload]').onclick = () => load();
      return;
    }

    const users = (data && data.users) || [];
    const invites = (data && data.invites) || [];
    const settings = (data && data.settings) || {};
    const audit = (data && data.audit) || [];
    const pending = users.filter((u) => u.status === 'pending');
    const q = search.trim().toLowerCase();
    const filteredUsers = users.filter((u) => u.status !== 'pending').filter((u) =>
      !q || (u.email || '').toLowerCase().includes(q) || (u.displayName || '').toLowerCase().includes(q)
    );
    const myUid = auth.session && auth.session.uid;

    root.innerHTML =
      '<div class="head"><h1>Admin</h1><button class="btn sm" data-testid="admin-refresh">Refresh</button></div>' +

      // Pending approvals
      (pending.length ? (
        '<section class="card admin-pending" data-testid="admin-pending-section">' +
        '<h2>Pending Approvals (' + pending.length + ')</h2>' +
        '<div class="admin-list">' +
        pending.map((u) =>
          '<div class="admin-row" data-testid="pending-user-' + esc(u.uid) + '">' +
          '<div class="admin-user-info"><strong>' + esc(u.displayName || u.email) + '</strong><span class="muted">' + esc(u.email) + ' · ' + esc(provLabel(u.provider)) + '</span></div>' +
          '<div class="admin-row-actions">' +
          '<button class="btn primary sm" data-act="approve" data-role="listener" data-uid="' + esc(u.uid) + '" data-testid="approve-listener-' + esc(u.uid) + '">Approve Listener</button>' +
          '<button class="btn sm" data-act="approve" data-role="admin" data-uid="' + esc(u.uid) + '">Approve Admin</button>' +
          '<button class="btn danger sm" data-act="revoke" data-uid="' + esc(u.uid) + '">Deny</button>' +
          '</div></div>'
        ).join('') +
        '</div></section>'
      ) : '') +

      // Invite card
      '<section class="card" data-testid="admin-invite-section">' +
      '<h2>Invite Listener or Admin</h2>' +
      '<p class="muted">Pre-approved emails activate automatically the moment they sign in with Google, Apple, or verified Email.</p>' +
      '<form class="admin-invite-form" data-testid="admin-invite-form">' +
      '<input type="email" name="email" required placeholder="friend@example.com" data-testid="invite-email-input">' +
      '<select name="role" data-testid="invite-role-select"><option value="listener">Listener (Reader)</option><option value="admin">Admin</option></select>' +
      '<button class="btn primary" type="submit" data-testid="invite-submit">Add Invite</button>' +
      '<button class="btn" type="button" data-testid="copy-signin-link">Copy App Link</button>' +
      '</form>' +
      (invites.length ? (
        '<div class="admin-subhead">Pending Invites (' + invites.length + ')</div>' +
        '<div class="admin-list">' +
        invites.map((inv) =>
          '<div class="admin-row" data-testid="invite-row-' + esc(inv.email) + '">' +
          '<div class="admin-user-info"><strong>' + esc(inv.email) + '</strong><span class="muted">Role: ' + esc(inv.role) + ' · Invited ' + fmtTime(inv.createdAt) + '</span></div>' +
          '<div class="admin-row-actions"><button class="btn sm ghost" data-del-invite="' + esc(inv.id) + '">Cancel</button></div>' +
          '</div>'
        ).join('') +
        '</div>'
      ) : '') +
      '</section>' +

      // Users directory
      '<section class="card" data-testid="admin-users-section">' +
      '<div class="admin-head-row"><h2>Users (' + filteredUsers.length + ')</h2><input class="admin-search" type="search" placeholder="Search users…" value="' + esc(search) + '" data-testid="admin-user-search"></div>' +
      '<div class="admin-list">' +
      filteredUsers.map((u) => {
        const isSelf = u.uid === myUid;
        const badge = u.status === 'revoked' ? 'revoked' : (u.role === 'admin' ? 'admin' : 'listener');
        return '<div class="admin-row" data-testid="user-row-' + esc(u.uid) + '">' +
          '<div class="admin-user-info">' +
          '<div class="admin-name-line"><strong>' + esc(u.displayName || u.email) + '</strong><span class="role-pill ' + badge + '">' + esc(badge) + '</span><span class="prov-pill">' + esc(provLabel(u.provider)) + '</span></div>' +
          '<span class="muted">' + esc(u.email) + ' · Last seen ' + fmtTime(u.lastSeenAt) + '</span>' +
          '</div>' +
          '<div class="admin-row-actions">' +
          (isSelf ? '<span class="muted">You</span>' : (
            u.status === 'revoked'
              ? '<button class="btn sm" data-act="restore" data-uid="' + esc(u.uid) + '">Restore</button>'
              : (
                '<button class="btn sm" data-act="role" data-role="' + (u.role === 'admin' ? 'listener' : 'admin') + '" data-uid="' + esc(u.uid) + '">' + (u.role === 'admin' ? 'Make Listener' : 'Make Admin') + '</button>' +
                '<button class="btn danger sm" data-act="revoke" data-uid="' + esc(u.uid) + '" data-testid="revoke-' + esc(u.uid) + '">Revoke</button>'
              )
          )) +
          '</div></div>';
      }).join('') +
      '</div></section>' +

      // Permissions & Provider settings
      '<section class="card" data-testid="admin-settings-section">' +
      '<h2>Listener Permissions &amp; Sign-In Providers</h2>' +
      '<label class="admin-toggle"><input type="checkbox" data-setting="allowListenerMp3Download"' + (settings.allowListenerMp3Download ? ' checked' : '') + '><span><strong>Allow listeners to download raw MP3 files</strong><br><small class="muted">UI convenience guardrail (not DRM — streaming browsers can always extract played audio).</small></span></label>' +
      '<label class="admin-toggle"><input type="checkbox" data-setting="allowListenerShare"' + (settings.allowListenerShare ? ' checked' : '') + '><span><strong>Allow listeners to share songs</strong><br><small class="muted">Shows the Share option in listener menus.</small></span></label>' +
      '<label class="admin-toggle"><input type="checkbox" data-setting="appleSignInEnabled"' + (settings.appleSignInEnabled ? ' checked' : '') + '><span><strong>Show Sign in with Apple button</strong><br><small class="muted">Requires Apple provider enabled in Firebase Console (Google &amp; Email are always available).</small></span></label>' +
      '</section>' +

      // Audit log
      '<section class="card" data-testid="admin-audit-section">' +
      '<div class="admin-head-row"><h2>Recent Admin Activity</h2><button class="btn sm ghost" data-toggle-audit>' + (showAudit ? 'Hide' : 'Show (' + audit.length + ')') + '</button></div>' +
      (showAudit ? (
        '<div class="admin-list">' +
        (audit.length ? audit.map((a) =>
          '<div class="admin-row"><div class="admin-user-info"><strong>' + esc(a.action) + '</strong><span class="muted">' + esc(a.actorEmail || '') + (a.targetEmail ? ' → ' + esc(a.targetEmail) : '') + ' · ' + fmtTime(a.at) + '</span></div></div>'
        ).join('') : '<p class="muted">No activity recorded yet.</p>') +
        '</div>'
      ) : '') +
      '</section>';

    root.querySelector('[data-testid="admin-refresh"]').onclick = () => load();

    const invForm = root.querySelector('[data-testid="admin-invite-form"]');
    if (invForm) {
      invForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.currentTarget);
        const email = String(fd.get('email') || '').trim();
        const role = String(fd.get('role') || 'listener');
        try {
          await auth.adminInvite(email, role);
          toast('Invited ' + email + ' as ' + role);
          await load();
        } catch (e) { toast((e && e.message) || 'Could not add invite', { kind: 'err' }); }
      };
    }

    const copyBtn = root.querySelector('[data-testid="copy-signin-link"]');
    if (copyBtn) {
      copyBtn.onclick = async () => {
        const url = location.origin + location.pathname;
        try { await navigator.clipboard.writeText(url); toast('App link copied'); }
        catch { toast(url); }
      };
    }

    const searchInput = root.querySelector('[data-testid="admin-user-search"]');
    if (searchInput) {
      searchInput.oninput = (ev) => { search = ev.target.value; draw(); };
    }

    root.querySelectorAll('[data-del-invite]').forEach((btn) => {
      btn.onclick = async () => {
        try { await auth.adminDeleteInvite(btn.dataset.delInvite); toast('Invite canceled'); await load(); }
        catch (e) { toast((e && e.message) || 'Could not cancel invite', { kind: 'err' }); }
      };
    });

    root.querySelectorAll('[data-act]').forEach((btn) => {
      btn.onclick = async () => {
        const uid = btn.dataset.uid;
        const act = btn.dataset.act;
        const role = btn.dataset.role;
        if (act === 'revoke') {
          const ok = await confirmBox('Revoke access?', 'This signs the user out immediately and blocks access to the library.', { ok: 'Revoke', danger: true });
          if (!ok) return;
        }
        try {
          await auth.adminUserAction(uid, act, role ? { role } : {});
          toast(act === 'approve' ? 'User approved' : act === 'revoke' ? 'Access revoked' : act === 'restore' ? 'Access restored' : 'Role updated');
          await load();
        } catch (e) { toast((e && e.message) || 'Action failed', { kind: 'err' }); }
      };
    });

    root.querySelectorAll('[data-setting]').forEach((chk) => {
      chk.onchange = async () => {
        try {
          await auth.adminUpdateSettings({ [chk.dataset.setting]: chk.checked });
          toast('Setting saved');
          await load();
        } catch (e) {
          chk.checked = !chk.checked;
          toast((e && e.message) || 'Could not save setting', { kind: 'err' });
        }
      };
    });

    const audBtn = root.querySelector('[data-toggle-audit]');
    if (audBtn) audBtn.onclick = () => { showAudit = !showAudit; draw(); };
  };

  async function load() {
    if (!auth.demo && !isMultiUserAuthConfigured()) { draw(); return; }
    loading = true; err = ''; draw();
    try {
      data = await auth.adminGetDirectory();
    } catch (e) {
      err = (e && e.message) || 'Could not load admin directory';
    } finally {
      loading = false;
      draw();
    }
  }

  load();
  return { destroy() {} };
}
