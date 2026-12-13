import { modal, artHtml, toast } from './components.js';
import { icon } from './icons.js';
import { escapeHtml } from '../utils/normalize.js';

// "Song Info" sheet: edits go into the MP3 file in Drive (via EditManager).
export async function openEditSheet(ctx, fileId) {
  const t = ctx.store.byId.get(fileId); if (!t) return;
  const init = { title: t.title || '', artist: t.artist || '', album: t.album || '', style: t.style || '', lyrics: t.lyrics || '', instrumental: !!t.instrumental };
  const field = (name, label, val, { area = false, rows = 3, ph = '' } = {}) => '<label class="ed-f"><span class="ed-l">' + label + '</span>' +
    (area ? '<textarea class="field ed-area" name="' + name + '" rows="' + rows + '" dir="auto" data-testid="edit-' + name + '" placeholder="' + escapeHtml(ph) + '">' + escapeHtml(val) + '</textarea>'
      : '<input class="field" name="' + name + '" dir="auto" data-testid="edit-' + name + '" placeholder="' + escapeHtml(ph) + '" value="' + escapeHtml(val) + '">') + '</label>';
  const body = '<div class="ed">' +
    '<div class="ed-head">' + artHtml(t, 'md') + '<div class="ed-meta"><b dir="auto">' + escapeHtml(t.title) + '</b><span class="muted small">' + escapeHtml([t.archive, t.durationText].filter(Boolean).join(' · ')) + '</span><span class="muted small ed-file" dir="auto">' + escapeHtml(t.filename || '') + '</span></div></div>' +
    '<div class="ed-group">' + field('title', 'Title', init.title) + field('artist', 'Artist', init.artist, { ph: 'Artist' }) + field('album', 'Album', init.album, { ph: 'Album' }) + '</div>' +
    '<div class="ed-group">' + field('style', 'Genre / Style', init.style, { area: true, rows: 2 }) +
    '<label class="ed-switch"><span>Instrumental</span><input type="checkbox" name="instrumental" data-testid="edit-instrumental"' + (init.instrumental ? ' checked' : '') + '><i aria-hidden="true"></i></label></div>' +
    '<div class="ed-group">' + field('lyrics', 'Lyrics', init.lyrics, { area: true, rows: 8 }) + '</div>' +
    '<p class="muted small ed-note">' + icon('cloud', 14) + ' Saved into the song file in your Google Drive' + (ctx.edits.isPending(fileId) ? ' · earlier changes still syncing' : '') + '.</p></div>';
  let saved = null;
  await modal({ title: 'Song Info', body, wide: true, testid: 'edit-sheet', actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'save', label: 'Save', primary: true, testid: 'edit-save' }],
    onMount: (root, close) => {
      const touched = new Set();
      root.addEventListener('input', (e) => { if (e.target.name) touched.add(e.target.name); });
      // Prefill Artist/Album/etc. from the file itself (the source of truth) when we can read its tag.
      ctx.edits.readCurrentTags(fileId).then((tags) => {
        if (!tags || !root.isConnected) return;
        const fromTag = { title: tags.title, artist: tags.artist, album: tags.album, style: tags.genre, lyrics: tags.lyrics };
        for (const [k, v] of Object.entries(fromTag)) {
          if (!v || touched.has(k)) continue;
          const el = root.querySelector('[name="' + k + '"]'); if (!el) continue;
          el.value = v; init[k] = v;
        }
        if (tags.txxx && tags.txxx.Instrumental && !touched.has('instrumental')) { const v = /^yes|true|1$/i.test(tags.txxx.Instrumental); root.querySelector('[name="instrumental"]').checked = v; init.instrumental = v; }
      });
      const saveBtn = root.querySelector('[data-testid="edit-save"]');
      saveBtn.onclick = (ev) => {
        ev.stopPropagation();
        const val = (n) => root.querySelector('[name="' + n + '"]');
        const now = { title: val('title').value.trim(), artist: val('artist').value.trim(), album: val('album').value.trim(), style: val('style').value.trim(), lyrics: val('lyrics').value.replace(/\s+$/, ''), instrumental: val('instrumental').checked };
        if (!now.title) { val('title').focus(); toast('A song needs a title', { kind: 'err' }); return; }
        const changes = {};
        for (const k of Object.keys(now)) if (now[k] !== (typeof init[k] === 'string' ? init[k].trim() : init[k])) changes[k] = now[k];
        saved = changes;
        // Ask Google for edit permission right here, inside the tap, so its window is allowed to open.
        const needAccess = Object.keys(changes).length && ctx.adapter.hasValidToken() && ctx.adapter.hasEditAccess && !ctx.adapter.hasEditAccess();
        const access = needAccess ? ctx.actions.allowEditing({ quiet: true }) : null;
        close({ action: 'save' });
        ctx.actions.saveEdit(fileId, changes, access);
      };
    } });
  return saved;
}
