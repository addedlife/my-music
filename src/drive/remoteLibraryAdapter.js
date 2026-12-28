// Read-only library + short-lived HMAC-signed audio + per-user Firestore CRDT state adapter for Listeners.
// Implements the DriveAdapter interface so SyncManager, DownloadManager, PlayerEngine, and ArtManager work cleanly.

export class RemoteLibraryAdapter extends EventTarget {
  constructor({ authClient }) {
    super();
    this.kind = 'remote';
    this.auth = authClient;
    this._indexCache = null;
    this._indexUpdatedAt = 0;
  }

  preload() {}
  isConfigured() { return true; }
  hasValidToken() { return !!(this.auth && this.auth.session && this.auth.session.status === 'active'); }
  hasEditAccess() { return false; }
  consented() { return this.hasValidToken(); }
  connect() { return Promise.resolve(); }
  disconnect() { return this.auth.signOut(); }

  async getIndexMeta() {
    const data = await this.auth.apiFetch('/library/index');
    this._indexCache = { tracks: data.tracks || [] };
    this._indexUpdatedAt = data.updatedAt || Date.now();
    return { id: 'remote-index', modifiedTime: String(this._indexUpdatedAt), md5Checksum: String(this._indexUpdatedAt) };
  }

  async downloadJson() {
    if (!this._indexCache) await this.getIndexMeta();
    return this._indexCache;
  }

  async getExtraMeta() { return null; }
  async readExtra() { return { tracks: [], deleted: [] }; }

  async fetchAudio(fileId, signal) {
    const signed = await this.auth.apiFetch('/library/audio/' + encodeURIComponent(fileId) + '/sign', { method: 'POST' });
    const resp = await fetch(signed.url, { signal });
    if (!resp.ok) throw new Error('Audio stream failed (' + resp.status + ')');
    return resp.blob();
  }

  async fetchRange(fileId, start, end, signal) {
    const token = await this.auth.getIdToken(false);
    const url = this.auth.settings.apiBase + '/library/audio/' + encodeURIComponent(fileId);
    const resp = await fetch(url, {
      signal,
      headers: {
        Authorization: 'Bearer ' + token,
        Range: 'bytes=' + start + '-' + end,
      },
    });
    if (resp.status === 416) return new Uint8Array(0);
    if (!resp.ok && resp.status !== 206) throw new Error('Audio range failed (' + resp.status + ')');
    return new Uint8Array(await resp.arrayBuffer());
  }

  async fetchAudioRange(fileId, start, end, signal) {
    return this.fetchRange(fileId, start, end, signal);
  }

  async getStateMeta() { return { id: 'remote-state', modifiedTime: String(Date.now()) }; }
  async readState() {
    const data = await this.auth.apiFetch('/me/state');
    return data.state || null;
  }
  async writeState(state) {
    await this.auth.apiFetch('/me/state', { method: 'PUT', body: state });
    return { ok: true };
  }

  // Strict read-only enforcement for listeners:
  async listAudioFiles() { return []; }
  async writeExtra() { throw new Error('Read-only listener access'); }
  async deleteFile() { throw new Error('Read-only listener access'); }
  async updateFileMetadata() { throw new Error('Read-only listener access'); }
}
