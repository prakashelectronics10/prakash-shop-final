const test = require("node:test");
const assert = require("node:assert/strict");
const { validateRecording, createTranscribeHandler } = require("../controllers/pulseVoiceTranscriptionController");

const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01]).toString("base64");
const ogg = Buffer.from("OggS example").toString("base64");
const mp4 = Buffer.from([0, 0, 0, 20, 102, 116, 121, 112, 0]).toString("base64");

test("validates native recorder MIME types and normalizes codec parameters", () => {
  for (const [base64, mimeType, expected] of [
    [webm, "audio/webm;codecs=opus", "audio/webm"],
    [ogg, "audio/ogg;codecs=opus", "audio/ogg"],
    [mp4, "audio/mp4", "audio/m4a"],
  ]) {
    assert.deepEqual(validateRecording({ base64, mimeType }), { inlineData: { mimeType: expected, data: base64 } });
  }
});

test("rejects missing, unrelated, spoofed, malformed and oversized recordings", () => {
  for (const body of [undefined, {}, { base64: webm, mimeType: "image/png" },
    { base64: ogg, mimeType: "audio/webm" }, { base64: "####", mimeType: "audio/webm" },
    { base64: "A".repeat(4 * 1024 * 1024 * 2), mimeType: "audio/webm" }]) {
    assert.throws(() => validateRecording(body), (error) => [400, 413].includes(error.statusCode));
  }
});

test("transcription handler returns only transcript and avoids cache; maps upstream failures safely", async () => {
  const req = { body: { base64: webm, mimeType: "audio/webm;codecs=opus" } };
  let response;
  let cacheControl;
  const res = { set: (name, value) => { if (name === "Cache-Control") cacheControl = value; }, json: (value) => { response = value; } };
  await createTranscribeHandler(async (part) => {
    assert.equal(part.inlineData.mimeType, "audio/webm");
    return "Bluetooth speakers dikhaiye";
  })(req, res);
  assert.equal(cacheControl, "no-store");
  assert.deepEqual(response, { success: true, data: { transcript: "Bluetooth speakers dikhaiye" } });
  await assert.rejects(createTranscribeHandler(async () => { throw Object.assign(new Error("internal"), { code: "voice_unclear" }); })(req, res), { statusCode: 422 });
  await assert.rejects(createTranscribeHandler(async () => { throw new Error("secret provider error"); })(req, res), { statusCode: 503 });
});

test("validates independent PCM WAV checkpoints and rejects malformed WAV data", () => {
  const bytes = Buffer.alloc(44 + 320);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24);
  bytes.writeUInt32LE(32000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(320, 40);
  const base64 = bytes.toString("base64");
  assert.deepEqual(validateRecording({ base64, mimeType: "audio/wav" }), { inlineData: { mimeType: "audio/wav", data: base64 } });
  bytes.writeUInt32LE(321, 40);
  assert.throws(() => validateRecording({ base64: bytes.toString("base64"), mimeType: "audio/wav" }), { statusCode: 400 });
});
