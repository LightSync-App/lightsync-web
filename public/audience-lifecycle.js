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

export function createHoldToConfirm({
  durationMs = 1200,
  onProgress = () => {},
  onCancel = () => {},
  onConfirm = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) throw new TypeError('Invalid hold duration');
  let active = false;
  let timer = null;
  let progressTimer = null;

  function start() {
    if (active) return false;
    active = true;
    onProgress(0);
    progressTimer = setTimer(() => {
      progressTimer = null;
      if (active) onProgress(50);
    }, durationMs / 2);
    timer = setTimer(() => {
      timer = null;
      if (progressTimer !== null) clearTimer(progressTimer);
      progressTimer = null;
      if (!active) return;
      active = false;
      onProgress(100);
      onConfirm();
    }, durationMs);
    return true;
  }

  function cancel() {
    if (!active) return false;
    active = false;
    if (timer !== null) clearTimer(timer);
    if (progressTimer !== null) clearTimer(progressTimer);
    timer = null;
    progressTimer = null;
    onProgress(0);
    onCancel();
    return true;
  }

  return Object.freeze({ start, cancel, get active() { return active; } });
}

export function bindHoldToConfirm(button, hold, { canStart = () => true, windowTarget } = {}) {
  if (!button?.addEventListener || !hold || typeof canStart !== 'function' || !windowTarget?.addEventListener) {
    throw new TypeError('Invalid hold-to-confirm bindings');
  }
  const keys = new Set(['Space', 'Enter']);
  const cancel = () => hold.cancel();
  const pointerDown = event => {
    if (event.button !== 0 || !canStart()) return;
    hold.start();
  };
  const keyDown = event => {
    if (!keys.has(event.code) || !canStart()) return;
    event.preventDefault();
    if (!event.repeat) hold.start();
  };
  const keyUp = event => {
    if (!keys.has(event.code)) return;
    event.preventDefault();
    cancel();
  };
  button.addEventListener('pointerdown', pointerDown);
  button.addEventListener('pointerup', cancel);
  button.addEventListener('pointercancel', cancel);
  button.addEventListener('pointerleave', cancel);
  button.addEventListener('keydown', keyDown);
  button.addEventListener('keyup', keyUp);
  button.addEventListener('blur', cancel);
  windowTarget.addEventListener('blur', cancel);
  return cancel;
}

export function completeAudienceDeparture(turnOutputOff, teardown) {
  if (typeof turnOutputOff !== 'function' || typeof teardown !== 'function') {
    throw new TypeError('Invalid audience departure callbacks');
  }
  turnOutputOff();
  return teardown();
}

export function canReturnToAudienceRoom(finishReason, roomAvailable) {
  return finishReason === 'unavailable' || (finishReason === 'participant-left' && roomAvailable === true);
}

export { PHASES as AUDIENCE_PHASES };
