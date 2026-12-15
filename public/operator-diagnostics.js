const MAX_EVENTS = 5000;
const CONNECTION_STATES = new Set([
  'connecting',
  'authenticating',
  'connected',
  'reconnecting',
  'unavailable',
  'misconfigured',
]);
const ROOM_STATUSES = new Set(['idle', 'running', 'paused', 'blackout']);

function rounded(value) {
  return Math.round(value * 100) / 100;
}

function sanitizeActivity(message) {
  return String(message)
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}/gi, '[ip]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip]')
    .replace(/\b\d{6}\b/g, '[room-code]')
    .replace(/\b[A-Za-z0-9._~+/-]{32,}\b/g, '[credential]')
    .slice(0, 240);
}

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function summarizeState(state) {
  if (!state || !ROOM_STATUSES.has(state.status)) return null;

  return {
    status: state.status,
    sequence: safeCount(state.sequence),
    audienceCount: safeCount(state.audience),
    waitingCount: safeCount(state.waiting),
    groupCount: Array.isArray(state.groups) ? state.groups.length : null,
    syncActive: state.syncTest?.active === true,
    syncPasses: safeCount(state.syncTest?.passes),
  };
}

export function createOperatorDiagnosticsRecorder({
  now = () => Date.now(),
  monotonicNow = () => performance.now(),
} = {}) {
  let recording = null;
  let lastConnection = null;
  let lastStateSignature = null;

  function timestamp() {
    return new Date(now()).toISOString();
  }

  function append(type, details = {}) {
    if (!recording) return false;
    if (recording.events.length >= MAX_EVENTS) {
      recording.events.shift();
      recording.droppedEvents += 1;
    }

    recording.events.push({
      at: timestamp(),
      elapsedMs: Math.max(0, Math.round(monotonicNow() - recording.startedMonotonicMs)),
      type,
      ...details,
    });
    return true;
  }

  return {
    get active() {
      return recording !== null;
    },

    start() {
      if (recording) return false;
      recording = {
        startedAt: timestamp(),
        startedMonotonicMs: monotonicNow(),
        events: [],
        droppedEvents: 0,
      };
      lastConnection = null;
      lastStateSignature = null;
      append('recording-started');
      return true;
    },

    recordConnection(state) {
      if (!CONNECTION_STATES.has(state) || state === lastConnection) return false;
      lastConnection = state;
      return append('connection', { status: state });
    },

    recordState(state) {
      if (!recording) return false;
      const summary = summarizeState(state);
      if (!summary) return false;
      const signature = JSON.stringify(summary);
      if (signature === lastStateSignature) return false;
      lastStateSignature = signature;
      return append('room-state', summary);
    },

    recordTiming(rttMs, clockOffsetMs) {
      if (!Number.isFinite(rttMs) || rttMs < 0 || !Number.isFinite(clockOffsetMs)) return false;
      return append('clock-sample', {
        rttMs: rounded(rttMs),
        clockOffsetMs: rounded(clockOffsetMs),
      });
    },

    recordActivity(message) {
      return append('activity', { message: sanitizeActivity(message) });
    },

    finish() {
      if (!recording) return null;
      append('recording-ended');
      const endedAt = timestamp();
      const endedMonotonicMs = monotonicNow();
      const report = {
        format: 'lightsync-operator-diagnostics',
        version: 1,
        startedAt: recording.startedAt,
        endedAt,
        durationMs: Math.max(0, Math.round(endedMonotonicMs - recording.startedMonotonicMs)),
        droppedEvents: recording.droppedEvents,
        events: recording.events,
      };
      recording = null;
      lastConnection = null;
      lastStateSignature = null;
      return report;
    },
  };
}
