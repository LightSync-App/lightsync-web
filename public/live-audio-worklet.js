import { createLiveAudioAnalyzer } from './live-audio-analysis.js';

class LightSyncLiveAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.analyzer = createLiveAudioAnalyzer(sampleRate);
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) {
      const update = this.analyzer.process(channel);
      if (update) this.port.postMessage(update);
    }
    return true;
  }
}

registerProcessor('lightsync-live-audio', LightSyncLiveAudioProcessor);
