// What changed, in plain words. Newest first. The top entry's notes are published in version.json so the
// "Update" pill can show them before anyone reloads. Write each note as what is different on screen, one or two
// short sentences, no history lesson.
export const CHANGELOG = [
  {
    version: '2.2.0',
    notes: [
      'The app is now called MusicMan, with the MusicMan icon (menu, title, home-screen name and icon). An icon already on your home screen keeps the old name and picture until you add it again.',
      'Song covers show up. Each song\'s picture is read from inside the file and shows in the list, on Now Playing and on the lock screen.',
      'If a song\'s file changes on Drive (a new cover, a new recording), the app notices when it opens or syncs and updates that song\'s cover and its downloaded copy by itself.',
      'Songs you downloaded before the covers went in are replaced with the new copies on Wi-Fi, or the next time you play them.',
      'New update button: when a fix goes live, a pill at the top says so. Tap What\'s new to read it, then Update to switch.',
      'The bug log\'s helper is now called MusicMan: the Send button, the hook settings and the replies all say MusicMan.',
      'Send to MusicMan no longer says it failed when it worked. If MusicMan received it but the browser could not read the reply, the ticket now shows as sent, and it is not sent a second time.',
      'The version number now sits at the bottom of the menu (and top right on a phone). Tap it to see what\'s new.',
    ],
  },
  {
    version: '2.1.0',
    notes: [
      'Your Drive library with playlists, ratings, listening stats, downloads for offline, the bug button, and cover art support.',
    ],
  },
];

export function changelogFor(version) { return CHANGELOG.find((e) => e.version === version) || null; }
