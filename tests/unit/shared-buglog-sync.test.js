import { describe, it, expect } from 'vitest';
import { saveHookRecord, getHook, getHookRecord } from '../../src/buglog/hook.js';
import {
  SHARED_BUGLOG_MSG,
  isAllowedShamashOrigin,
  createMusicManBuglogBridge,
} from '../../src/buglog/sharedSync.js';

function makeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

describe('MusicMan 3-way shared BugLog sync', () => {
  it('pushes local hook updates to Shamash with explicit targetOrigin (never *)', () => {
    const storage = makeStorage();
    saveHookRecord({
      hooks: [{ id: 'h1', name: 'CodeGeek (live)', url: 'https://hooks.example/mm1', key: 'mm-secret-key-1111' }],
      liveId: 'h1',
      muse: { live: false, email: '' },
    }, storage, 1000);

    const posted = [];
    const bridge = createMusicManBuglogBridge({
      parentWin: { postMessage: (msg, origin) => posted.push({ msg, origin }) },
      parentOrigin: 'https://onetaskonly-app.firebaseapp.com',
      storage,
      allowLocalhost: false,
    });

    expect(bridge.pushLocalRecord()).toBe(true);
    expect(posted).toHaveLength(1);
    expect(posted[0].origin).toBe('https://onetaskonly-app.firebaseapp.com');
    expect(posted[0].origin).not.toBe('*');
    expect(posted[0].msg.type).toBe(SHARED_BUGLOG_MSG.PUSH);
    expect(posted[0].msg.config.live.url).toBe('https://hooks.example/mm1');
  });

  it('applies STATE from allowed Shamash origin without deleting older slots, and rejects spoofed origins', () => {
    const storage = makeStorage();
    saveHookRecord({
      hooks: [
        { id: 'h1', name: 'Older slot', url: 'https://hooks.example/old', key: 'old-key-1234' },
        { id: 'h2', name: 'Live slot', url: 'https://hooks.example/live', key: 'live-key-5678' },
      ],
      liveId: 'h2',
      muse: { live: false, email: '' },
    }, storage, 1000);

    const bridge = createMusicManBuglogBridge({
      parentWin: { postMessage: () => {} },
      parentOrigin: 'https://onetaskonly-app.firebaseapp.com',
      storage,
      allowLocalhost: false,
    });

    const ok = bridge.handleMessage({
      origin: 'https://onetaskonly-app.firebaseapp.com',
      data: {
        type: SHARED_BUGLOG_MSG.STATE,
        config: {
          updatedAtMs: 5000,
          updatedBy: 'shamash',
          live: { name: 'CodeGeek (new1104)', url: 'https://hooks.example/from-shamash', key: 'shamash-key-9999' },
        },
      },
    });
    expect(ok.handled).toBe(true);
    expect(getHook(storage)).toEqual({ url: 'https://hooks.example/from-shamash', key: 'shamash-key-9999' });
    // Older slot preserved!
    expect(getHookRecord(storage).hooks).toHaveLength(2);

    // Spoofed origin rejected
    const bad = bridge.handleMessage({
      origin: 'https://evil.example',
      data: {
        type: SHARED_BUGLOG_MSG.STATE,
        config: { updatedAtMs: 99999, live: { url: 'https://evil.example/h', key: 'evil-key-0000' } },
      },
    });
    expect(bad.handled).toBe(false);
    expect(bad.reason).toBe('disallowed_origin');
    expect(getHook(storage).url).toBe('https://hooks.example/from-shamash');
    expect(isAllowedShamashOrigin('*')).toBe(false);
  });
});
