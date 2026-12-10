import { createPcmBuffer, createPcmCapture } from "./pulsePcmCapture";

function readBlob(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new DataView(reader.result));
    reader.onerror = reject;
    reader.readAsArrayBuffer(blob);
  });
}

test("checkpoint snapshots are independently valid WAV and consume audio only once", async () => {
  const buffer = createPcmBuffer(48000);
  buffer.push(new Float32Array(4800).fill(0.25));
  const first = buffer.take();
  buffer.push(new Float32Array(9600).fill(-0.25));
  const second = buffer.take();
  expect(buffer.take()).toBeNull();
  expect(first.type).toBe("audio/wav");
  const a = await readBlob(first);
  const b = await readBlob(second);
  expect(a.getUint32(0)).toBe(0x52494646); // RIFF
  expect(a.getUint32(8)).toBe(0x57415645); // WAVE
  expect(a.getUint32(24, true)).toBe(16000);
  expect(a.getUint32(40, true)).toBe(3200);
  expect(a.getUint32(4, true)).toBe(a.byteLength - 8);
  expect(a.getInt16(44, true)).toBe(8192);
  expect(b.getUint32(40, true)).toBe(6400);
  expect(b.getInt16(44, true)).toBe(-8192);
});

test("worklet flush includes buffered samples, leaves mic graph attached and ignores ordinary messages without an active flush", async () => {
  const prev = window.AudioWorkletNode;
  let worklet;
  window.AudioWorkletNode = class {
    constructor() {
      worklet = this;
      this.port = { postMessage: jest.fn(), close: jest.fn() };
      this.connect = jest.fn();
      this.disconnect = jest.fn();
    }
  };
  const gain = { gain: { value: 1 }, connect: jest.fn(), disconnect: jest.fn() };
  const source = { connect: jest.fn(), disconnect: jest.fn() };
  const context = { sampleRate: 48000, createGain: () => gain, destination: {}, audioWorklet: { addModule: jest.fn().mockResolvedValue() } };
  try {
    const capture = await createPcmCapture(context, source, () => true);
    expect(gain.gain.value).toBe(0);
    worklet.port.onmessage({ data: { samples: new Float32Array(480).fill(.2) } });
    const first = capture.take();
    const id = worklet.port.postMessage.mock.calls[0][0].flush;
    worklet.port.onmessage({ data: { samples: new Float32Array(480).fill(.2) } });
    worklet.port.onmessage({ data: { flushed: id } });
    const blob = await first;
    expect(blob.size).toBe(44 + 640);
    expect(source.disconnect).not.toHaveBeenCalled();
    worklet.port.onmessage({ data: { samples: new Float32Array(480).fill(.3) } });
    const second = capture.take();
    worklet.port.onmessage({ data: { flushed: worklet.port.postMessage.mock.calls[1][0].flush } });
    expect((await second).size).toBe(44 + 320);
    capture.close();
    expect(source.disconnect).toHaveBeenCalledTimes(1);
  } finally { window.AudioWorkletNode = prev; }
});

test("legacy PCM capture keeps streaming between snapshots and disconnects only when closed", async () => {
  const processor = { connect: jest.fn(), disconnect: jest.fn() };
  const gain = { gain: { value: 1 }, connect: jest.fn(), disconnect: jest.fn() };
  const source = { connect: jest.fn(), disconnect: jest.fn() };
  const context = { sampleRate: 44100, createGain: () => gain, createScriptProcessor: () => processor, destination: {} };
  const capture = await createPcmCapture(context, source, () => true);
  processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4410).fill(.1) } });
  expect((await capture.take()).size).toBe(44 + 3200);
  expect(processor.disconnect).not.toHaveBeenCalled();
  processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4410).fill(.2) } });
  expect((await capture.take()).size).toBe(44 + 3200);
  capture.close();
  expect(processor.disconnect).toHaveBeenCalledTimes(1);
  expect(processor.onaudioprocess).toBeNull();
});
