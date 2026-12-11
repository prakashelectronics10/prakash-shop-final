const test = require("node:test");
const assert = require("node:assert/strict");
process.env.GEMINI_API_KEY = "unit-test-key";
process.env.GEMINI_MODEL = "gemini-3.5-flash";
const { transcribeAudio } = require("../services/whatsappMediaService");

test("browser dictation retries inaudible speech with another model but never fabricates text for silence", async (t) => {
  const part = { inlineData: { mimeType: "audio/webm", data: "dm9pY2U=" } };
  let calls = 0;
  const mock = t.mock.method(global, "fetch", async (_url, opts) => {
    calls++;
    const body = JSON.parse(opts.body);
    assert.equal(body.contents[0].parts[0].inlineData.data, part.inlineData.data);
    assert.match(body.systemInstruction.parts[0].text, /short, soft/);
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: calls === 1 ? "[INAUDIBLE]" : "Mujhe speaker chahiye" }] } }] });
  });
  assert.equal(await transcribeAudio(part, { retryUnclear: true }), "Mujhe speaker chahiye");
  assert.equal(calls, 2);
  mock.mock.mockImplementation(async () => Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "[INAUDIBLE]" }] } }] }));
  await assert.rejects(transcribeAudio(part, { retryUnclear: true }), { code: "voice_unclear" });
});
