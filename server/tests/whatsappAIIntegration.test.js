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
  const textSends = [];
  let rejectQuote = false;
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
  t.mock.method(require("../services/whatsappCloudApiService"), "sendTextMessage", async (args) => {
    if (args.replyToMessageId && rejectQuote) throw Object.assign(new Error("Invalid context"), { status: 400, payload: { error: { code: 131009 } } });
    textSends.push(args); sends.push(args.text); return { messages: [{ id: "outbound" }] };
  });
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
      { text: "Here are the products.\nWHATSAPP_BUTTONS: [{\"type\":\"url\",\"label\":\"Shop\",\"url\":\"https://prakashelectronics.in/products\"}]" },
    ] } }] });
  });
  await maybeReplyWithAI({ account, conversation, customerMessage: "products" });
  assert.deepEqual(models, ["gemini-3.5-flash", "gemini-3.5-flash-lite"]);
  assert.equal(interactive.mock.callCount(), 1);
  assert.deepEqual(sends.slice(-2), ["Here are the products.", "Shop: https://prakashelectronics.in/products"]);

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

  // Previously delivered results must be quoted, not sent as a duplicate carousel.
  const { formatINR } = require("../utils/productPricing");
  const oldCarousel = (count) => ({
    account: account._id, conversation: conversation._id, customerWaId: conversation.customerWaId,
    direction: "outbound", sender: "ai", type: "interactive", status: "delivered", waMessageId: "wamid.old-carousel-" + count,
    text: speakers.slice(0, count).map(({ name, price }) => `${name} · ${formatINR(price)}`).join("\n"),
    buttons: speakers.slice(0, count).map(({ slug }) => ({ type: "url", url: `${catalogSite}/product/${slug}` })),
    meta: { kind: "product_carousel", productIds: speakers.slice(0, count).map(({ _id }) => _id) },
  });
  let prior = [oldCarousel(3)];
  t.mock.method(Messages, "find", () => query([...prior]));
  activeSpeakerCount = 3;
  const beforeQuotes = textSends.length;
  const beforeCards = interactive.mock.callCount();
  const beforeCarousels = carouselSends.length;
  const waAccount = { ...account, businessAccountId: "test-waba" };
  await maybeReplyWithAI({ account: waAccount, conversation, customerMessage: "Bluetooth speaker dobara dikhao" });
  assert.equal(carouselSends.length, beforeCarousels);
  assert.equal(interactive.mock.callCount(), beforeCards);
  assert.equal(textSends.length, beforeQuotes + 1);
  assert.equal(textSends.at(-1).replyToMessageId, "wamid.old-carousel-3");

  // Partial match: reuse the old 2-card carousel and send the third as a new card.
  prior = [oldCarousel(2)];
  const quoteCount = () => textSends.filter((send) => send.replyToMessageId).length;
  const beforePartial = quoteCount();
  await maybeReplyWithAI({ account: waAccount, conversation, customerMessage: "Bluetooth speaker dikhao" });
  assert.equal(quoteCount(), beforePartial + 1);
  assert.equal(carouselSends.length, beforeCarousels);
  assert.equal(interactive.mock.callCount(), beforeCards + 1);
  assert.equal(interactive.mock.calls.at(-1).arguments[0].interactive.action.parameters.url, `${catalogSite}/product/speaker-3`);

  // A changed carousel price must cause a fresh result, not a stale quote.
  prior = [oldCarousel(3)];
  prior[0].text = prior[0].text.replace(formatINR(speakers[0].price), "₹1");
  const beforeStale = quoteCount();
  await maybeReplyWithAI({ account: waAccount, conversation, customerMessage: "Bluetooth speaker dikhao" });
  assert.equal(quoteCount(), beforeStale);
  assert.equal(carouselSends.length, beforeCarousels + 1);

  // Explicitly asking for more options never resends the three old products.
  prior = [oldCarousel(3)];
  const beforeMore = quoteCount();
  await maybeReplyWithAI({ account: waAccount, conversation, customerMessage: "More speakers please" });
  assert.equal(quoteCount(), beforeMore);
  assert.equal(carouselSends.length, beforeCarousels + 1);
  assert.match(sends.at(-1), /matching options/);

  // If Meta cannot attach the original context, fall back to the fresh result.
  rejectQuote = true;
  await maybeReplyWithAI({ account: waAccount, conversation, customerMessage: "Bluetooth speaker dobara dikhao" });
  rejectQuote = false;
  assert.equal(carouselSends.length, beforeCarousels + 2);

  // An identical specific request resolves to the old current result even
  // if Gemini now suggests an additional product.
  prior = [oldCarousel(3)];
  prior[0].meta.productRequestKey = require("../services/whatsappReplyReuseService").productRequestKey("Show Bluetooth speaker");
  activeSpeakerCount = 4;
  const priorKeyCards = interactive.mock.callCount();
  await maybeReplyWithAI({ account: waAccount, conversation, customerMessage: "Bluetooth speaker dobara dikhao" });
  assert.equal(textSends.at(-1).replyToMessageId, "wamid.old-carousel-3");
  assert.equal(interactive.mock.callCount(), priorKeyCards);
  assert.equal(carouselSends.length, beforeCarousels + 2);

  // A model-selected opaque reference to stable information is a real quote,
  // and a duplicate URL button is not sent again.
  const addressUrl = `${catalogSite}/contact`;
  prior = [{ ...oldCarousel(2), waMessageId: "wamid.address", type: "interactive",
    text: "Find our store address and contact details on the contact page.",
    buttons: [{ type: "url", url: addressUrl }], meta: {} }];
  t.mock.method(global, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.match(request.systemInstruction.parts[0].text, /"ref":"H1"/);
    return Response.json({ candidates: [{ content: { parts: [{
      text: `Yeh raha.\nWHATSAPP_QUOTES: ["H1"]\nWHATSAPP_BUTTONS: [{"type":"url","label":"Contact","url":"${addressUrl}"}]`,
    }] } }] });
  });
  await maybeReplyWithAI({ account: waAccount, conversation, customerMessage: "Address dobara bhejo" });
  assert.equal(textSends.at(-1).replyToMessageId, "wamid.address");
  assert.equal(interactive.mock.callCount(), priorKeyCards);
  assert.doesNotMatch(textSends.at(-1).text, /WHATSAPP_QUOTES/);

  // Payment requests are checked and quoted before invoking Gemini.
  const orderId = "PEABCDEFGHJK";
  prior = [{ ...oldCarousel(2), waMessageId: "wamid.payment", sender: "system",
    text: "Payment request", meta: { kind: "payment_request", orderId } }];
  const payable = { _id: "order-1", orderId, source: "whatsapp", whatsappAccount: account._id, whatsappConversation: conversation._id,
    paymentMethod: "online", paymentStatus: "pending", orderStatus: "awaiting_payment", total: 500,
    razorpayPaymentLinkId: "plink_test", paymentRequestMessageId: "wamid.payment", paymentLinkUrl: "https://rzp.io/i/test" };
  t.mock.method(require("../models/Order"), "find", () => query([payable]));
  t.mock.method(require("../models/Order"), "exists", async () => true);
  t.mock.method(require("../services/razorpayService"), "getPaymentLink", async () => ({
    id: payable.razorpayPaymentLinkId, reference_id: orderId, short_url: payable.paymentLinkUrl,
    currency: "INR", status: "created", amount: 50000, amount_paid: 0,
  }));
  const paymentReply = await maybeReplyWithAI({ account: waAccount, conversation, customerMessage: "Payment link do" });
  assert.equal(paymentReply.reply.model, "payment_reference");
  assert.equal(textSends.at(-1).replyToMessageId, "wamid.payment");
  assert.doesNotMatch(textSends.at(-1).text, /https:\/\/rzp\.io/);

  // Reproduce the reported screenshot: a speaker history exists, but the
  // customer directly replies to an older, already-paid fan payment card.
  const fanOrderId = "PEPOLARABCDE";
  const paidFanMessage = { ...oldCarousel(2), waMessageId: "wamid.paid-fan-card", sender: "system",
    text: "Polar Megamite Ceiling Fan — Quantity 1", meta: { kind: "awaiting_payments", orderId: fanOrderId } };
  const paidFanOrder = { ...payable, _id: "fan-order", orderId: fanOrderId, paymentStatus: "paid", orderStatus: "confirmed",
    total: 1543.97, paymentRequestMessageId: paidFanMessage.waMessageId,
    items: [{ productName: "Polar Megamite Ceiling Fan" }] };
  prior = [oldCarousel(3), ...prior];
  t.mock.method(Messages, "findOne", (filter) => {
    assert.equal(filter.account, account._id);
    assert.equal(filter.conversation, conversation._id);
    assert.equal(filter.customerWaId, conversation.customerWaId);
    return query(filter.waMessageId === paidFanMessage.waMessageId ? paidFanMessage
      : prior.find((message) => message.waMessageId === filter.waMessageId) || null);
  });
  t.mock.method(require("../models/Order"), "find", () => query([payable, paidFanOrder]));
  const noGemini = t.mock.method(global, "fetch", async () => { throw new Error("Explicit quoted payment must not reach Gemini"); });
  const beforePaid = textSends.length;
  const beforePaidCards = interactive.mock.callCount();
  const beforePaidCarousels = carouselSends.length;
  const inbound = { account: waAccount, conversation, customerMessage: "Ye link fir se bhejo" };
  const completed = await maybeReplyWithAI({ ...inbound, replyToMessageId: paidFanMessage.waMessageId });
  assert.equal(completed.reply.model, "payment_reference");
  assert.equal(textSends.length, beforePaid + 1);
  assert.equal(textSends.at(-1).replyToMessageId, paidFanMessage.waMessageId);
  assert.match(textSends.at(-1).text, /payment pehle hi complete/i);
  assert.doesNotMatch(textSends.at(-1).text, /speaker|rzp\.io/i);
  assert.equal(interactive.mock.callCount(), beforePaidCards);
  assert.equal(carouselSends.length, beforePaidCarousels);
  assert.equal(noGemini.mock.callCount(), 0);
  // The second production screenshot used only dots, not a link keyword.
  // These replies must retain the payment target and NEVER invoke Gemini
  // or emit old speaker results, even with an unrelated unpaid order.
  for (const customerMessage of ["....", "???", "hmm", "👍", "हाँ"]) {
    const before = textSends.length;
    const response = await maybeReplyWithAI({ ...inbound, customerMessage, replyToMessageId: paidFanMessage.waMessageId });
    assert.equal(response.reply.model, "payment_reference");
    assert.equal(textSends.length, before + 1);
    assert.equal(textSends.at(-1).replyToMessageId, paidFanMessage.waMessageId);
    assert.match(textSends.at(-1).text, /payment pehle hi complete/i);
    assert.match(textSends.at(-1).text, /kya jaanna chahte hain/);
    assert.doesNotMatch(textSends.at(-1).text, /speaker|rzp\.io/i);
  }
  const pendingDotReply = await maybeReplyWithAI({ ...inbound, customerMessage: "....", replyToMessageId: "wamid.payment" });
  assert.equal(pendingDotReply.reply.model, "payment_reference");
  assert.equal(textSends.at(-1).replyToMessageId, "wamid.payment");
  assert.match(textSends.at(-1).text, /Payment abhi complete nahi hua/);
  assert.doesNotMatch(textSends.at(-1).text, /rzp\.io|tap karke payment card kholein|speaker/i);
  assert.match(textSends.at(-1).text, /kya jaanna chahte hain/);
  // Transcribed voice notes enter the same exact-context routing as text.
  let nonTranscriptionCalls = 0;
  t.mock.method(global, "fetch", async (url, opts) => {
    const u = String(url);
    if (u.startsWith("https://graph.facebook.com")) return Response.json({ mime_type: "audio/ogg", url: "https://lookaside.fbsbx.com/file", file_size: 5 });
    if (u.startsWith("https://lookaside")) return new Response(Buffer.from("media"));
    const req = JSON.parse(opts.body);
    if (!req.systemInstruction.parts[0].text.startsWith("Transcribe")) { nonTranscriptionCalls++; throw new Error("No model old-topic fallback"); }
    return Response.json({ candidates: [{ content: { parts: [{ text: "Ye link fir se bhejo" }] } }] });
  });
  await maybeReplyWithAI({ ...inbound, customerMessage: "", replyToMessageId: paidFanMessage.waMessageId,
    media: { id: "6789", type: "audio", messageId: "wamid.audio-payment" } });
  assert.equal(textSends.at(-1).replyToMessageId, paidFanMessage.waMessageId);
  assert.match(textSends.at(-1).text, /payment pehle hi complete/);
  assert.equal(nonTranscriptionCalls, 0);
  t.mock.method(global, "fetch", async () => { throw new Error("Explicit reference must not reach model"); });
  await maybeReplyWithAI({ ...inbound, customerMessage: "Ye link mat bhejo", replyToMessageId: paidFanMessage.waMessageId });
  assert.match(textSends.at(-1).text, /dobara nahi bhejunga/);
  assert.equal(textSends.at(-1).replyToMessageId, undefined);
  // A non-keyword question on the payment card must not fall back either.
  await maybeReplyWithAI({ ...inbound, customerMessage: "warranty?", replyToMessageId: paidFanMessage.waMessageId });
  assert.equal(textSends.at(-1).replyToMessageId, paidFanMessage.waMessageId);
  assert.match(textSends.at(-1).text, /selected payment card/);
  await maybeReplyWithAI({ ...inbound, customerMessage: "....", replyToMessageId: "wamid.unavailable" });
  assert.match(textSends.at(-1).text, /verify nahi ho paya/);
  assert.equal(textSends.at(-1).replyToMessageId, undefined);
  await maybeReplyWithAI({ ...inbound, customerMessage: "...." });
  assert.match(textSends.at(-1).text, /kis cheez mein help/);
  assert.equal(textSends.at(-1).replyToMessageId, undefined);
  await maybeReplyWithAI({ ...inbound, customerMessage: "....", replyToMessageId: prior[0].waMessageId });
  assert.equal(textSends.at(-1).replyToMessageId, prior[0].waMessageId);
  assert.match(textSends.at(-1).text, /kya jaanna chahte hain/);
  assert.equal(interactive.mock.callCount(), beforePaidCards);
  assert.equal(carouselSends.length, beforePaidCarousels);
  assert.equal(noGemini.mock.callCount(), 0);
  // Without a resolved target this exact vague request must ask, not guess.
  await maybeReplyWithAI({ ...inbound, replyToMessageId: "wamid.unavailable" });
  assert.match(textSends.at(-1).text, /verify nahi ho paya/);
  assert.equal(textSends.at(-1).replyToMessageId, undefined);
  await maybeReplyWithAI(inbound);
  assert.match(textSends.at(-1).text, /Kaunsa link/);
  assert.equal(textSends.at(-1).replyToMessageId, undefined);
  // A selected old product result is still reused exactly (not the payment).
  activeSpeakerCount = 3;
  await maybeReplyWithAI({ ...inbound, replyToMessageId: prior[0].waMessageId });
  assert.equal(textSends.at(-1).replyToMessageId, prior[0].waMessageId);
  assert.equal(carouselSends.length, beforePaidCarousels);
  assert.equal(noGemini.mock.callCount(), 0);
  conversation.checkout = { token: "stale-checkout", quoteHash: "old-review", updatedAt: Date.now() };
  const stale = await maybeReplyWithAI({ account: waAccount, conversation, customerMessage: "haan" });
  assert.match(stale.reply.text, /Current order review/);
  conversation.checkout = undefined;
  // A meaningful follow-up not covered by the keyword matcher is still
  // anchored; even deliberately wrong model references cannot emit unrelated cards.
  const selected = oldCarousel(2);
  prior = [selected, oldCarousel(3)];
  t.mock.method(Messages, "findOne", (filter) => query(prior.find((message) => message.waMessageId === filter.waMessageId)));
  t.mock.method(global, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.equal(request.contents.length, 1);
    assert.match(request.contents[0].parts.at(-1).text, /CUSTOMER'S EXPLICIT WHATSAPP REPLY TARGET/);
    assert.match(request.systemInstruction.parts[0].text, /"ref":"H1"/);
    assert.doesNotMatch(request.systemInstruction.parts[0].text, /"ref":"H2"/);
    return Response.json({ candidates: [{ content: { parts: [{
      text: `Selected speakers ki weight detail confirm karni hogi.\nWHATSAPP_QUOTES: ["H2"]\nWHATSAPP_IMAGES: [{"id":"product:${speakers[2]._id}"}]\nWHATSAPP_BUTTONS: [{"type":"url","label":"Other","url":"${catalogSite}/product/speaker-3"}]`,
    }] } }] });
  });
  const countBeforeFollowup = textSends.length;
  const followup = await maybeReplyWithAI({ ...inbound, customerMessage: "weight?", replyToMessageId: selected.waMessageId });
  assert.match(followup.reply.text, /weight detail/);
  assert.equal(followup.reply.quoteTargets.length, 0);
  assert.equal(followup.reply.images.length, 0);
  assert.equal(followup.reply.buttons.length, 0);
  assert.equal(textSends.length, countBeforeFollowup + 1);
  assert.equal(interactive.mock.callCount(), beforePaidCards);
  assert.equal(carouselSends.length, beforePaidCarousels);
  t.mock.method(global, "fetch", async () => Response.json({ candidates: [{ content: { parts: [{
    text: `Check https://invalid.example/pay\nWHATSAPP_BUTTONS: [{"type":"url","label":"Pay","url":"https://invalid.example/pay"}]\nWHATSAPP_QUOTES: ["H1"]`,
  }] } }] }));
  const badLink = await generateWhatsAppAIReply({ account: waAccount, conversation, customerMessage: "Fan repair charges?", settings: {} });
  assert.equal(badLink.buttons.length, 0);
  assert.equal(badLink.quoteTargets.length, 0);
  assert.doesNotMatch(badLink.text, /invalid\.example/);
  prior = [];
  activeSpeakerCount = 2;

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
