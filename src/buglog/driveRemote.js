// Drive side of the bug log, built on the existing adapter's token + request(). With drive.file the app
// can read and rewrite only files it created, which is exactly bug-log.json and the screenshots it uploads.
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const LOG_NAME = 'bug-log.json';
export const LOG_ID_KEY = 'dmp:buglogFileId';

export function driveRemote(adapter) {
  return {
    find: () => adapter.findAppFile(LOG_NAME, LOG_ID_KEY),
    read: (id) => adapter.downloadJson(id),
    write: (obj, id) => adapter.writeAppFile(LOG_NAME, LOG_ID_KEY, obj, id),
    async uploadShot(name, blob) {
      const boundary = 'dmpshot' + Math.random().toString(36).slice(2);
      const meta = { name, mimeType: blob.type || 'image/jpeg', parents: [adapter.useAppData ? 'appDataFolder' : adapter.folderId] };
      const body = new Blob(['--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: ' + (blob.type || 'image/jpeg') + '\r\n\r\n', blob, '\r\n--' + boundary + '--']);
      return adapter.json(UPLOAD + '/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body });
    },
  };
}
export const canSync = (adapter) => !!adapter && adapter.kind === 'google' && typeof adapter.findAppFile === 'function' && adapter.hasValidToken();
