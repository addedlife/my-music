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

## Versioning (same scheme as Shamash Pro and RabbiMetrics)
- Real SemVer `major.minor.patch` in `src/version.js` (`APP_VERSION`), mirrored in `package.json`. Major = product generation, set by hand only when the owner says so. A `feat:` release bumps minor and resets patch to 0. A `fix:`/`style:` release bumps patch only. Bump from the current value, never from a git-log count.
- Every release adds an entry at the top of `src/changelog.js` in the same commit: plain words, what is different on screen, one or two short sentences, 170 characters max, no em-dashes, no semicolons, no history ("it used to"). `npm run check:release` enforces it and `npm run build` runs it first.
- The release moment is stamped by the build (`__BUILD_TIME__`), never typed, and shown in the device's own time zone with the zone named. The commit subject ends with the version (e.g. "Song editing 2.3.0"). No git tags or GitHub releases (neither Shamash nor RabbiMetrics uses them).
- In the app: the version label (menu foot on desktop, About on Offline & Sync) opens What's new and All releases; a dot shows while an update waits; the first minutes after a reload say "Updated".

## Shipping a release
1. Bump `APP_VERSION` and `package.json`, add the changelog entry.
2. `npm test`, `npm run build` (runs the release check), `npx playwright test`.
3. Commit, push `main`, copy `dist/` to the `gh-pages` branch.

The build writes `version.json` (version, build time and that entry's notes) and stamps `sw.js` with a content hash. Every open copy polls `version.json` on launch, when you come back to it and every 15 minutes; a newer version shows the **Update** pill (with What's new). A new service worker takes over immediately and reloads any copy too old to show the pill. Icons come from the MusicMan avatar via `python3 scripts/make-icons-from-avatar.py avatar.jpg public/`.
