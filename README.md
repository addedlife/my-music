# My Music — private Google Drive offline player (PWA)

Vite + vanilla ES modules. No server, no analytics; nothing loads until you sign in with Google.

- `npm run dev` / `npm run build` / `npm run preview`
- `npm test` (Vitest unit tests) · `npm run e2e` (Playwright, desktop + iPad, runs against `vite preview` with `?demo=1`)
- `?demo=1` = synthetic 30-track demo library (generated tones, no user data, no Google sign-in)
- `node scripts/generate-index.mjs <csv> <mp3-dir> <out.json>` builds `library-index.json` (kept out of git)
- `node scripts/screenshots.mjs` writes review screenshots to `screenshots-review/` (gitignored; needs a preview server on :4174)

Setup (in the app: Offline & Sync → Setup): Google Cloud project with the Drive API, OAuth consent screen in Testing with your
account as a Test User, Web OAuth client with this app's origin. Paste Client ID + Drive folder ID (the folder holding
`library-index.json` and `MP3s/`). Scopes: `drive.readonly` + `drive.file` (falls back to `drive.appdata` for player-state.json if needed).
