// Settings card: keep Google Drive signed in on this device without hourly reconnects.
import { escapeHtml } from '../utils/normalize.js';
import { icon } from './icons.js';

export const PROXY_LINKED_STATUS = 'Connected — staying signed in automatically';
export const PROXY_UNLINKED_STATUS = 'Not linked yet';
export const PROXY_CARD_TITLE = 'Stay signed in to Google Drive';

export function renderProxySignInPanel({ linked = false, manualOpen = false, tokenValue = '' } = {}) {
  const status = linked
    ? '<span class="dot ok"></span>' + PROXY_LINKED_STATUS
    : '<span class="dot"></span>' + PROXY_UNLINKED_STATUS;
  const next = linked
    ? ''
    : '<p class="muted small" data-testid="proxy-next">Open your MusicMan pairing link on this device. One tap sets it up automatically.</p>';
  const disconnect = linked
    ? '<div class="row-btns"><button class="btn ghost sm" data-o="proxy-disconnect" data-testid="proxy-disconnect">Disconnect this device</button></div>'
    : '';
  const open = manualOpen ? ' open' : '';
  const value = tokenValue ? ' value="' + escapeHtml(tokenValue) + '"' : '';
  return '<section class="panel" data-testid="proxy-signin">' +
    '<h2 class="sec-h">' + icon('link', 18) + PROXY_CARD_TITLE + '</h2>' +
    '<p class="conn" data-testid="proxy-status">' + status + '</p>' +
    '<p class="muted small">Keeps Google Drive connected on this device, so you are not asked to sign in again every hour.</p>' +
    next +
    disconnect +
    '<details class="sx-fold" data-testid="proxy-manual"' + open + '>' +
      '<summary>Manual setup (advanced)</summary>' +
      '<ol class="proxy-steps muted small">' +
        '<li>Copy the sign-in code from the pairing page, or from a device that is already linked.</li>' +
        '<li>Paste it in the box below.</li>' +
        '<li>Tap Save to keep this device signed in.</li>' +
      '</ol>' +
      '<label class="lbl">Sign-in code<input class="field" data-testid="proxy-token" placeholder="Paste the sign-in code" autocomplete="off" spellcheck="false"' + value + '></label>' +
      '<div class="row-btns"><button class="btn primary sm" data-o="proxy-save" data-testid="proxy-save">Save and stay signed in</button></div>' +
    '</details>' +
  '</section>';
}
