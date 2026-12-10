/* global AudioWorkletProcessor, registerProcessor */
class PulseVoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Float32Array(2048);
    this.length = 0;
    this.port.onmessage = ({ data }) => {
      if (typeof data.flush === "number") {
        this.flush();
        this.port.postMessage({ flushed: data.flush });
      }
    };
  }

  flush() {
    if (!this.length) return;
    const samples = this.samples.slice(0, this.length);
    this.port.postMessage({ samples }, [samples.buffer]);
    this.length = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (input) {
      for (const sample of input) {
        this.samples[this.length++] = sample;
        if (this.length === this.samples.length) this.flush();
      }
    }
    return true;
  }
}

registerProcessor("pulse-voice-capture", PulseVoiceCapture);
