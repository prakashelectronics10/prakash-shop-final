const catchAsync = require("../utils/asyncHandler");
const AppError = require("../utils/AppError");
const { transcribeAudio } = require("../services/whatsappMediaService");

const MAX_BYTES = 4 * 1024 * 1024;
// Browser checkpoints are 16-bit mono PCM WAV, each with its own complete
// RIFF header. Validate the container and lengths before sending to Gemini.
function validPcmWav(buffer) {
  if (buffer.length <= 44 || buffer.subarray(0, 4).toString() !== "RIFF"
    || buffer.subarray(8, 16).toString() !== "WAVEfmt "
    || buffer.subarray(36, 40).toString() !== "data") return false;
  const rate = buffer.readUInt32LE(24);
  return buffer.readUInt32LE(4) === buffer.length - 8 && buffer.readUInt32LE(16) === 16
    && buffer.readUInt16LE(20) === 1 && buffer.readUInt16LE(22) === 1
    && rate >= 8000 && rate <= 48000 && buffer.readUInt32LE(28) === rate * 2
    && buffer.readUInt16LE(32) === 2 && buffer.readUInt16LE(34) === 16
    && buffer.readUInt32LE(40) === buffer.length - 44 && (buffer.length - 44) % 2 === 0;
}

const formats = new Map([
  ["audio/wav", { mime: "audio/wav", valid: validPcmWav }],
  ["audio/webm", { mime: "audio/webm", valid: (buffer) => buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) }],
  ["audio/ogg", { mime: "audio/ogg", valid: (buffer) => buffer.subarray(0, 4).toString() === "OggS" }],
  ["audio/mp4", { mime: "audio/m4a", valid: (buffer) => buffer.subarray(4, 8).toString() === "ftyp" }],
  ["audio/m4a", { mime: "audio/m4a", valid: (buffer) => buffer.subarray(4, 8).toString() === "ftyp" }],
]);

function validateRecording(body) {
  const { base64, mimeType } = body || {};
  const format = formats.get(String(mimeType || "").split(";")[0].toLowerCase().trim());
  if (!format || typeof base64 !== "string" || !base64.length) throw new AppError("Unsupported audio recording.", 400);
  if (base64.length > Math.ceil(MAX_BYTES / 3) * 4) throw new AppError("Recording exceeds 4MB.", 413);
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new AppError("Invalid audio encoding.", 400);
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.length > MAX_BYTES) throw new AppError("Invalid recording size.", 400);
  if (!format.valid(bytes)) throw new AppError("Unsupported recording format.", 400);
  return { inlineData: { mimeType: format.mime, data: base64 } };
}

// Normalize only browser PCM recordings. A small bounded gain can make
// quiet but genuine speech clearer without inventing or clipping samples.
function preparePulseRecording(part) {
  if (part.inlineData.mimeType !== "audio/wav") return part;
  const bytes = Buffer.from(part.inlineData.data, "base64");
  const count = (bytes.length - 44) / 2;
  let min = 32767, max = -32768, sum = 0;
  for (let i = 44; i < bytes.length; i += 2) {
    const sample = bytes.readInt16LE(i);
    min = Math.min(min, sample);
    max = Math.max(max, sample);
    sum += sample;
  }
  // A flat PCM stream is not speech; avoid a paid provider request.
  if (max - min <= 4) throw new AppError("Microphone captured no audio. Check your mic and try again.", 422);
  const mean = sum / count;
  const peak = Math.max(Math.abs(max - mean), Math.abs(min - mean));
  if (peak >= 8192) return part;
  const gain = Math.min(8, 12000 / peak);
  for (let i = 44; i < bytes.length; i += 2) {
    const sample = Math.round((bytes.readInt16LE(i) - mean) * gain);
    bytes.writeInt16LE(Math.max(-32768, Math.min(32767, sample)), i);
  }
  return { inlineData: { mimeType: "audio/wav", data: bytes.toString("base64") } };
}

function createTranscribeHandler(transcribe = transcribeAudio) {
  return async (req, res) => {
    const part = preparePulseRecording(validateRecording(req.body));
    try {
      const transcript = await transcribe(part, { retryUnclear: true });
      res.set("Cache-Control", "no-store");
      res.json({ success: true, data: { transcript } });
    } catch (error) {
      if (error.code === "voice_unclear") throw new AppError("No clear speech detected. Please try again.", 422);
      throw new AppError("Transcription unavailable. Please try again.", 503);
    }
  };
}

module.exports = { transcribePulseVoice: catchAsync(createTranscribeHandler()), validateRecording, preparePulseRecording, createTranscribeHandler };
