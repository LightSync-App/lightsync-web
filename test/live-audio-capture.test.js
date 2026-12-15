import test from 'node:test';
import assert from 'node:assert/strict';
import { discardDisplayVideoAndGetAudio } from '../public/live-audio-capture.js';

function track(kind) {
  return { kind, stopped: false, stop() { this.stopped = true; } };
}

function stream(audioTracks, videoTracks) {
  return { getAudioTracks: () => audioTracks, getVideoTracks: () => videoTracks, getTracks: () => [...audioTracks, ...videoTracks] };
}

test('display capture immediately discards video and returns only an audio track', () => {
  const audio = track('audio'), video = track('video');
  assert.equal(discardDisplayVideoAndGetAudio(stream([audio], [video])), audio);
  assert.equal(video.stopped, true);
  assert.equal(audio.stopped, false);
});

test('display capture stops all tracks and fails when the source has no audio', () => {
  const video = track('video');
  assert.throws(() => discardDisplayVideoAndGetAudio(stream([], [video])), /did not provide shareable audio/);
  assert.equal(video.stopped, true);
});
