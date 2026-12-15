export function discardDisplayVideoAndGetAudio(stream) {
  const audioTracks = stream.getAudioTracks();
  for (const track of stream.getVideoTracks()) track.stop();
  if (!audioTracks.length) {
    for (const track of stream.getTracks()) track.stop();
    throw new Error('The selected source did not provide shareable audio.');
  }
  return audioTracks[0];
}
