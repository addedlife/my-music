import { describe, it, expect } from 'vitest';
import { DEFAULT_CONFIG, mergeConfig, getConfig } from '../../src/ui/setup.js';

const mem = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

describe('built-in Drive sign-in config', () => {
  it('defaults fill in when nothing is saved, so no device asks for IDs', () => {
    expect(mergeConfig(null)).toEqual(DEFAULT_CONFIG);
    expect(mergeConfig({})).toEqual(DEFAULT_CONFIG);
    expect(mergeConfig({ clientId: '  ', folderId: '' })).toEqual(DEFAULT_CONFIG);
    expect(getConfig(mem())).toEqual(DEFAULT_CONFIG);
    expect(DEFAULT_CONFIG.clientId).toMatch(/\.apps\.googleusercontent\.com$/);
    expect(DEFAULT_CONFIG.folderId.length).toBeGreaterThan(10);
  });
  it('saved values win over defaults, field by field', () => {
    expect(mergeConfig({ clientId: ' mine ', folderId: 'folder1' })).toEqual({ clientId: 'mine', folderId: 'folder1' });
    expect(mergeConfig({ folderId: 'folder1' })).toEqual({ clientId: DEFAULT_CONFIG.clientId, folderId: 'folder1' });
    const st = mem({ 'dmp:config': JSON.stringify({ clientId: 'abc', folderId: 'def' }) });
    expect(getConfig(st)).toEqual({ clientId: 'abc', folderId: 'def' });
  });
  it('broken saved JSON falls back to defaults', () => {
    expect(getConfig(mem({ 'dmp:config': '{nope' }))).toEqual(DEFAULT_CONFIG);
  });
});
