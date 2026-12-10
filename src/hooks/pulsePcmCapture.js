// Capture independent, widely decodable WAV segments without stopping the mic.
// Downsample to mono 16 kHz PCM as chunks arrive, keeping memory bounded.
export const PCM_RATE = 16000;
const MAX_SAMPLES = PCM_RATE * 121;

export function createPcmBuffer(inputRate) {
  const rate = Math.min(PCM_RATE, inputRate);
  let phase = 0;
  let sum = 0;
  let count = 0;
  let chunks = [];
  let length = 0;

  return {
    push(input) {
      if (length >= MAX_SAMPLES) return;
      const output = new Int16Array(Math.ceil(input.length * rate / inputRate) + 1);
      let written = 0;
      for (const value of input) {
        sum += value;
        count += 1;
        phase += rate;
        if (phase >= inputRate) {
          const sample = Math.max(-1, Math.min(1, sum / count));
          output[written++] = Math.round(sample * (sample < 0 ? 32768 : 32767));
          phase -= inputRate;
          sum = 0;
          count = 0;
        }
      }
      if (written) {
        const remaining = Math.min(written, MAX_SAMPLES - length);
        chunks.push(output.subarray(0, remaining));
        length += remaining;
      }
    },
    take() {
      if (!length) return null;
      const bytes = new ArrayBuffer(44 + length * 2);
      const view = new DataView(bytes);
      const write = (offset, str) => {
        for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
      };
      write(0, "RIFF");
      view.setUint32(4, bytes.byteLength - 8, true);
      write(8, "WAVE");
      write(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, rate, true);
      view.setUint32(28, rate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      write(36, "data");
      view.setUint32(40, length * 2, true);
      let offset = 44;
      for (const chunk of chunks) {
        for (const sample of chunk) {
          view.setInt16(offset, sample, true);
          offset += 2;
        }
      }
      chunks = [];
      length = 0;
      return new Blob([bytes], { type: "audio/wav" });
    },
  };
}

/** Use a worklet when available; older mobile browsers can still capture PCM
 * through their legacy Web Audio processor. No audio is played back. */
export async function createPcmCapture(context, source, isCurrent) {
  if (!context.createGain || !context.sampleRate) return null;
  const buffer = createPcmBuffer(context.sampleRate);
  let processor;
  let pending;
  let sequence = 0;
  let worklet = false;
  let closed = false;

  if (context.audioWorklet?.addModule && window.AudioWorkletNode) {
    try {
      await context.audioWorklet.addModule(`${process.env.PUBLIC_URL || ""}/pulse-voice-capture.js`);
      if (!isCurrent()) return null;
      processor = new window.AudioWorkletNode(context, "pulse-voice-capture");
      worklet = true;
    } catch (_) { /* older browser / unavailable worklet; use legacy node */ }
  }
  if (!isCurrent()) return null;
  if (!processor && context.createScriptProcessor) {
    try {
      processor = context.createScriptProcessor(2048, 1, 1);
    } catch (_) { return null; }
  }
  if (!processor) return null;

  const gain = context.createGain();
  gain.gain.value = 0;
  if (worklet) {
    processor.port.onmessage = ({ data }) => {
      if (closed) return;
      if (data.samples) buffer.push(data.samples);
      if (pending && data.flushed === pending.id) {
        const { resolve, timer } = pending;
        pending = null;
        clearTimeout(timer);
        resolve(buffer.take());
      }
    };
  } else {
    processor.onaudioprocess = (event) => {
      if (!closed) buffer.push(event.inputBuffer.getChannelData(0));
    };
  }
  source.connect(processor);
  processor.connect(gain);
  gain.connect(context.destination);
  return {
    take() {
      if (closed) return Promise.resolve(null);
      if (!worklet) return Promise.resolve(buffer.take());
      return new Promise((resolve) => {
        const id = ++sequence;
        // A suspended/background worklet must not leave the UI stuck.
        const timer = setTimeout(() => {
          if (pending?.id !== id) return;
          pending = null;
          resolve(buffer.take());
        }, 1000);
        pending = { id, resolve, timer };
        processor.port.postMessage({ flush: id });
      });
    },
    close() {
      closed = true;
      if (pending) {
        clearTimeout(pending.timer);
        pending.resolve(null);
        pending = null;
      }
      if (worklet) {
        processor.port.onmessage = null;
        processor.port.close?.();
      } else processor.onaudioprocess = null;
      try { source.disconnect(processor); } catch (_) { /* disconnected */ }
      processor.disconnect();
      gain.disconnect();
    },
  };
}
