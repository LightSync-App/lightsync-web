import { reconnectDelay } from './reconnect-policy.js';

export function classifyOperatorDisconnect(code, roomEnded = false) {
  if (roomEnded || code === 1000 || code === 1008) return 'unavailable';
  return 'retry';
}

export const operatorReconnectDelay = reconnectDelay;

export function isCurrentOperatorSocket(candidate, current) {
  return candidate === current;
}

export function operatorOriginsMatch(publicUrl, currentOrigin) {
  try {
    return new URL(publicUrl).origin === currentOrigin;
  } catch {
    return false;
  }
}

export function getTransportAvailability(status, connected, pending = false) {
  const unavailable = !connected || pending || !['idle', 'paused', 'running'].includes(status);
  return {
    startDisabled: unavailable || status === 'running',
    pauseDisabled: unavailable || status !== 'running',
    stopDisabled: unavailable || status === 'idle',
  };
}
