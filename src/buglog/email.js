// Send to Muse by email, from a static site with no server and no mail login.
// The practical way is a mailto: link: the tap opens the owner's own mail app with the tickets already written, and
// the owner presses Send there. Nothing is sent by the page itself, so there is no address, key or mail API in the app.
// The address is typed once in Send settings and follows the Drive sign-in. The full text also goes to the clipboard,
// because a mailto: link has a length limit (about 2,000 characters in some mail apps).
import { copyForTeam } from './handoff.js';

export const MAX_HREF = 1900;
const crlf = (s) => String(s).replace(/\r?\n/g, '\r\n');

export function museEmailDraft({ to, bugs, appVersion = '', maxHref = MAX_HREF } = {}) {
  const list = Array.isArray(bugs) ? bugs : [];
  const n = list.length;
  const subject = 'MusicMan tickets to fix (' + n + ')';
  const hrefOf = (body) => 'mailto:' + encodeURIComponent(String(to || '').trim()).replace(/%40/g, '@') + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(crlf(body));
  const fullText = copyForTeam(list, { appVersion });
  let body = fullText; let shortened = false;
  if (hrefOf(body).length > maxHref) {
    shortened = true;
    for (let k = n - 1; k >= 1; k--) {
      body = copyForTeam(list.slice(0, k), { appVersion }) + '\n\n…and ' + (n - k) + ' more. The full list is on your clipboard.';
      if (hrefOf(body).length <= maxHref) break;
    }
    if (hrefOf(body).length > maxHref) { // even one ticket is too long: cut it
      body = fullText.slice(0, 600) + '…\n\nThe full text is on your clipboard.';
      while (body.length > 80 && hrefOf(body).length > maxHref) body = body.slice(0, Math.floor(body.length * 0.8)) + '…';
    }
  }
  return { href: hrefOf(body), subject, body, fullText, shortened };
}
