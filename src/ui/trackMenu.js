import { sunoSongUrl } from '../suno/songLink.js';
import { driveFileUrl } from '../drive/fileActions.js';

/** Items for a song's three-dot menu. */
export function trackMenuItems({ track, liked = false, offline = false, playlists = [] } = {}) {
  const items = [
    { id: 'next', label: 'Play Next', icon: 'next', testid: 'menu-play-next' },
    { id: 'queue', label: 'Add to Queue', icon: 'queue', testid: 'menu-add-queue' },
    { id: 'like', label: liked ? 'Unlike' : 'Like', icon: liked ? 'heartFill' : 'heart', testid: 'menu-like' },
    { id: 'upmaster', label: 'Upmaster this song AI', icon: 'upmaster', testid: 'menu-upmaster' },
    { id: 'edit', label: 'Edit Song Info', icon: 'edit', testid: 'menu-edit' },
  ];
  if (offline) {
    items.push({ id: 'dlfile', label: 'Download MP3', icon: 'download', testid: 'menu-download-file' });
    items.push({ id: 'dl', label: 'Remove Offline', icon: 'trash', testid: 'menu-download' });
  } else {
    items.push({ id: 'dl', label: 'Download', icon: 'download', testid: 'menu-download' });
  }
  items.push({ id: 'share', label: 'Share', icon: 'share', testid: 'menu-share' });
  if (driveFileUrl(track)) items.push({ id: 'drive', label: 'Show in Drive', icon: 'folder', testid: 'menu-show-drive' });
  if (sunoSongUrl(track)) items.push({ id: 'suno', label: 'Open in Suno', icon: 'external', testid: 'menu-open-suno' });
  items.push(
    { sep: true }, { header: 'Add to playlist' },
    ...playlists.map((p) => ({ id: 'pl:' + p.id, label: p.name, icon: 'playlist', testid: 'menu-pl' })),
    { id: 'newpl', label: 'New Playlist…', icon: 'plus', testid: 'menu-new-playlist' },
    { sep: true },
    { id: 'delete', label: 'Delete Song', icon: 'trash', danger: true, testid: 'menu-delete' },
  );
  return items;
}
