const PHASES = Object.freeze({
  JOINING: 'JOINING',
  STANDBY: 'STANDBY',
  PERFORMING: 'PERFORMING',
  FINISHED: 'FINISHED',
});

const ROOM_STATUSES = new Set(['idle', 'running', 'paused']);
const FINISH_REASONS = new Set(['operator-ended', 'participant-left', 'unavailable', 'page-closed']);

export function createAudienceLifecycle() {
  let generation = 0;
  let context = { connected: false, synchronized: false, joined: false, roomStatus: null, finishReason: null };
  let snapshot = makeSnapshot();

  function makeSnapshot() {
    const phase = context.finishReason
      ? PHASES.FINISHED
      : context.connected && context.synchronized && context.joined
        ? context.roomStatus === 'running' ? PHASES.PERFORMING : PHASES.STANDBY
        : PHASES.JOINING;
    return Object.freeze({ ...context, phase, generation });
  }

  function publish() {
    const next = makeSnapshot();
    if (Object.keys(next).every(key => next[key] === snapshot[key])) return snapshot;
    snapshot = next;
    return snapshot;
  }

  return {
    get current() { return snapshot; },
    get canIlluminate() { return snapshot.phase === PHASES.PERFORMING; },
    reset() {
      generation++;
      context = { connected: false, synchronized: false, joined: false, roomStatus: null, finishReason: null };
      return publish();
    },
    update(patch = {}) {
      if (context.finishReason) return snapshot;
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)
        || Object.keys(patch).some(key => !['connected', 'synchronized', 'joined', 'roomStatus'].includes(key))) {
        throw new TypeError('Invalid audience lifecycle update');
      }
      if (Object.hasOwn(patch, 'connected') && typeof patch.connected !== 'boolean'
        || Object.hasOwn(patch, 'synchronized') && typeof patch.synchronized !== 'boolean'
        || Object.hasOwn(patch, 'joined') && typeof patch.joined !== 'boolean'
        || Object.hasOwn(patch, 'roomStatus') && patch.roomStatus !== null && !ROOM_STATUSES.has(patch.roomStatus)) {
        throw new TypeError('Invalid audience lifecycle state');
      }
      context = { ...context, ...patch };
      if (patch.connected === false) context.synchronized = false;
      return publish();
    },
    finish(reason) {
      if (!FINISH_REASONS.has(reason)) throw new TypeError('Invalid audience finish reason');
      if (context.finishReason) return snapshot;
      context = { connected: false, synchronized: false, joined: false, roomStatus: null, finishReason: reason };
      return publish();
    },
  };
}

export function canAudienceOutput(lifecycle, { requested, pageVisible, immersive, roomEnabled, optedOut }) {
  return lifecycle?.canIlluminate === true && requested === true && pageVisible === true
    && immersive === true && roomEnabled === true && optedOut !== true;
}

export { PHASES as AUDIENCE_PHASES };
