const BAND_THRESHOLDS = [0.003, 0.006, 0.01, 0.016, 0.025, 0.038, 0.055, 0.078, 0.11, 0.15, 0.2, 0.27, 0.36, 0.48, 0.64];
const quantize = (rms) => {
  let level = 0;
  while (level < BAND_THRESHOLDS.length && rms >= BAND_THRESHOLDS[level]) level++;
  return level;
};

export function createLiveAudioAnalyzer(sampleRate = 48_000) {
  if (!Number.isFinite(sampleRate) || sampleRate < 8_000 || sampleRate > 192_000) throw new RangeError('Unsupported audio sample rate');
  const bassAlpha = 1 - Math.exp(-2 * Math.PI * 140 / sampleRate);
  const midAlpha = 1 - Math.exp(-2 * Math.PI * 2_500 / sampleRate);
  const windowSamples = Math.round(sampleRate * 0.2);
  let bassFilter = 0, midFilter = 0, bassSquareSum = 0, midSquareSum = 0, trebleSquareSum = 0, sampleCount = 0, baseline = 0.004, lastBeatAt = -Infinity;
  let lastBass = -1, lastMid = -1, lastTreble = -1, lastEmitAt = -Infinity, sampleCursor = 0;

  return {
    process(samples) {
      if (!samples || typeof samples.length !== 'number') return null;
      for (let index = 0; index < samples.length; index++) {
        const sample = Number.isFinite(samples[index]) ? samples[index] : 0;
        bassFilter += bassAlpha * (sample - bassFilter);
        midFilter += midAlpha * (sample - midFilter);
        const midBand = midFilter - bassFilter;
        const trebleBand = sample - midFilter;
        bassSquareSum += bassFilter * bassFilter;
        midSquareSum += midBand * midBand;
        trebleSquareSum += trebleBand * trebleBand;
      }
      sampleCount += samples.length;
      sampleCursor += samples.length;
      if (sampleCount < windowSamples) return null;

      const bassRms = Math.sqrt(bassSquareSum / sampleCount);
      const midRms = Math.sqrt(midSquareSum / sampleCount);
      const trebleRms = Math.sqrt(trebleSquareSum / sampleCount);
      bassSquareSum = 0;
      midSquareSum = 0;
      trebleSquareSum = 0;
      sampleCount = 0;
      const at = sampleCursor / sampleRate;
      const beat = at - lastBeatAt >= 0.25 && bassRms > Math.max(0.025, baseline * 1.8);
      if (beat) lastBeatAt = at;
      baseline += (bassRms - baseline) * (bassRms > baseline ? 0.025 : 0.12);
      const bass = quantize(bassRms), mid = quantize(midRms), treble = quantize(trebleRms);
      if (!beat && bass === lastBass && mid === lastMid && treble === lastTreble || at - lastEmitAt < 0.2) return null;
      lastBass = bass;
      lastMid = mid;
      lastTreble = treble;
      lastEmitAt = at;
      return { bass, mid, treble, beat };
    },
  };
}
