// App version. Real SemVer: a feature release bumps the middle number (and resets the last), a fix bumps the last.
// Bump this together with a new entry at the top of src/changelog.js, then build + deploy: the build publishes
// version.json (this number + that entry's notes) next to the app, and every open copy of the app polls it to
// offer the "Update" pill.
export const APP_VERSION = '1.1.0';

// The oldest build still allowed to keep running. Normally an update is an offer; raise this ONLY for a release that
// makes an older copy unsafe or broken, and those copies will update themselves without asking.
export const MIN_SAFE_VERSION = '0.0.0';
