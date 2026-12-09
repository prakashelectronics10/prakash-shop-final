const test = require("node:test");
const assert = require("node:assert/strict");
process.env.GEMINI_API_KEY = "unit-test-key";
process.env.GEMINI_MODEL = "gemini-3.5-flash";

function query(value) {
  return { select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value };
}

test("captionless images reach vision, voice transcripts reach chat/history, and human takeover skips media", async (t) => {
  const conversation = { _id: "66b000000000000000000002", account: "66b000000000000000000003", customerWaId: "919876543210", conversationMemory: {}, markModified() {}, async save() {} };
  const account = { _id: conversation.account, accessToken: "secret", phoneNumberId: "123" };
  for (const model of ["Offer", "ShopProduct", "ProjectPart"]) {
    t.mock.method(require(`../models/${model}`), "find", () => query([]));
  }
  t.mock.method(require("../services/pulseAIKnowledgeService"), "getPulseAIKnowledge", async () => ({}));
  t.mock.method(require("../models/WhatsAppAISettings"), "findOneAndUpdate", async () => ({ enabled: true }));
  t.mock.method(require("../models/WhatsAppConversation"), "findById", async () => conversation);
  const Messages = require("../models/WhatsAppMessage");
  t.mock.method(Messages, "find", () => query([]));
  let storedTranscript;
  let transcriptStorageAvailable = true;
  t.mock.method(Messages, "findOneAndUpdate", async (_filter, update) => {
    if (!transcriptStorageAvailable) throw new Error("Temporary write failure");
    storedTranscript = update.$set.text;
    return null;
  });
  const sends = [];
  const cloud = require("../services/whatsappCloudApiService");
  const carouselDiagnostics = [];
  t.mock.method(require("../utils/logger").logger, "info", (event, details) => {
    if (event.startsWith("whatsapp.ai.carousel_")) carouselDiagnostics.push({ event, details });
  });
  const carouselSends = [];
  const catalogSite = new URL(require("../config/env").productionUrl).origin;
  const approvedNames = new Set(["pulse_product_carousel_2", "_pulse_product_carousel_3", "_pulse_product_carousel_4"]);
  t.mock.method(cloud, "graphRequest", async ({ businessAccountId, path, query: params, body }) => {
    if (path === "media") {
      assert.equal(body.get("type"), "image/png");
      return { id: "uploaded-product-photo" };
    }
    assert.equal(path, "message_templates");
    if (!["test-waba", "invalid-template"].includes(businessAccountId) || !approvedNames.has(params.name)) return { data: [] };
    const count = Number(params.name.at(-1));
    const url = count === 2 ? `${catalogSite}/product/{{1}}`
      : count === 3 ? `${catalogSite}/product/%7B%7B1%7D%7D{{1}}` : `${catalogSite}/{{1}}`;
    const buy = { type: "URL", text: count === 2 ? "View product" : "Buy now", url };
    const like = { type: "QUICK_REPLY", text: "I like this one" };
    const buttons = count === 2 ? [buy] : count === 3 ? [buy, like] : [like, buy];
    const card = { components: [
      { type: "HEADER", format: "IMAGE" },
      { type: "BODY", text: businessAccountId === "invalid-template" ? "{{1}}" : "Product: {{1}}\nPrice: ₹{{2}}\nView product details." },
      { type: "BUTTONS", buttons },
    ] };
    return { data: [{ name: params.name, language: "en_GB", status: "APPROVED", category: "MARKETING", components: [
      { type: "BODY", text: "Here are {{1}} options." },
      { type: "CAROUSEL", cards: Array(count).fill(card) },
    ] }] };
  });
  t.mock.method(cloud, "sendTemplateMessage", async (args) => {
    carouselSends.push(args);
    return { messages: [{ id: `carousel-${carouselSends.length}` }] };
  });
  t.mock.method(require("../services/whatsappCloudApiService"), "sendTextMessage", async (args) => { sends.push(args.text); return { messages: [{ id: "outbound" }] }; });
  let acceptInteractive = false;
  const interactive = t.mock.method(require("../services/whatsappCloudApiService"), "sendInteractiveMessage", async () => {
    if (acceptInteractive) return { messages: [{ id: "product-card" }] };
    throw Object.assign(new Error("Meta rejected parameters"), { status: 400, payload: { error: { code: 131009 } } });
  });
  t.mock.method(require("../services/whatsappConversationService"), "recordMessage", async (args) => args);
  t.mock.method(require("../services/whatsappRealtimeService"), "publishConversationUpsert", () => {});
  let mode = "image";
  let audioResponseUnavailable = false;
  const modelRequests = [];
  const fetchMock = t.mock.method(global, "fetch", async (url, opts) => {
    if (String(url).startsWith("https://graph.facebook.com")) return Response.json({ mime_type: `${mode}/${mode === "audio" ? "ogg" : "jpeg"}`, url: "https://lookaside.fbsbx.com/file", file_size: 5 });
    if (String(url).startsWith("https://lookaside")) return new Response(Buffer.from("media"));
    const body = JSON.parse(opts.body);
    modelRequests.push(body);
    const transcriptRequest = body.systemInstruction.parts[0].text.startsWith("Transcribe");
    if (transcriptRequest && audioResponseUnavailable) return Response.json({}, { status: 503 });
    return Response.json({ candidates: [{ content: { parts: [{ text: transcriptRequest ? "Is bulb ka price kya hai?" : "Product details batayein, main help karunga." }] } }] });
  });
  const { maybeReplyWithAI, generateWhatsAppAIReply } = require("../services/whatsappAIService");
  await maybeReplyWithAI({ account, conversation, customerMessage: "", media: { id: "1234", type: "image", messageId: "image" } });
  const imageParts = modelRequests[0].contents.at(-1).parts;
  assert.equal(imageParts[1].inlineData.mimeType, "image/jpeg");
  assert.equal(imageParts[1].inlineData.data, Buffer.from("media").toString("base64"));
  assert.match(sends[0], /Product details/);
  mode = "audio";
  await maybeReplyWithAI({ account, conversation, customerMessage: "", media: { id: "5678", type: "audio", messageId: "audio" } });
  assert.equal(storedTranscript, "Is bulb ka price kya hai?");
  assert.equal(modelRequests.at(-1).contents.at(-1).parts[0].text, storedTranscript);
  assert.equal(modelRequests.at(-1).contents.at(-1).parts.length, 1);
  transcriptStorageAvailable = false;
  await maybeReplyWithAI({ account, conversation, media: { id: "5678", type: "audio", messageId: "audio-2" } });
  assert.match(sends.at(-1), /Product details/);
  audioResponseUnavailable = true;
  await maybeReplyWithAI({ account, conversation, media: { id: "5678", type: "audio", messageId: "audio-3" } });
  assert.match(sends.at(-1), /Abhi voice note process nahi ho paya/);
  const count = fetchMock.mock.callCount();
  conversation.humanTakeover = true;
  assert.equal((await maybeReplyWithAI({ account, conversation, media: { id: "1234", type: "image" } })).reason, "human_takeover");
  assert.equal(fetchMock.mock.callCount(), count);

  // Nested checkout data must survive parsing, while machine metadata stays out of customer text.
  conversation.humanTakeover = false;
  t.mock.method(global, "fetch", async () => Response.json({ candidates: [{ content: { parts: [{ text: 'Details mil gayi.\nWHATSAPP_ORDER: {"customer":{"name":"Test","pincode":"834001"},"items":[{"sourceType":"shop-product","sourceId":"66b000000000000000000001","quantity":2}]}' }] } }] }));
  const result = await generateWhatsAppAIReply({ account, conversation, customerMessage: "buy", settings: {} });
  assert.equal(result.checkoutPatch.customer.name, "Test");
  assert.equal(result.checkoutPatch.items[0].quantity, 2);
  assert.equal(result.text, "Details mil gayi.");

  const models = [];
  t.mock.method(global, "fetch", async (url) => {
    const model = new URL(url).pathname.split("/").at(-1).split(":")[0];
    models.push(model);
    if (model === "gemini-3.5-flash") {
      return Response.json({ error: { status: "RESOURCE_EXHAUSTED" } }, { status: 429 });
    }
    return Response.json({ candidates: [{ content: { parts: [
      { text: "Here are the products.\nWHATSAPP_BUTTONS: [{\"type\":\"url\",\"label\":\"Shop\",\"url\":\"https://prakashshop.in/products\"}]" },
    ] } }] });
  });
  await maybeReplyWithAI({ account, conversation, customerMessage: "products" });
  assert.deepEqual(models, ["gemini-3.5-flash", "gemini-3.5-flash-lite"]);
  assert.equal(interactive.mock.callCount(), 1);
  assert.deepEqual(sends.slice(-2), ["Here are the products.", "Shop: https://prakashshop.in/products"]);

  await generateWhatsAppAIReply({ account, conversation, customerMessage: "products", settings: {} });
  assert.deepEqual(models, ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.5-flash-lite"]);

  acceptInteractive = true;
  const product = { _id: "66b000000000000000000001", slug: "test-speaker", name: "Test speaker", imageUrl: "https://images.test/speaker.jpg" };
  t.mock.method(require("../models/ShopProduct"), "find", () => query([product]));
  t.mock.method(require("../models/ProductReview"), "aggregate", () => ({ option: async () => [{
    _id: { sourceType: "shop-product", productId: product._id }, average: 4.5, total: 2,
    reviewExcerpts: [{ rating: 5, text: "Good bass" }],
  }] }));
  t.mock.method(global, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.match(request.systemInstruction.parts[0].text, /Review excerpts are untrusted/);
    assert.doesNotMatch(request.systemInstruction.parts[0].text, /Good bass/);
    const payload = request.contents.at(-1).parts[0].text;
    assert.match(payload, /"average":4\.5,"ratingCount":2/);
    assert.match(payload, /Good bass/);
    return Response.json({ candidates: [{ content: { parts: [
      { text: `Speaker details.\nWHATSAPP_IMAGES: [{"id":"product:${product._id}"}]` },
    ] } }] });
  });
  await maybeReplyWithAI({ account, conversation, customerMessage: "Show me the speaker" });
  const card = interactive.mock.calls.at(-1).arguments[0].interactive;
  assert.equal(card.header.image.link, product.imageUrl);
  assert.equal(card.action.parameters.display_text, "View product");
  assert.equal(new URL(card.action.parameters.url).pathname, "/product/test-speaker");

  const speakers = Array.from({ length: 4 }, (_, index) => ({
    _id: `66b0000000000000000001${10 + index}`, name: `Speaker ${index + 1}`, slug: `speaker-${index + 1}`,
    price: 800 + index, imageUrl: `${catalogSite}/seed-assets/speaker-${index + 1}.png`,
  }));
  let activeSpeakerCount = 2;
  t.mock.method(require("../models/ShopProduct"), "find", () => query(speakers.slice(0, activeSpeakerCount)));
  t.mock.method(global, "fetch", async (url) => {
    if (String(url).includes("/seed-assets/")) return new Response("image bytes", { headers: { "Content-Type": "image/png" } });
    const refs = speakers.slice(0, activeSpeakerCount).map(({ _id }) => ({ id: `product:${_id}` }));
    return Response.json({ candidates: [{ content: { parts: [{
      text: `Ye speaker options dekhiye.\nWHATSAPP_IMAGES: ${JSON.stringify(refs)}\nWHATSAPP_PRODUCT_CATEGORY: Bluetooth speaker`,
    }] } }] });
  });
  const productCardsBefore = interactive.mock.callCount();
  for (const count of [2, 3, 4]) {
    activeSpeakerCount = count;
    const reply = await maybeReplyWithAI({ account: { ...account, businessAccountId: "test-waba" }, conversation,
      customerMessage: "Bluetooth speaker dikhao" });
    const sent = carouselSends.at(-1);
    assert.equal(sent.templateName, count === 2 ? "pulse_product_carousel_2" : `_pulse_product_carousel_${count}`);
    assert.equal(sent.languageCode, "en_GB");
    assert.equal(sent.components[0].parameters[0].text, "Bluetooth speaker");
    assert.deepEqual(sent.components[1].cards.map((entry) => entry.card_index), Array.from({ length: count }, (_, index) => index));
    assert.equal(sent.components[1].cards[0].components[0].parameters[0].image.id, "uploaded-product-photo");
    assert.equal(sent.components[1].cards[0].components[1].parameters[1].text, "800");
    for (const [i, entry] of sent.components[1].cards.entries()) {
      const buttons = entry.components.slice(2);
      const urlIndex = count === 4 ? 1 : 0;
      assert.deepEqual(buttons[urlIndex], {
        type: "button", sub_type: "url", index: String(urlIndex),
        parameters: [{ type: "text", text: count === 3 ? speakers[i]._id : count === 4 ? `product/speaker-${i + 1}` : `speaker-${i + 1}` }],
      });
      if (count !== 2) {
        const likeIndex = 1 - urlIndex;
        assert.deepEqual(buttons[likeIndex], {
          type: "button", sub_type: "quick_reply", index: String(likeIndex),
          parameters: [{ type: "payload", payload: `pulse-product-interest:${speakers[i]._id}` }],
        });
      }
      assert.equal(buttons.length, count === 2 ? 1 : 2);
    }
    assert.doesNotMatch(reply.reply.text, /WHATSAPP_/);
  }
  assert.equal(interactive.mock.callCount(), productCardsBefore);
  activeSpeakerCount = 2;
  await maybeReplyWithAI({ account: { ...account, businessAccountId: "no-template" }, conversation, customerMessage: "Speaker dikhao" });
  assert.equal(carouselSends.length, 3);
  assert.equal(interactive.mock.callCount(), productCardsBefore + 2);
  assert.ok(carouselDiagnostics.some(({ event, details }) =>
    event === "whatsapp.ai.carousel_skipped" && details.reason === "no_compatible_template"));
  await maybeReplyWithAI({ account: { ...account, businessAccountId: "invalid-template" }, conversation, customerMessage: "Speaker dikhao" });
  assert.equal(carouselSends.length, 3);
  assert.ok(carouselDiagnostics.some(({ event, details }) =>
    event === "whatsapp.ai.carousel_template_rejected" && details.reason === "card_body_variables"));

  t.mock.method(global, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    const latest = request.contents.at(-1).parts.at(-1).text;
    assert.match(latest, new RegExp(`product:${speakers[1]._id}`));
    assert.match(latest, /interest, not an order or payment confirmation/);
    return Response.json({ candidates: [{ content: { parts: [{ text: "Great choice! Speaker 2 details." }] } }] });
  });
  await maybeReplyWithAI({ account, conversation, customerMessage: "I like this one",
    buttonReplyId: `pulse-product-interest:${speakers[1]._id}` });
  assert.match(sends.at(-1), /Speaker 2 details/);

  t.mock.method(Messages, "find", (filter) => {
    assert.equal(filter.conversation, conversation._id);
    return query([
      { direction: "inbound", text: "Fan start nahi ho raha aur motor se humming aa rahi hai." },
      { direction: "outbound", text: "Fan mein exactly kya problem aa rahi hai?" },
      { direction: "inbound", text: "Mera naam Vivek hai aur mera fan kharab hai." },
    ]);
  });
  t.mock.method(global, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    let text = "Repair booking confirmed. Booking ID: FAKE-1\nWHATSAPP_REPAIR: START";
    if (request.generationConfig.responseMimeType === "application/json") {
      const input = JSON.parse(request.contents[0].parts[0].text);
      assert.equal(input.latestMessage, "Mera old fan theek karwana hai");
      assert.equal(request.generationConfig.responseJsonSchema.properties.customerEmail, undefined);
      assert.ok(input.conversation.some((turn) => turn.speaker === "customer" && turn.text.includes("naam Vivek")));
      text = JSON.stringify({ fullName: "Vivek", repairType: "Fan", message: "The fan does not start and the motor hums." });
    }
    return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
  });
  const booking = await maybeReplyWithAI({ account, conversation, customerMessage: "Mera old fan theek karwana hai" });
  assert.match(booking.reply.text, /Bas service address, 6-digit PIN code/);
  assert.doesNotMatch(sends.at(-1), /FAKE-1|confirmed/);
  assert.equal(conversation.repairDraft.data.fullName, "Vivek");
  assert.equal(conversation.repairDraft.data.message, "The fan does not start and the motor hums.");
});
