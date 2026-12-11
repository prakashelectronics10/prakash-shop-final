const test = require("node:test");
const assert = require("node:assert/strict");
const { createVoiceTools, createConfirmation } = require("../services/whatsappVoiceTools");
const { directChatRequest, prepareVoiceChatContent, deliverVoiceChat, trustedPage, resolveVoiceChat } = require("../services/whatsappVoiceChatService");
const { explicitVoicePreference } = require("../services/whatsappVoicePreferences");
// Synthetic in-memory identifier; no actual customer number or outbound network call.
const from = "91" + "6".repeat(10);
const id = "a".repeat(24);
const plan = { kind: "products", products: [{ sourceType: "shop-product", sourceId: id }] };
function say(consent, transcript, itemId = "turn") {
  consent.speechStarted(Date.now() + 1, itemId);
  consent.transcript({ isFinal: true, transcript, itemId });
}
function fixture() {
  const consent = createConfirmation(), sent = [], saved = [];
  let active = true;
  const tools = createVoiceTools({ call: { _id: "call", phone: from, phoneNumberId: "phone" },
    account: { _id: "account", phoneNumberId: "phone", accessToken: "mock" }, consent,
    services: { Call: { exists: async () => active }, resolveVoiceChat: async () => ({ _id: "chat", customerWaId: from }),
      prepareVoiceChatContent: async (content) => content, deliverVoiceChat: async (args) => { sent.push(args); return { status: "sent" }; },
      Conversation: { updateOne: async (filter, update) => { saved.push({ filter, update }); return { matchedCount: 1 }; } } } });
  return { consent, tools, sent, saved, stop: () => { active = false; } };
}
test("explicit Hindi/Hinglish/English requests send during call and negatives, questions and payment are separated", async () => {
  assert.equal(directChatRequest("Mujhe Bluetooth speaker chat mein bhej do"), "general");
  assert.equal(directChatRequest("मुझे ये प्रोडक्ट चैट में भेज दो"), "general");
  assert.equal(directChatRequest("Please show me speakers"), "general");
  assert.equal(directChatRequest("payment link fir se bhejo"), "payment");
  assert.equal(directChatRequest("Don't send this"), null);
  assert.equal(directChatRequest("How do I send this?"), null);
  const f = fixture();
  assert.equal((await f.tools.send_chat_content.execute(plan)).status, "confirmation_required");
  say(f.consent, "Mujhe payment link bhejo");
  assert.equal((await f.tools.send_chat_content.execute(plan)).status, "payment_flow_required");
  say(f.consent, "Mujhe Bluetooth speaker chat mein bhej do", "product");
  assert.equal((await f.tools.send_chat_content.execute(plan)).status, "sent");
  assert.equal(f.sent[0].conversation.customerWaId, from);
  assert.equal((await f.tools.send_chat_content.execute(plan)).status, "confirmation_required");
  say(f.consent, "Send more products", "new");
  f.stop();
  assert.equal((await f.tools.send_chat_content.execute(plan)).status, "unavailable");
  assert.equal(f.sent.length, 1);
});
test("proactive offer requires audible completed question, exact plan and latest approval", async () => {
  const f = fixture();
  await f.tools.offer_chat_content.execute(plan);
  say(f.consent, "Haan", "early");
  assert.equal((await f.tools.send_chat_content.execute(plan)).status, "confirmation_required");
  f.consent.assistantSpoken("Should I send this to your WhatsApp?", { interrupted: true });
  say(f.consent, "Yes", "interrupted");
  assert.equal((await f.tools.send_chat_content.execute(plan)).status, "confirmation_required");
  f.consent.assistantSpoken("Should I send this to your WhatsApp?");
  say(f.consent, "Haan", "approved");
  const other = { ...plan, products: [{ sourceType: "project-part", sourceId: id }] };
  assert.equal((await f.tools.send_chat_content.execute(other)).status, "confirmation_required");
  assert.equal((await f.tools.send_chat_content.execute(plan)).status, "sent");
  assert.equal(f.sent.length, 1);
});
test("only explicitly requested durable communication preferences save, no transcript", async () => {
  assert.equal(explicitVoicePreference("Hindi mein baat karo"), null);
  assert.deepEqual(explicitVoicePreference("Aage se Hindi mein baat karo aur simple jawab do"), { language: "hi", style: "simple" });
  assert.equal(explicitVoicePreference("Always send English products"), null);
  const f = fixture();
  assert.equal((await f.tools.save_voice_preferences.execute({})).status, "no_explicit_preference");
  say(f.consent, "Always reply in English, keep it brief");
  assert.equal((await f.tools.save_voice_preferences.execute({})).status, "saved");
  assert.deepEqual(f.saved[0].filter, { _id: "chat", account: "account", customerWaId: from, blockedAt: null });
  assert.equal(f.saved[0].update.$set["voicePreferences.language"], "en");
  assert.equal(f.saved[0].update.$set["voicePreferences.style"], "brief");
  assert.equal(f.saved.length, 1);
});
test("content uses exact live catalog identity, official URL and no arbitrary payment URL", async () => {
  const content = await prepareVoiceChatContent(plan, { getProduct: async (sourceId, sourceType) => {
    assert.equal(sourceId, id); assert.equal(sourceType, "shop-product");
    return { sourceId, sourceType, name: "Speaker", slug: "speaker", price: 699, stockQuantity: 2, imageUrl: "/speaker.jpg" };
  } });
  assert.match(content.text, /Speaker/);
  assert.match(content.text, /699/);
  assert.match(content.text, /\/product\/speaker/);
  assert.equal(trustedPage("//example.com"), "");
  assert.equal(await prepareVoiceChatContent({ kind: "information", text: "Pay here https://evil.test" }, {}), null);
  assert.equal(await prepareVoiceChatContent(plan, { getProduct: async () => null }), null);
});
test("delivery acknowledges WhatsApp ID before saving same-caller history; carousel fallback sends verified text", async () => {
  const output = [], messages = [];
  const args = { account: { _id: "a", phoneNumberId: "p", accessToken: "token" }, conversation: { _id: "c", customerWaId: from }, callId: "call",
    content: { text: "Products", products: [1, 2].map(i => ({ id: String(i), name: "P" + i, price: 20, available: true, imageUrl: "/img.jpg" })) },
    sendCarousel: async () => null, sendText: async payload => { output.push(payload); return { messages: [{ id: "wamid.test" }] }; },
    record: async row => messages.push(row) };
  assert.equal((await deliverVoiceChat(args)).status, "sent");
  assert.equal(output[0].to, from);
  assert.equal(messages[0].waMessageId, "wamid.test");
  assert.deepEqual(messages[0].meta.productIds, ["1", "2"]);
  await assert.rejects(deliverVoiceChat({ ...args, sendText: async () => ({}) }), /acknowledge/);
  assert.equal(messages.length, 1);
  assert.equal(await resolveVoiceChat({ account: { phoneNumberId: "other", accessToken: "x" }, call: { phone: from, phoneNumberId: "p" }, customerWaId: from }), null);
});
