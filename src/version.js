// ─────────────────────────────────────────────────────────────────────────────
// The app version: one constant, the same protocol as Shamash Pro and RabbiMetrics.
// Real SemVer, each level resets the ones below it:
//   major  product generation. Set by hand, only when the owner declares one (2 = the Drive-library player).
//   minor  feature releases since the last major. A feat: release bumps this and resets patch to 0.
//   patch  fix/polish releases since the last minor. A fix: or style: release bumps this only.
// Bump on EVERY release and add its notes to the top of src/changelog.js in the same commit
// (npm run check:release enforces it, and npm run build runs that check).
// Do not recompute from the git log. Read the value below and bump from there:
//   feat -> (major).(minor+1).0      fix/style -> (major).(minor).(patch+1)
// Also keep package.json's "version" equal to this (the check enforces that too).
// The release moment is stamped by the build (vite defines __BUILD_TIME__); nothing is typed.
// ─────────────────────────────────────────────────────────────────────────────
export const APP_VERSION = '2.13.0';

// The oldest build still allowed to keep running. A copy below it updates itself instead of offering.
// Raise it ONLY for a release that makes an older copy unsafe or broken.
export const MIN_SAFE_VERSION = '0.0.0';

// The real build time (ISO, UTC), absolute. Every time is printed in the DEVICE's own time zone, with the zone named.
export const BUILD_TIME = typeof __BUILD_TIME__ !== 'undefined' && __BUILD_TIME__ ? __BUILD_TIME__ : null;

const toDate = (when) => { const d = new Date(when); return Number.isNaN(d.getTime()) ? null : d; };

/** "12:08 PM" on the device's clock. timeZone is for tests. */
export function localTime(when, { timeZone } = {}) {
  const d = toDate(when);
  return d ? new Intl.DateTimeFormat(undefined, { timeZone, hour: 'numeric', minute: '2-digit' }).format(d) : '';
}
/** "Dec 13, 2026, 3:20 PM EST" on the device's clock. */
export function localStamp(when, { year = true, zone = true, timeZone } = {}) {
  const d = toDate(when);
  if (!d) return '';
  return new Intl.DateTimeFormat(undefined, { timeZone, month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), hour: 'numeric', minute: '2-digit', ...(zone ? { timeZoneName: 'short' } : {}) }).format(d);
}
/** The release moment of THIS build, or '' outside a build. */
export const releaseLabel = () => (BUILD_TIME ? localStamp(BUILD_TIME) : '');
/** "v2.2.0 · Dec 13, 2026, 3:20 PM EST" */
export const versionLabel = () => ['v' + APP_VERSION, releaseLabel()].filter(Boolean).join(' · ');
