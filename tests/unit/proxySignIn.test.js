import { describe, it, expect } from 'vitest';
import {
  renderProxySignInPanel, PROXY_LINKED_STATUS, PROXY_UNLINKED_STATUS, PROXY_CARD_TITLE,
} from '../../src/ui/proxySignIn.js';

describe('plain-English Drive stay-signed-in card', () => {
  it('shows the unlinked state with a collapsed Manual setup (advanced) disclosure', () => {
    const html = renderProxySignInPanel({ linked: false });
    expect(html).toContain(PROXY_CARD_TITLE);
    expect(html).toContain(PROXY_UNLINKED_STATUS);
    expect(html).toContain('Keeps Google Drive connected on this device');
    expect(html).toContain('every hour');
    expect(html).toContain('Open your MusicMan pairing link on this device');
    expect(html).toContain('Manual setup (advanced)');
    expect(html).toContain('data-testid="proxy-manual"');
    expect(html).not.toContain(' open');
    expect(html).not.toContain('Disconnect this device');
    expect(html).not.toContain('this iPhone');
    expect(html).not.toContain('session token');
    expect(html).not.toContain('Paste session token');
    expect(html).not.toContain('persistent proxy');
  });

  it('shows the linked state with Disconnect this device', () => {
    const html = renderProxySignInPanel({ linked: true });
    expect(html).toContain(PROXY_LINKED_STATUS);
    expect(html).toContain('Disconnect this device');
    expect(html).toContain('data-testid="proxy-disconnect"');
    expect(html).not.toContain('Not linked yet');
    expect(html).not.toContain('this iPhone');
    expect(html).not.toContain('session token');
  });

  it('keeps Manual setup open and restores a typed sign-in code when asked', () => {
    const html = renderProxySignInPanel({ linked: false, manualOpen: true, tokenValue: 'abc<1>' });
    expect(html).toContain('data-testid="proxy-manual" open');
    expect(html).toContain('value="abc&lt;1&gt;"');
    expect(html).toContain('Paste the sign-in code');
    expect(html).toContain('Save and stay signed in');
  });
});
