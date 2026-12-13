// Pure play/skip accounting for one playback session of one track.
export const SKIP_MIN_SEC = 2;
export const SKIP_MAX_SEC = 30;

export function playThreshold(durationSec) {
  const d = Number(durationSec) || 0;
  return d > 0 ? Math.min(30, d * 0.5) : 30;
}

// Media-time delta between two timeupdate samples; seeks/jumps (negative or > 2s) count as 0.
export function listenDelta(prevTime, curTime) {
  const d = (Number(curTime) || 0) - (Number(prevTime) || 0);
  if (!(d > 0) || d > 2) return 0;
  return d;
}

export class PlaySession {
  constructor(trackId, durationSec = 0) {
    this.trackId = trackId;
    this.duration = Number(durationSec) || 0;
    this.listened = 0;
    this.committedListen = 0;
    this.counted = false;
  }
  setDuration(d) { if (Number.isFinite(d) && d > 0) this.duration = d; }
  addListened(sec) { if (sec > 0) this.listened += sec; }
  get threshold() { return playThreshold(this.duration); }
  shouldCountPlay() { return !this.counted && this.listened >= this.threshold; }
  markCounted() { this.counted = true; }
  isSkip() { return !this.counted && this.listened > SKIP_MIN_SEC && this.listened < SKIP_MAX_SEC; }
  takeUncommittedListen() {
    const d = this.listened - this.committedListen;
    this.committedListen = this.listened;
    return d > 0 ? d : 0;
  }
}
