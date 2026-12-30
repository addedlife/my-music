// What changed, in plain words. Newest first. The top entry's notes are published in version.json so the
// "Update" pill can show them before anyone reloads, and What's new reads the rest.
// ADD AN ENTRY WITH EVERY RELEASE, in the same commit as the APP_VERSION bump (npm run check:release fails without one).
// House style (Shamash's rule, enforced by the same check): say what is different on screen, then how it works if that
// helps. One or two short sentences, 170 characters at most. No history ("it used to", "before this", "until now"),
// no em-dashes, no semicolons. This is a "what just changed" panel, not the archive: git log is that.
export const CHANGELOG = [
  {
    version: '2.39.2',
    notes: [
      'Reconnect Google Drive opens the Google sign-in window again on iPhone and iPad when the automatic connection is unavailable.',
    ],
  },
  {
    version: '2.39.1',
    notes: [
      'Opening MusicMan inside Shamash signs you in automatically.',
      'Google Drive stays connected on every device where you are signed in as the owner, so cover art and songs load without reconnecting.',
    ],
  },
  {
    version: '2.39.0',
    notes: [
      'Added MyVoice to the Upmaster picker. It sings the song in your own voice and keeps the same tune.',
    ],
  },
  {
    version: '2.38.1',
    notes: [
      'Renamed the My Voice Upmaster option to HighHartz.',
    ],
  },
  {
    version: '2.38.0',
    notes: [
      'Added My Voice to the Upmaster picker. It sings the song in your high-cry Voice and pushes it harder.',
    ],
  },
  {
    version: '2.37.7',
    notes: [
      'Updated the sign-in screen to outlined pill buttons and inputs with the Google logo on Sign in with Google.',
    ],
  },
  {
    version: '2.37.6',
    notes: [
      'Revoked accounts now switch cleanly to a "Contact the admin for access" screen with the signed-in user in the top right and Switch account.',
      'Fixed misaligned gray stack stars, locked single songs and stacks into an exact 4-column grid, and cleared the top-right user pill from the bug-log icon.',
    ],
  },
  {
    version: '2.37.5',
    notes: [
      'Aligned stars and action buttons into fixed vertical columns across stacks and single songs, with faded stack stars for "up to" ratings.',
      'Expanded Now Playing view now wraps long song titles across multiple lines instead of cutting them off.',
    ],
  },
  {
    version: '2.37.4',
    notes: [
      'Fixed album art not loading on listener accounts by exposing range reads on the remote library adapter.',
    ],
  },
  {
    version: '2.37.3',
    notes: [
      'Made MusicMan blue stars slightly larger and overlapping yellow stars slightly smaller so the blue border stands out clearly.',
    ],
  },
  {
    version: '2.37.2',
    notes: [
      'Fixed song messages failing with "Load failed" when submitting.',
    ],
  },
  {
    version: '2.37.1',
    notes: [
      'Library header now shows the signed-in user with a shield icon for admins only, and Settings no longer shows a Listener role pill.',
    ],
  },
  {
    version: '2.37.0',
    notes: [
      'Fixed Hebrew song titles clipping on the left in Safari.',
      'Added an inline message icon on every song to message MusicMan and save personal notes, with filled icons and unread dots for admins.',
    ],
  },
  {
    version: '2.36.1',
    notes: [
      'Collapsed song stacks now show the highest star rating and heart contained inside (yellow, blue, or overlaid).',
    ],
  },
  {
    version: '2.36.0',
    notes: [
      'Highest Rated now combines your stars and MusicMan’s blue stars by default, with a Settings toggle to split them.',
      'Hebrew song titles now start on the left right after the icon, with any English sub-notes after a dash on the right.',
    ],
  },
  {
    version: '2.35.2',
    notes: [
      'Hidden MusicMan’s Rating sort option whenever Show MusicMan’s Ratings is turned off.',
    ],
  },
  {
    version: '2.35.1',
    notes: [
      'Fixed blue MusicMan stars not rendering on song rows.',
    ],
  },
  {
    version: '2.35.0',
    notes: [
      'Blue MusicMan stars and hearts now sit directly behind the regular stars and hearts with a blue border when ratings overlap.',
      'Extra filter pills moved into a cleaner, more spacious Filters popup.',
    ],
  },
  {
    version: '2.34.3',
    notes: [
      'Listener accounts now start with Show MusicMan’s Ratings turned on and the Library sorted by MusicMan’s star ratings by default.',
    ],
  },
  {
    version: '2.34.2',
    notes: [
      'Moved the Show MusicMan’s Ratings pill to the front of the Library bar so listener accounts see it immediately on phones without swiping.',
    ],
  },
  {
    version: '2.34.1',
    notes: [
      'Fixed the Account card in Settings so long email addresses stay neatly inside the card instead of overlapping the Sync card.',
    ],
  },
  {
    version: '2.34.0',
    date: '2026-12-27',
    notes: [
      'Added a Show MusicMan’s Ratings pill for listener accounts with a Yes/No popup, synced blue stars and blue heart, and blue plus yellow star rating filters.',
    ],
  },
  {
    version: '2.33.2',
    date: '2026-12-27',
    notes: [
      'Fixed iPhone and iPad sign-in loop by using popup sign-in with local persistence and opening the library directly without a page reload.',
    ],
  },
  {
    version: '2.33.1',
    date: '2026-12-27',
    notes: [
      'Connected live multi-user sign-in out of the box so Google and Email/Password accounts work immediately on every device.',
    ],
  },
  {
    version: '2.33.0',
    date: '2026-12-27',
    title: 'Multi-user sign-in, listener accounts, and Admin page',
    notes: [
      'Added Google, Apple, and Email sign-in with an Admin page to invite, approve, or revoke listeners while keeping Upmaster and Suno tools admin-only.',
    ],
  },
  {
    version: '2.32.0',
    date: '2026-12-27',
    title: 'Slower, juicier Apple stack spring',
    notes: [
      'Tuned stack expand, collapse, and vertical row glide to a slower (~560–620 ms), bouncier iOS spring curve with wider card-by-card cascade stagger.'
    ]
  },
  {
    version: '2.31.0',
    notes: [
      'Song stacks now match Apple Notifications: separate rounded glass cards fan out from behind the top card while songs below glide smoothly down and back up.',
    ],
  },
  {
    version: '2.30.0',
    notes: [
      'Aligned the top-right theme and bug buttons below the status bar on one row, and added a smooth fade and divider so filter pills never look chopped off.',
    ],
  },
  {
    version: '2.29.0',
    notes: [
      'Stack cover art now aligns pixel-for-pixel with regular songs, and expanding or collapsing a stack plays a smooth Apple-style swoop animation.',
    ],
  },
  {
    version: '2.28.0',
    notes: [
      'Stack now groups songs by main title across remixes, dry mixes, upmasters, and Hebrew nikud, with cleaner layered cards and unified expanded groups.',
    ],
  },
  {
    version: '2.27.0',
    notes: [
      'Suno Exporter in Settings now uses a clean action bar with Scan New when idle, a header Status Check refresh icon, a failed-songs banner, and a Controls dropdown.',
    ],
  },
  {
    version: '2.26.0',
    notes: [
      'Every song row now shows its play count inline with a play icon and number across your library and playlists.',
      'Library has a Stack button that groups songs sharing a name into expandable Apple-notification-style stacks.',
    ],
  },
  {
    version: '2.25.0',
    notes: [
      'Suno Exporter in Settings now labels Refresh as Status Check, notes under Restart that it starts from untouched songs, and adds Retry Failed to re-queue failed songs.',
    ],
  },
  {
    version: '2.24.0',
    notes: [
      'Settings has Download Folder to pick a Downloads location, auto-save MP3s into a MusicMan subfolder, and browse saved files.',
    ],
  },
  {
    version: '2.23.0',
    notes: [
      'The song menu has Show in Drive to open that exact file in Google Drive, and Share to share the MP3 file or open Drive share.',
      'Download saves the real MP3 file to your Downloads folder in addition to caching it for offline play.',
    ],
  },
  {
    version: '2.22.0',
    notes: [
      'Songs being upmastered show a pulsing glow on the Upmaster icon, then turn bright green with a green dot next to the title until played.',
      'Tap a green Upmaster icon to jump to the new song on Suno or here in MusicMan, or start another upmaster pass.',
    ],
  },
  {
    version: '2.21.0',
    notes: [
      'Each song has an Upmaster this song AI icon next to the heart. Tap it to confirm, pick options or type notes, and send to MusicManager.',
      'Settings has MusicManager AI to save live bot webhook accounts and keys that follow your Google Drive sign-in.',
    ],
  },
  {
    version: '2.20.0',
    notes: [
      'The song menu has Open in Suno. It opens that song on Suno in a new tab when the song has a Suno ID.',
    ],
  },
  {
    version: '2.19.0',
    notes: [
      'Settings Suno Exporter has Send Logs. It asks the Surface to share the latest exporter log with MusicManager, even while paused or stopped.',
      'The card says Sending logs while it waits, then Logs sent to MusicManager with how long ago the logs arrived.',
    ],
  },
  {
    version: '2.18.0',
    notes: [
      'Settings Stay signed in to Google Drive uses everyday language, shows if this device is linked, and tucks manual setup under Advanced.',
      'Suno Exporter shows live and average uploads per hour from active time, with Pause, Resume, Start, Stop, Restart and Refresh.',
    ],
  },
  {
    version: '2.17.0',
    notes: [
      'Settings has a Suno Exporter card that reads the Surface heartbeat from Google Drive, so phone, iPad and Surface all see progress and controls.',
      'Pause, Resume, Start, Stop, Restart and Retry Failed write a Drive command. A heartbeat older than 90 seconds shows Offline, with Refresh.',
    ],
  },
  {
    version: '2.16.0',
    notes: [
      'Filters lists Models as a vertical multi-select. Each model has its own row and checkbox, and the list scrolls when there are many models.',
    ],
  },
  {
    version: '2.15.0',
    notes: [
      'Library sort has Recently Uploaded, which lists the latest uploads first from each song upload time.',
      'Sort and Filters menus use a solid background so every option stays easy to read over the song list.',
    ],
  },
  {
    version: '2.14.0',
    notes: [
      'Google Drive stays signed in across iPhone app restarts. MusicMan refreshes the Drive token from a saved persistent session, so the hourly reconnect popup stays away.',
      'Open a pairing link once, or paste the session token in Settings under Persistent Drive Sign-In. Disconnect there to unlink this device.',
    ],
  },
  {
    version: '2.13.0',
    notes: [
      'Just-added dots use the Drive upload time, so newly exported songs get the orange mark even when the Suno created date is older.',
      'Track rows show a tiny uploaded 5m ago label from the Drive upload time, omitted when that time is unknown.',
      'Offline downloads run up to six songs at once, and the progress bar moves as bytes arrive.',
    ],
  },
  {
    version: '2.12.0',
    notes: [
      'Pull down on Library to refresh. Newly exported songs appear at once, with a small dot for five hours or until played.',
      'Google Drive stays signed in across refresh. A still-valid token is reused, and a silent refresh runs before any reconnect prompt.',
    ],
  },
  {
    version: '2.11.1',
    notes: [
      'Suno songs whose file records no model version now show "Suno (version not recorded)" instead of "Suno unknown", in the list, Now Playing and the Models picker.',
    ],
  },
  {
    version: '2.11.0',
    notes: [
      'Filters now has a multi-select Models picker so you can pick any combination of models at once, with a selected count and one-tap All reset.',
      'The Unrated pill and star-rating filter clear each other automatically so switching to Unrated always shows every unrated song, played or not.',
    ],
  },
  {
    version: '2.10.2',
    notes: [
      'Songs play reliably on iPhone and Safari with verified audio MIME types, fresh in-memory audio blobs, and automatic retry when a cached copy or network request hiccups.',
    ],
  },
  {
    version: '2.10.1',
    notes: [
      'Now Playing has a Style tab between Lyrics and Up Next that shows the song\'s style note, with a Copy button to copy it.',
    ],
  },
  {
    version: '2.10.0',
    notes: [
      'Filters has a Source choice, All, SongGenerator or Suno, and Suno songs made outside SongGenerator always stay in the library after syncing.',
      'The next songs in your queue load early, so there is no gap between songs, and a saved copy plays right away even when Drive has a newer one.',
      'More streamed songs stay cached, up to 50 songs or about 250 MB, and the Google Drive sign-in lasts through closing the app.',
      'New songs added to your Drive library show up on their own within about a minute while MusicMan is open.',
    ],
  },
  {
    version: '2.9.0',
    notes: [
      'The Library has an Unrated pill. It lists every song with no stars, played or not, so you can grade them.',
      'Previous goes back to the song that really played before, in any shuffle or filter mode, and restarts a song that is more than 3 seconds in.',
      'The bug log button is now just Send. Send settings (the gear) save several bot credentials and mark one live, plus an optional Muse email.',
      'With Muse live, Send also opens an email draft to Muse with the open tickets written in. The ticket text is copied too.',
      'The bug log footer has Copy live tickets and View all tickets, a searchable list of every open and resolved ticket. The other export options are gone.',
      'Deleting the song in Now Playing keeps the sheet open and moves on to the next song.',
    ],
  },
  {
    version: '2.8.1',
    notes: [
      'Library list rows now show where a song came from too, like Suno 4.5 (via SG Fusion).',
    ],
  },
  {
    version: '2.8.0',
    notes: [
      'Now Playing shows where a song came from, like Suno 4.5 (chirp-auk, via SG Fusion), under the title. Older songs say the model was not recorded.',
      'Long song titles stay inside the phone screen, and the view snaps back to the left edge if anything ever shifts it.',
      'The bug log button now uses the same icon color as the other round buttons.',
    ],
  },
  {
    version: '2.7.2',
    notes: [
      'Devices that saved the wrong sign-in ID now repair it by themselves on open.',
    ],
  },
  {
    version: '2.7.1',
    notes: [
      'Google sign-in works again. One wrong character in the built-in sign-in ID is corrected.',
    ],
  },
  {
    version: '2.7.0',
    notes: [
      'Delete Song is in the song menu. It moves the Drive file to the trash and takes the song out of your library and playlists.',
      'Drive thumbnails finish once and stay done. Songs with no cover are remembered and skipped, and failed ones wait for the button.',
    ],
  },
  {
    version: '2.6.0',
    notes: [
      'No more setup screen. Your Drive sign-in is built in, so signing in with Google is the only step.',
      'The bug log hook key is saved once and follows your Drive sign-in. Reloads and new devices keep it.',
    ],
  },
  {
    version: '2.5.4',
    notes: [
      'Double-tapping no longer zooms the page, and pinching does not zoom either, so MusicMan feels like a regular app.',
      'Quick taps no longer select text. Tapping a text box no longer zooms in. Double-tap a title to edit it still works.',
    ],
  },
  {
    version: '2.5.3',
    notes: [
      'The Offline & Sync tab is now Settings, with a gear icon. Everything on it is the same.',
      'Settings stays where you scrolled while thumbnails, downloads and sync update. Metrics and Playlists keep their place too.',
    ],
  },
  {
    version: '2.5.2',
    notes: [
      'No grey bar on the song list. The playing song is marked by its moving bars and colored title, and a tap only lights a row for a moment.',
      'Send to MusicMan says plainly when the webhook URL and key are missing on this device, and where to paste them again.',
    ],
  },
  {
    version: '2.5.1',
    notes: [
      'Listening time on Metrics now agrees. This week and the last 30 days count the whole time you listened to each song, not just the first half minute.',
      'Past listening is corrected once, so the week and month numbers match the total at the top.',
    ],
  },
  {
    version: '2.5.0',
    notes: [
      'Drive thumbnails. Once editing is allowed, the app puts each song cover on its file in Google Drive, so Drive shows the cover too.',
      'Only the file details change. The song itself and its file id stay the same.',
      'It runs quietly in the background, a few songs at a time, and picks up where it stopped.',
      'When a cover changes on Drive, or a song edit changes it, the Drive thumbnail is updated too.',
      'Offline and Sync shows progress, like Drive thumbnails 120/717, and has a Set Drive thumbnails now button.',
    ],
  },
  {
    version: '2.4.0',
    notes: [
      'Double-tap a song title to edit it. It works on the list rows and on the big title in Now Playing, and opens the Song Info sheet.',
      'Song Info edits title, artist, album, genre, lyrics and instrumental. It saves into the MP3 itself in your Drive and keeps the cover art.',
      'The first save asks Google once for permission to edit your files. Until you allow it, edits stay on this device and show right away.',
      'Edits made offline wait in line and save by themselves. Offline and Sync shows how many are waiting and has an Allow editing button.',
      'Editing from the three dots menu still works too, as Edit Song Info.',
    ],
  },
  {
    version: '2.3.0',
    notes: [
      'New side strip on the Library list. Drag your finger down the right edge to fly through your songs, with a big bubble showing where you are.',
      'Sorted by Title, the strip is an A to Z index (# for numbers and symbols, and an alef for Hebrew titles). Tap or drag a letter to jump there.',
      'On the other sorts the same strip scrubs the whole list, and the bubble tells you the month, rating, play count or length you are passing.',
      'The strip hides itself on short lists and fits phone, iPad and desktop screens.',
    ],
  },
  {
    version: '2.2.0',
    notes: [
      'The app is now MusicMan, with a new icon. A home-screen icon you already added keeps its old name and picture until you add it again.',
      'Song covers show. Each picture is read from inside the song file and appears in lists, on Now Playing and on the lock screen.',
      'When a song file changes on Drive, such as a new cover, the app notices on open or sync and updates that song and its downloaded copy.',
      'Songs downloaded before covers went in are replaced with the new copies on Wi-Fi, or the next time you play them.',
      'New update button. When a fix goes live a pill at the top says so. Tap What\'s new to read it, then Update.',
      'The version number sits at the bottom of the menu, with the time it was released. Tap it to see what\'s new and past releases.',
      'Send to MusicMan no longer says it failed when it worked. If the reply cannot be read the ticket shows as sent, and is never sent twice.',
      'The bug log helper is now called MusicMan in the Send button, the hook settings and the replies.',
    ],
  },
  {
    version: '2.1.0',
    notes: [
      'Your Drive library with playlists, ratings, listening stats, offline downloads, the bug button and cover art support.',
    ],
  },
];

export function changelogFor(version) { return CHANGELOG.find((e) => e.version === version) || null; }
