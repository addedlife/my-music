// Previous-song logic, the way every music player does it: a stack of what actually played.
// Previous restarts the song when it is more than a few seconds in, otherwise it returns to the song that really played
// before this one, whatever the shuffle, filter or queue is now. Pure functions: the engine owns the state.
export const RESTART_AFTER_SEC = 3;
export const HISTORY_MAX = 200;

/** Remember a song that is being left. The same song twice in a row is kept once. */
export function pushHistory(history, id, max = HISTORY_MAX) {
  if (!id) return history;
  if (history.length && history[history.length - 1] === id) return history;
  const next = [...history, id];
  return next.length > max ? next.slice(next.length - max) : next;
}

/**
 * What Previous should do.
 *   { type: 'restart' }                          start this song over
 *   { type: 'history', id, history }             go back to the song that played before; history is the stack without it
 *   { type: 'queue', index }                     nothing played before: step back in the queue
 */
export function prevAction({ history = [], queue = [], index = -1, currentTime = 0, repeat = 'off', currentId = null } = {}) {
  if (currentTime > RESTART_AFTER_SEC) return { type: 'restart' };
  let h = history;
  while (h.length && h[h.length - 1] === currentId) h = h.slice(0, -1);
  if (h.length) return { type: 'history', id: h[h.length - 1], history: h.slice(0, -1) };
  if (index > 0) return { type: 'queue', index: index - 1 };
  if (repeat === 'all' && queue.length > 1) return { type: 'queue', index: queue.length - 1 };
  return { type: 'restart' };
}
