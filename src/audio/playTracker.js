// Pure play/skip accounting for one playback session of one track.
export const SKIP_MIN_SEC = 2;
export const SKIP_MAX_SEC = 30;

export function playThreshold(durationSec) {
  const d = Number(durationSec) || 0;
  return d > 0 ? Math.min(30, d * 0.5) : 30;
}

// Media-time delta between two timeupdate samples; seeks/jumps count as 0.
// At faster speeds media time advances faster, so the jump limit scales with the rate.
export function listenDelta(prevTime, curTime, rate = 1) {
  const r = Number(rate) > 0 ? Number(rate) : 1;
  const d = (Number(curTime) || 0) - (Number(prevTime) || 0);
  if (!(d > 0) || d > 2 * Math.max(1, r)) return 0;
  return d;
}

// Real (wall-clock) seconds that a media-time delta took at a given playback rate.
// 10s of media at 2x = 5s of listening.
export function wallDelta(mediaDelta, rate = 1) {
  const r = Number(rate) > 0 ? Number(rate) : 1;
  const d = Number(mediaDelta) || 0;
  return d > 0 ? d / r : 0;
}

export class PlaySession {
  constructor(trackId, durationSec = 0) {
    this.trackId = trackId;
    this.duration = Number(durationSec) || 0;
    this.listened = 0;      // media seconds heard (drives play/skip counting)
    this.wall = 0;          // real seconds spent listening (drives listenSec)
    this.committedListen = 0;
    this.counted = false;
  }
  setDuration(d) { if (Number.isFinite(d) && d > 0) this.duration = d; }
  addListened(sec, wallSec = sec) { if (sec > 0) this.listened += sec; if (wallSec > 0) this.wall += wallSec; }
  get threshold() { return playThreshold(this.duration); }
  shouldCountPlay() { return !this.counted && this.listened >= this.threshold; }
  markCounted() { this.counted = true; }
  isSkip() { return !this.counted && this.listened > SKIP_MIN_SEC && this.listened < SKIP_MAX_SEC; }
  takeUncommittedListen() {
    const d = this.wall - this.committedListen;
    this.committedListen = this.wall;
    return d > 0 ? d : 0;
  }
}
