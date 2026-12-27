# MusicMan Multi-User Backend (Firebase Cloud Functions v2 + Firestore)

Hardened multi-user backend for MusicMan (audited by RedTeam, all 12 Critical/High/Medium findings fixed).

## Deploy to `onetaskonly-app`

1. In Firebase Console (`onetaskonly-app` -> Authentication -> Sign-in method):
   - Enable **Google**
   - Enable **Email/Password**
   - Optional: Enable **Apple** (requires Apple Developer Services ID + private key)
   - Under **Authorized domains**, ensure `addedlife.github.io` and `onetaskonly-app.web.app` are listed.
2. Set the 4 Secret Manager secrets once:
   ```bash
   firebase functions:secrets:set MUSICMAN_DRIVE_CLIENT_ID --project onetaskonly-app
   firebase functions:secrets:set MUSICMAN_DRIVE_CLIENT_SECRET --project onetaskonly-app
   firebase functions:secrets:set MUSICMAN_DRIVE_REFRESH_TOKEN --project onetaskonly-app
   firebase functions:secrets:set MUSICMAN_AUDIO_HMAC_SECRET --project onetaskonly-app
   ```
3. Merge `backend/firestore.musicman.rules` into your project's `firestore.rules` and deploy:
   ```bash
   firebase deploy --only functions:musicmanApi,firestore:rules --project onetaskonly-app
   ```
4. Once `musicmanApi` is live, retire or lock down the legacy `musicmanAuth` function so Drive tokens are only served via `POST /admin/drive-token` to verified Admin Firebase ID tokens.
