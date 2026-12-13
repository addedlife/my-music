# MusicMan — private Google Drive offline player (PWA)

Vite + vanilla ES modules. No server, no analytics; nothing loads until you sign in with Google.

- `npm run dev` / `npm run build` / `npm run preview`
- `npm test` (Vitest unit tests) · `npm run e2e` (Playwright, desktop + iPad, runs against `vite preview` with `?demo=1`)
- `?demo=1` = synthetic 30-track demo library (generated tones, no user data, no Google sign-in)
- `node scripts/generate-index.mjs <csv> <mp3-dir> <out.json>` builds `library-index.json` (kept out of git)
- `node scripts/screenshots.mjs` writes review screenshots to `screenshots-review/` (gitignored; needs a preview server on :4174)

Setup (in the app: Offline & Sync → Setup): Google Cloud project with the Drive API, OAuth consent screen in Testing with your
account as a Test User, Web OAuth client with this app's origin. Paste Client ID + Drive folder ID (the folder holding
`library-index.json` and `MP3s/`). Scopes: `drive.readonly` + `drive.file` (falls back to `drive.appdata` for player-state.json if needed).

## Cover art
Songs can carry an embedded ID3 cover (APIC). The app reads it lazily: from the downloaded copy when there is one, otherwise with a
small HTTP Range request for just the ID3 tag (no audio is fetched). Covers are cached in IndexedDB by image hash (about 30 distinct
images serve hundreds of songs), with a 160px thumbnail for lists and the full image for Now Playing; the lock screen / notification
gets 192 and 512px versions. Songs with no cover keep the generated tile. An optional `artId` per track in library-index.json
is honoured when present (tracks sharing an artId share one cover) but is never required. Demo mode (`?demo=1`) uses generated test covers.

## Metrics
Metrics are computed on the device from the synced play/skip/rating state (src/library/metrics.js): listening time (week, 30 days, 14-day trend),
rising songs, most played, most skipped and skip rate, never played, top rated vs unrated, recently played. Rows play on tap; "See all" opens the full list.

## Shipping a release (version, What's new, update button)
1. Bump `APP_VERSION` in `src/version.js` and `package.json`, and add an entry at the top of `src/changelog.js` (plain words, what is different on screen).
2. `npm test`, `npm run build`, `npx playwright test`.
3. Commit, push `main`, copy `dist/` to the `gh-pages` branch.

The build writes `version.json` (version + that entry's notes) and stamps `sw.js` with a content hash. Every open copy polls `version.json` on launch, when you come back to it and every 15 minutes; a newer version shows the **Update** pill (with What's new), and the version label in the menu keeps a dot until you update. A new service worker takes over immediately and reloads any copy too old to show the pill. Icons come from the MusicMan avatar via `python3 scripts/make-icons-from-avatar.py avatar.jpg public/`.
