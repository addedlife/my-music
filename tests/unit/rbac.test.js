import { describe, it, expect } from 'vitest';
import {
  isAdminSession,
  canUseUpmaster,
  canUseSunoExporter,
  canEditLibrary,
  canViewAdmin,
  canDownloadMp3,
  canShareSong,
  dbNameForSession,
} from '../../src/auth/roles.js';
import { trackMenuItems } from '../../src/ui/trackMenu.js';

describe('RBAC roles & trackMenu gating', () => {
  const admin = { uid: 'u-admin', role: 'admin', status: 'active', permissions: { isAdmin: true, allowMp3Download: true, allowShare: true } };
  const listener = { uid: 'u-bob', role: 'listener', status: 'active', permissions: { isAdmin: false, allowMp3Download: false, allowShare: false } };
  const listenerWithDl = { uid: 'u-bob', role: 'listener', status: 'active', permissions: { isAdmin: false, allowMp3Download: true, allowShare: true } };
  const pending = { uid: 'u-p', role: 'admin', status: 'pending' };

  it('grants admin privileges only to active admins', () => {
    expect(isAdminSession(admin)).toBe(true);
    expect(canUseUpmaster(admin)).toBe(true);
    expect(canUseSunoExporter(admin)).toBe(true);
    expect(canEditLibrary(admin)).toBe(true);
    expect(canViewAdmin(admin)).toBe(true);

    expect(isAdminSession(pending)).toBe(false);
    expect(isAdminSession(listener)).toBe(false);
    expect(canUseUpmaster(listener)).toBe(false);
    expect(canUseSunoExporter(listener)).toBe(false);
    expect(canEditLibrary(listener)).toBe(false);
    expect(canViewAdmin(listener)).toBe(false);
  });

  it('gates MP3 download & share on listener permissions', () => {
    expect(canDownloadMp3(listener)).toBe(false);
    expect(canShareSong(listener)).toBe(false);
    expect(canDownloadMp3(listenerWithDl)).toBe(true);
    expect(canShareSong(listenerWithDl)).toBe(true);
  });

  it('scopes IndexedDB name per user UID', () => {
    expect(dbNameForSession({ uid: 'abc-123' })).toBe('dmp-u-abc-123');
    expect(dbNameForSession({ uid: 'xyz-999' })).toBe('dmp-u-xyz-999');
    expect(dbNameForSession({ demoMode: '1' })).toBe('dmp-demo');
  });

  it('hides Upmaster, Edit, Delete, Drive, and Suno items from listener trackMenu', () => {
    const sampleTrack = { fileId: 'f1', title: 'Test', sunoId: 's1' };
    const listenerItems = trackMenuItems({ track: sampleTrack, offline: true, permissions: listener.permissions });
    const ids = listenerItems.map((i) => i.id).filter(Boolean);
    expect(ids).toContain('next');
    expect(ids).toContain('queue');
    expect(ids).toContain('like');
    expect(ids).not.toContain('upmaster');
    expect(ids).not.toContain('edit');
    expect(ids).not.toContain('delete');
    expect(ids).not.toContain('drive');
    expect(ids).not.toContain('suno');
    expect(ids).not.toContain('dlfile');
    expect(ids).not.toContain('share');

    const adminItems = trackMenuItems({ track: sampleTrack, offline: true, permissions: admin.permissions });
    const adminIds = adminItems.map((i) => i.id).filter(Boolean);
    expect(adminIds).toContain('upmaster');
    expect(adminIds).toContain('edit');
    expect(adminIds).toContain('delete');
    expect(adminIds).toContain('dlfile');
    expect(adminIds).toContain('share');
  });
});
