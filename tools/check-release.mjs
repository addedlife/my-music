// The release record. `node tools/check-release.mjs`: plain node, no build. Same rules as Shamash Pro and RabbiMetrics.
// Every version ships with notes (src/changelog.js) because the "Version X is ready" pill and the What's new sheet read
// them, and a release without them shows an empty box. The release moment is never typed: it comes from the build.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_VERSION, localStamp, localTime } from '../src/version.js';
import { CHANGELOG, changelogFor } from '../src/changelog.js';
import { isNewer } from '../src/update/updateWatcher.js';

const entry = changelogFor(APP_VERSION);
assert.ok(entry, 'src/changelog.js has no entry for ' + APP_VERSION);
assert.ok(entry.notes.length, 'the ' + APP_VERSION + ' entry has no notes');
assert.equal(CHANGELOG[0].version, APP_VERSION, 'the newest changelog entry must be the current version');
for (let i = 1; i < CHANGELOG.length; i += 1) assert.ok(isNewer(CHANGELOG[i - 1].version, CHANGELOG[i].version), 'changelog out of order at ' + CHANGELOG[i].version);
assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/, 'APP_VERSION must be major.minor.patch');
const BANNED = [/\u2014/, /;/, /\bit used to\b/i, /\bbefore this\b/i, /\buntil now\b/i, /\bfor months\b/i];
for (const { version, notes } of CHANGELOG) for (const note of notes) {
  assert.ok(note.length <= 170, version + ': note over 170 characters: ' + note);
  for (const re of BANNED) assert.doesNotMatch(note, re, version + ': note breaks house style (' + re + '): ' + note);
}
console.log('ok    ' + APP_VERSION + ' has notes, in order and in house style');

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
assert.equal(pkg.version, APP_VERSION, 'package.json "version" must equal APP_VERSION in src/version.js');
console.log('ok    package.json matches APP_VERSION');

assert.equal(localTime('2026-10-07T16:08:00Z', { timeZone: 'America/New_York' }), '12:08 PM');
assert.equal(localTime('2026-10-07T16:08:00Z', { timeZone: 'America/Los_Angeles' }), '9:08 AM');
assert.match(localStamp('2026-12-01T17:00:00Z', { timeZone: 'America/New_York' }), /^Dec 1, 2026,? (at )?12:00 PM EST$/);
const version = readFileSync(new URL('../src/version.js', import.meta.url), 'utf8');
assert.doesNotMatch(version, /APP_VERSION_AT\s*=/, 'the release moment comes from the build, not a typed constant');
assert.doesNotMatch(version.replace(/^\s*\/\/.*$/gm, ''), /America\/New_York|timeZone: '/, 'version.js pins a time zone');
assert.match(readFileSync(new URL('../vite.config.js', import.meta.url), 'utf8'), /__BUILD_TIME__: JSON\.stringify\(BUILD_TIME\)/);
console.log('ok    release times are the build time, printed on the device clock');
assert.ok(isNewer('1.64.10', '1.64.9')); assert.ok(!isNewer('1.64.9', '1.64.10')); assert.ok(!isNewer('1.65.0', '1.65.0'));
console.log('ok    versions compare numerically');
