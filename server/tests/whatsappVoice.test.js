const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { EventEmitter } = require("node:events");
const express = require("express");
const env = require("../config/env");
const voice = require("../services/whatsappVoiceService");
const { bindVoiceSession, createGeminiConfirmation, createOpenAIRealtime, createUsageTracker } = require("../services/whatsappVoiceAudio");
const { createConfirmation, createVoiceTools } = require("../services/whatsappVoiceTools");
const { handleWhatsAppWebhook, verifyWhatsAppWebhook } = require("../controllers/whatsappWebhookController");

const config = { phoneNumberId: "123456", businessAccountId: "234567" };
const from = "919876543210";
const now = () => String(Math.floor(Date.now() / 1000));
const offer = (id = "wacid.example", phone = from) => ({
  id, event: "connect", from: phone, timestamp: now(), direction: "USER_INITIATED",
  session: { sdp_type: "offer", sdp: "v=0\r\n" },
});
const terminate = (id = "wacid.example") => ({ id, event: "terminate", from, direction: "USER_INITIATED", status: "COMPLETED", duration: 12 });
const payload = (...calls) => ({
  object: "whatsapp_business_account",
  entry: [{ id: config.businessAccountId, changes: [{ field: "calls",
    value: { metadata: { phone_number_id: config.phoneNumberId }, calls } }] }],
});

function store() {
  const rows = new Map();
  const equal = (left, right) => left instanceof Date && right instanceof Date ? +left === +right : left === right;
  const matches = (row, filter) => Object.entries(filter).every(([key, value]) => {
    if (key === "$or") return value.some((part) => matches(row, part));
    if (value?.$in) return value.$in.includes(row[key]);
    if (value?.$lte) return row[key] <= value.$lte;
    if (value?.$gt) return row[key] > value.$gt;
    if (value?.$ne) return !equal(row[key], value.$ne);
    if (typeof value?.$exists === "boolean") return Object.hasOwn(row, key) === value.$exists;
    return equal(row[key], value);
  });
  const query = (value) => ({
    lean: async () => structuredClone(value),
    limit: () => query(value),
    select: () => query(value),
    sort: () => query([...value].sort((a, b) => b.slot - a.slot)),
  });
  const find = (filter) => [...rows.values()].filter((row) => matches(row, filter));
  const mutate = (row, update) => {
    Object.assign(row, update.$set);
    for (const key of Object.keys(update.$unset || {})) delete row[key];
    for (const [key, value] of Object.entries(update.$inc || {})) row[key] = (row[key] || 0) + value;
  };
  return {
    rows,
    async create(data) {
      if (rows.has(data._id) || (data.slot != null && find({ slot: data.slot }).length)) {
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      }
      rows.set(data._id, structuredClone(data));
      return structuredClone(data);
    },
    findById: (id) => query(rows.get(id)),
    findOne: (filter) => query(find(filter)[0]),
    find: (filter) => query(find(filter)),
    exists: async (filter) => Boolean(find(filter).length),
    async updateOne(filter, update) {
      const row = find(filter)[0];
      if (row) mutate(row, update);
      return { modifiedCount: row ? 1 : 0 };
    },
    findOneAndUpdate(filter, update) {
      const row = find(filter)[0];
      if (row) mutate(row, update);
      return query(row);
    },
  };
}

function fixture({ maxConcurrent = 1, enabled = true, acceptError, outboundEnabled = false, customerState } = {}) {
  const calls = store();
  const signals = [];
  const life = voice.createVoiceService({ calls, config: { ...config, outboundEnabled }, customerState,
    loadSettings: async () => ({ enabled, maxConcurrent, provider: "gemini", model: "gemini-3.8-live", voice: "Kore", greeting: "Namaste", languages: ["hi"] }),
    transport: {
      accept: async (call, sdp) => {
        signals.push(["accept", call._id, sdp, call.roomName]);
        if (acceptError) throw acceptError;
      },
      reject: async (call) => signals.push(["reject", call._id]),
      disconnect: async (call, byMeta) => signals.push(["disconnect", call._id, byMeta]),
      dial: async (call) => { signals.push(["dial", call._id]); return "wacid.outbound"; },
      connectOutbound: async (call, sdp) => signals.push(["connect", call.metaCallId, sdp]),
      dispatchOutbound: async (room) => signals.push(["dispatch", room]),
    },
  });
  const receive = async (...events) => {
    const work = await Promise.all(voice.parseCallEvents(payload(...events)).map(life.receive));
    await Promise.all(work.filter(Boolean).map((run) => run()));
  };
  return { ...life, receive, calls, signals };
}

test("customer-initiated calls ring independently of outbound permission and a blocked customer is rejected", async () => {
  const life = fixture({ customerState: async (_sender, phone) => phone === from ? { blockedAt: new Date() } : null });
  await life.receive(offer("blocked"), offer("incoming", "918765432109"));
  assert.equal(life.calls.rows.get("blocked").errorCode, "customer_blocked");
  assert.equal(life.calls.rows.get("incoming").state, "incoming");
  assert.ok(life.signals.some(([action, id]) => action === "reject" && id === "blocked"));
  assert.ok(life.signals.some(([action, id]) => action === "accept" && id === "incoming"));
  assert.equal(await life.startOutbound(from), false);
});

test("outbound calls share capacity and dispatch the agent only after the matching SDP answer", async () => {
  assert.equal(await fixture().startOutbound(from), false);
  const life = fixture({ outboundEnabled: true });
  assert.equal(await life.startOutbound(from), true);
  const [call] = life.calls.rows.values();
  assert.equal(await life.startOutbound(from), false);
  assert.deepEqual(life.signals, [["dial", call._id]]);
  const answer = { ...offer("wacid.outbound"), direction: "BUSINESS_INITIATED", to: from,
    biz_opaque_callback_data: call._id, session: { sdp_type: "answer", sdp: "v=0\r\n" } };
  await life.receive({ ...answer, to: "918765432109" });
  assert.equal(life.signals.length, 1);
  await life.receive(answer, answer);
  assert.deepEqual(life.signals.slice(1), [["connect", "wacid.outbound", "v=0\r\n"], ["dispatch", call.roomName]]);
  await life.receive({ ...terminate("wacid.outbound"), direction: "BUSINESS_INITIATED", to: from });
  assert.equal(life.calls.rows.get(call._id).state, "completed");
  assert.equal(life.calls.rows.get(call._id).slot, undefined);
});

test("the end-call tool requires a fresh final spoken goodbye from the active caller", async () => {
  let active = true;
  let endings = 0;
  const consent = createConfirmation();
  const tools = createVoiceTools({ call: { _id: "voice", phone: from }, consent,
    endCall: () => { endings++; return true; }, services: { Call: { exists: async () => active } } });
  const speak = (itemId, transcript) => {
    consent.speechStarted(Date.now(), itemId);
    consent.transcript({ isFinal: true, itemId, transcript });
  };
  assert.equal((await tools.end_call.execute({})).status, "keep_listening");
  speak("hello", "Hello");
  assert.equal((await tools.end_call.execute({})).status, "keep_listening");
  speak("ack", "Haan");
  assert.equal((await tools.end_call.execute({})).status, "keep_listening");
  speak("old-goodbye", "Goodbye");
  speak("question", "Can you check my order?");
  consent.transcript({ isFinal: true, itemId: "old-goodbye", transcript: "Goodbye" });
  assert.equal((await tools.end_call.execute({})).status, "keep_listening");
  speak("goodbye", "Call band kar dijiye.");
  assert.equal((await tools.end_call.execute({})).status, "ending_call");
  assert.equal((await tools.end_call.execute({})).status, "keep_listening");
  active = false;
  speak("after-close", "Goodbye");
  assert.equal((await tools.end_call.execute({})).status, "unavailable");
  assert.equal(endings, 1);
});

test("Meta payload only routes inbound offers and extracts the documented BSUID and terminate fields", () => {
  const body = payload(offer(), { ...offer("out"), direction: "BUSINESS_INITIATED" },
    { ...offer("answer"), session: { sdp_type: "answer", sdp: "v=0" } },
    { ...offer("scoped"), from: undefined, from_user_id: "IN.ABC123" },
    { ...terminate(), status: "FAILED", errors: [{ code: 138001, message: "private detail" }] });
  const events = voice.parseCallEvents(body);
  assert.deepEqual(events.map((event) => event.id), ["wacid.example", "scoped", "wacid.example"]);
  assert.equal(events[1].caller, "IN.ABC123");
  assert.equal(events[2].errorCode, "meta_138001");
  assert.equal(events[2].duration, 12);
  assert.equal(events[2].failed, true);
  assert.deepEqual(voice.parseCallEvents({ object: "whatsapp_business_account", entry: [null] }), []);
});

test("valid HMAC reaches the calling path while modified bytes fail and the Meta challenge still works", async (t) => {
  t.mock.method(voice, "configurationReady", () => true);
  t.mock.method(voice, "ensureIndexes", async () => {});
  const delivered = [];
  t.mock.method(voice, "receive", async (event) => async () => { delivered.push(event); });
  const { enabled, webhookVerifyToken } = env.whatsapp;
  const voiceEnabled = env.pulseVoice.enabled;
  const secret = env.metaApp.appSecret;
  Object.assign(env.whatsapp, { enabled: true, webhookVerifyToken: "test-verify" });
  env.metaApp.appSecret = "voice-test-secret";
  env.pulseVoice.enabled = true;
  t.after(() => {
    Object.assign(env.whatsapp, { enabled, webhookVerifyToken });
    env.metaApp.appSecret = secret;
    env.pulseVoice.enabled = voiceEnabled;
  });
  const app = express();
  app.get("/whatsapp/webhook", verifyWhatsAppWebhook);
  app.post("/whatsapp/webhook", express.raw({ type: "application/json" }), handleWhatsAppWebhook);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => { server.close(); });
  const url = `http://127.0.0.1:${server.address().port}/whatsapp/webhook`;
  const raw = JSON.stringify(payload(offer()));
  const signature = "sha256=" + createHmac("sha256", env.metaApp.appSecret).update(raw).digest("hex");
  const headers = { "Content-Type": "application/json", "x-hub-signature-256": signature };
  assert.equal((await fetch(url, { method: "POST", headers, body: raw + " " })).status, 403);
  assert.equal(delivered.length, 0);
  assert.equal((await fetch(url, { method: "POST", headers, body: raw })).status, 200);
  assert.equal(delivered[0].id, "wacid.example");
  assert.equal(await (await fetch(url + "?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=123")).text(), "123");
});

test("duplicate and concurrent offers reserve separate rooms, enforce capacity and release on signed hang-up", async () => {
  const { receive, calls, signals } = fixture({ maxConcurrent: 2 });
  await receive(offer("first"), offer("first"), offer("second", "918765432109"), offer("third"));
  assert.equal(signals.filter(([signal, id]) => signal === "accept" && id === "first").length, 1);
  assert.equal(calls.rows.get("first").provider, "gemini");
  assert.equal(signals.filter(([signal]) => signal === "accept").length, 2);
  assert.equal(new Set(signals.filter(([signal]) => signal === "accept").map((entry) => entry[3])).size, 2);
  assert.equal(calls.rows.get("third").state, "missed");
  assert.deepEqual(signals.find(([signal]) => signal === "reject"), ["reject", "third"]);
  await receive(terminate("first"), terminate("first"));
  assert.equal(calls.rows.get("first").state, "completed");
  assert.equal(calls.rows.get("first").durationSeconds, 12);
  assert.equal(signals.filter(([signal]) => signal === "disconnect").length, 1);
  assert.deepEqual(signals.find(([signal]) => signal === "disconnect"), ["disconnect", "first", true]);
  await receive(offer("fourth"));
  assert.equal(calls.rows.get("fourth").state, "incoming");
});

test("reconciles expired calls and connector errors, rejects disabled calls and handles terminate-before-connect", async () => {
  const failed = fixture({ acceptError: new Error("private SDP") });
  await failed.receive(offer());
  assert.equal(failed.calls.rows.get("wacid.example").errorCode, "connector_accept");
  assert.equal(failed.calls.rows.get("wacid.example").slot, undefined);
  assert.deepEqual(failed.signals.at(-1), ["disconnect", "wacid.example", false]);
  const life = fixture();
  await life.receive({ ...terminate("late"), duration: undefined });
  await life.receive(offer("late"), offer("expire"));
  assert.equal(life.calls.rows.get("late").state, "missed");
  life.calls.rows.get("expire").deadline = new Date(0);
  await life.expire();
  assert.equal(life.calls.rows.get("expire").errorCode, "connection_timeout");
  const disabled = fixture({ enabled: false });
  await disabled.receive(offer());
  assert.deepEqual(disabled.signals, [["reject", "wacid.example"]]);
});

function speech(consent, transcript, itemId = "turn") {
  consent.speechStarted(Date.now() + 1, itemId);
  consent.transcript({ isFinal: true, itemId, transcript });
}

function geminiSpeech(adapter, transcript, itemId = "turn") {
  const beganAt = Date.now() + 1;
  adapter.onSpeechBoundary({ newState: "speaking", speechTimestamp: beganAt });
  adapter.onTranscript({ itemId, transcript, isFinal: false });
  adapter.onSpeechBoundary({ newState: "listening", speechTimestamp: beganAt + 1 });
  adapter.onTranscript({ itemId, transcript, isFinal: true, turnStartedAt: beganAt + 1 });
}

const repairDetails = { fullName: "Test Person", phoneNumber: "9876543210", device: "TV", brand: "Brand",
  problem: "No picture", address: "12 Main Road", pincode: "825101" };
const orderDetails = { method: "online", customer: { name: "Test Person", phone: "9876543210",
  address: "12 Main Road", pincode: "825101" },
  items: [{ sourceType: "shop-product", sourceId: "1234567890abcdef12345678", quantity: 2 }] };

test("repair requires a new explicit utterance and queues one WhatsApp confirmation with the booking", async () => {
  const consent = createConfirmation();
  const adapter = createGeminiConfirmation(consent);
  let created = 0;
  const tools = createVoiceTools({ call: { _id: "first", phone: from, phoneNumberId: "business-phone" }, consent, services: {
    Call: { exists: async () => true },
    createRepairBooking: async ({ data, source, voicePhoneNumberId }) => {
      assert.equal(data.whatsappNumber, from);
      assert.equal(data.repairType, "TV Brand");
      assert.equal(source, "whatsapp-voice");
      assert.equal(voicePhoneNumberId, "business-phone");
      created++;
      return { _id: "booking", voiceWhatsAppPhoneNumberId: voicePhoneNumberId };
    },
  } });
  geminiSpeech(adapter, "Confirm the repair and message me", "early");
  assert.equal((await tools.review_repair.execute({ fullName: repairDetails.fullName, device: repairDetails.device })).status, "needs_details");
  assert.equal((await tools.submit_repair.execute({})).status, "review_required");
  const { fullName: _name, device: _device, phoneNumber: _phone, ...remaining } = repairDetails;
  assert.equal((await tools.review_repair.execute({ ...remaining, useWhatsAppNumber: true })).status, "awaiting_confirmation");
  assert.equal((await tools.submit_repair.execute({})).status, "awaiting_confirmation");
  consent.assistantSpoken("TV repair, problem no picture, service address Test Road, PIN 825101. Should I book this repair?");
  geminiSpeech(adapter, "Don't confirm the repair");
  assert.equal((await tools.submit_repair.execute({})).status, "awaiting_confirmation");
  consent.assistantSpoken("TV repair, problem no picture, service address Test Road, PIN 825101. Should I book this repair?");
  geminiSpeech(adapter, "जी हाँ।", "approved");
  const [first, second] = await Promise.all([tools.submit_repair.execute({}), tools.submit_repair.execute({})]);
  assert.deepEqual(first, { status: "booked", reference: "booking", whatsappQueued: true });
  assert.deepEqual(first, second);
  assert.equal(created, 1);
});

test("repair accepts natural consent in English, Hindi and Hinglish only after the current full review", async () => {
  for (const answer of ["Yes, please.", "Sure, go ahead.", "Haan.", "Haan, sab sahi hai.", "Theek hai, kar dijiye.", "जी हाँ।", "ठीक है, कर दीजिए।"]) {
    const consent = createConfirmation();
    let count = 0;
    const tools = createVoiceTools({ call: { _id: "repair", phone: from, phoneNumberId: "business-phone" }, consent, services: {
      Call: { exists: async () => true },
      createRepairBooking: async ({ voicePhoneNumberId }) => { count++; return { _id: "booking", voiceWhatsAppPhoneNumberId: voicePhoneNumberId }; },
    } });
    speech(consent, "Haan", "before-review");
    await tools.review_repair.execute(repairDetails);
    assert.equal((await tools.submit_repair.execute({})).status, "awaiting_confirmation");
    for (const [i, text] of ["Hmm", "Yes but not today", "Haan lekin pincode galat hai", "हाँ लेकिन अभी नहीं"].entries()) {
      consent.assistantSpoken("TV repair, problem no picture, service address Test Road, PIN 825101. Should I book this repair?");
      speech(consent, text, "ambiguous-" + i);
      assert.equal((await tools.submit_repair.execute({})).status, "awaiting_confirmation");
    }
    consent.assistantSpoken("TV repair, problem no picture, service address Test Road, PIN 825101. Should I book this repair?");
    speech(consent, answer, "accepted");
    assert.deepEqual(await tools.submit_repair.execute({}), { status: "booked", reference: "booking", whatsappQueued: true });
    assert.equal(count, 1);
  }
});

test("order accepts fresh affirmative speech across supported languages and rejects corrections", () => {
  for (const answer of ["Yes, place it.", "Haan, order kar dijiye.", "जी हाँ।", "ठीक है, ऑर्डर कर दीजिए।",
    "जी बिल्कुल, मेरा ऑर्डर प्लेस करें जल्दी।", "जी बिल्कुल मेरे अडर पलेस करे जल्दी", "Ji bilkul, mera order place karein jaldi."]) {
    const consent = createConfirmation();
    speech(consent, answer, "early");
    consent.arm("order");
    assert.equal(consent.get("order"), null);
    for (const [index, correction] of ["Yes, but change the quantity", "Hmm", "हाँ लेकिन पता गलत है",
      "जी बिल्कुल नहीं।", "जी बिल्कुल, मेरा ऑर्डर प्लेस करें लेकिन पता बदलना है।", "Ji bilkul, mera order place mat karein."].entries()) {
      consent.assistantSpoken("Order total 525 rupees, delivery address Test Road, PIN 825101. Should I place this order?");
      speech(consent, correction, `correction-${index}`);
      assert.equal(consent.get("order"), null);
    }
    consent.assistantSpoken("Order total 525 rupees, delivery address Test Road, PIN 825101. Should I place this order?");
    speech(consent, answer, "confirmation");
    assert.equal(consent.get("order").kind, "order");
  }
});

test("online checkout stays unconfirmed, passes the exact draft to the shared Razorpay flow, and isolates callers", async () => {
  const updates = [];
  let sends = 0;
  const services = {
    Call: { exists: async () => true },
    getConversation: async (_account, verifiedPhone) => ({ _id: verifiedPhone }),
    previewCheckout: async ({ conversation, patch }) => {
      assert.equal(patch.items[0].quantity, 2);
      assert.equal(patch.customer.phone, conversation.customerWaId.slice(2));
      conversation.checkout = { token: conversation.voiceCallId };
      return { text: "2 TV cables, delivery charge and total", buttons: [{ payload: `checkout:online:${conversation.voiceCallId}` }] };
    },
    handleCheckoutButton: async ({ conversation, buttonReplyId }) => {
      assert.equal(buttonReplyId, `checkout:online:${conversation.voiceCallId}`);
      assert.equal(conversation.voiceMessaging, true);
      updates.push(conversation.customerWaId);
      conversation.checkout.orderId = "PEABCD234567";
      return { paymentRequestOrderId: "PEABCD234567" };
    },
    sendPaymentRequest: async ({ orderId }) => {
      assert.equal(orderId, "PEABCD234567");
      sends++;
      if (sends === 1) throw new Error("provider timeout");
      return { sent: true };
    },
  };
  const first = createConfirmation();
  const adapter = createGeminiConfirmation(first);
  const second = createConfirmation();
  const caller = (consent, phone, id) => createVoiceTools({ call: { _id: id, phone }, account: { _id: "shop" }, consent, services });
  const a = caller(first, from, "first");
  const b = caller(second, "918765432109", "second");
  const { phone: _phone, ...voiceCustomer } = orderDetails.customer;
  const review = { ...orderDetails, customer: voiceCustomer };
  await Promise.all([a.review_order.execute(review), b.review_order.execute(review)]);
  first.assistantSpoken("Order total 525 rupees, delivery address Test Road, PIN 825101. Should I place this order?");
  geminiSpeech(adapter, "Haan but change the delivery address");
  assert.equal((await a.submit_order.execute({})).status, "awaiting_confirmation");
  first.assistantSpoken("Order total 525 rupees, delivery address Test Road, PIN 825101. Should I place this order?");
  const beganAt = Date.now() + 1;
  const itemId = "consent";
  const transcript = "जी बिल्कुल, मेरा ऑर्डर प्लेस करें जल्दी।";
  adapter.onSpeechBoundary({ newState: "speaking", speechTimestamp: beganAt });
  adapter.onTranscript({ itemId, isFinal: false, transcript });
  adapter.onTranscript({ itemId, isFinal: true, transcript, turnStartedAt: beganAt + 1 });
  assert.equal((await b.submit_order.execute({})).status, "awaiting_confirmation");
  const pending = a.submit_order.execute({});
  await new Promise(setImmediate);
  assert.equal(updates.length, 0);
  adapter.onSpeechBoundary({ newState: "listening" });
  assert.deepEqual(await pending, { status: "awaiting_payment", reference: "PEABCD234567", whatsappAccepted: false });
  assert.equal((await a.submit_order.execute({})).whatsappAccepted, true);
  assert.deepEqual(updates, [from, from]);
});

test("voice recalls only the verified account's chat and hides codes and links", async (t) => {
  const Conversation = require("../models/WhatsAppConversation");
  const Message = require("../models/WhatsAppMessage");
  const account = { _id: "shop" };
  const fromOtherChat = "919876543219";
  let messageQueries = 0;
  t.mock.method(Conversation, "findOne", (filter) => {
    assert.equal(filter.account, account._id);
    assert.equal(filter.blockedAt, null);
    assert.deepEqual(filter.awaitingCustomerMessage, { $ne: true });
    const value = filter.customerWaId === from ? { _id: "chat-id", conversationMemory: {
      summary: "Customer asked about the lamp. OTP: 123456", importantFacts: ["Needs two lamps"],
    }, checkout: { token: "sensitive-token", customer: { name: "Aman", address: "Test Road", pincode: "834001" },
      items: [{ sourceType: "shop-product", sourceId: "66b000000000000000000001", quantity: 2 }] },
    repairDraft: { data: { repairType: "Fan", message: "Makes a buzzing sound", pincode: "834001" } } } : null;
    return { select() { return this; }, maxTimeMS() { return this; }, lean: async () => value };
  });
  t.mock.method(Message, "find", (filter) => {
    messageQueries += 1;
    assert.equal(filter.account, account._id);
    assert.equal(filter.customerWaId, from);
    assert.equal(filter.conversation, "chat-id");
    assert.ok(filter.type.$in.includes("audio"));
    return {
      select() { return this; }, sort() { return this; }, limit() { return this; }, maxTimeMS() { return this; },
      skip(count) { assert.equal(count, (messageQueries - 1) * 16); return this; },
      lean: async () => [
        { sender: "admin", text: "Check https://example.test/private-link" },
        { sender: "customer", text: "I need two lamps" },
      ],
    };
  });
  const makeTools = (phone) => createVoiceTools({ call: { _id: "voice", phone }, account, consent: createConfirmation() });
  assert.equal((await makeTools(null).recall_whatsapp_chat.execute({})).status, "verified_number_required");
  assert.equal((await makeTools(fromOtherChat).recall_whatsapp_chat.execute({})).status, "no_chat_history");
  const result = await makeTools(from).recall_whatsapp_chat.execute({});
  assert.equal(result.status, "found");
  assert.doesNotMatch(JSON.stringify(result), /123456|https:\/\/|sensitive-token/);
  assert.equal(result.chat.recentMessages[0].text, "I need two lamps");
  assert.equal(result.chat.recentMessages[1].speaker, "admin");
  assert.deepEqual(result.chat.importantFacts, ["Needs two lamps"]);
  assert.equal(result.chat.checkout.delivery.pincode, "834001");
  assert.equal(result.chat.checkout.items[0].quantity, 2);
  assert.equal(result.chat.repairDraft.repairType, "Fan");
  const older = await makeTools(from).recall_whatsapp_chat.execute({ page: 2 });
  assert.equal(older.chat.page, 2);
  assert.equal(older.chat.checkout, undefined);
});

test("Realtime uses provider interruption and noise reduction, ignores stale transcript IDs and closes on fatal errors", async () => {
  class Model {
    constructor(options) { this.options = options; }
    session() { return new EventEmitter(); }
  }
  const consent = createConfirmation();
  const model = createOpenAIRealtime({ realtime: { RealtimeModel: Model } }, { model: "gpt-realtime-2.1", voice: "marin" }, "test", consent);
  assert.equal(model.options.turnDetection.interrupt_response, true);
  assert.equal(model.options.turnDetection.type, "semantic_vad");
  assert.equal(model.options.inputAudioNoiseReduction.type, "near_field");
  const realtime = model.session();
  const emit = (type, item_id, transcript) => realtime.emit("openai_server_event_received", { type, item_id, transcript });
  consent.arm("order");
  consent.assistantSpoken("Order total 525 rupees, delivery address Test Road, PIN 825101. Should I place this order?");
  await new Promise((resolve) => setTimeout(resolve, 5));
  emit("input_audio_buffer.speech_started", "next");
  emit("conversation.item.input_audio_transcription.completed", "previous", "Confirm the order");
  assert.equal(consent.get("order"), null);
  emit("conversation.item.input_audio_transcription.completed", "next", "Confirm the order");
  assert.equal(consent.get("order").kind, "order");
  emit("input_audio_buffer.speech_started", "interruption");
  assert.equal(consent.get("order"), null);
  const session = new EventEmitter();
  const outcomes = [];
  const usage = createUsageTracker("openai");
  bindVoiceSession(session, async (...event) => outcomes.push(event), usage.record);
  session.emit("error", { error: { recoverable: true } });
  session.emit("metrics_collected", { metrics: { type: "realtime_model_metrics", inputTokenDetails: { audioTokens: 8 } } });
  assert.deepEqual(outcomes, []);
  assert.equal(usage.totals().inputAudio, 8);
  session.emit("error", { error: { recoverable: false } });
  session.emit("close", { reason: "error" });
  assert.deepEqual(outcomes, [["failed", "realtime_error"], ["failed", "realtime_closed"]]);
});

test("tool validation, failed execution, and missing caller identity fail without leaking input", async () => {
  const tools = createVoiceTools({ call: { _id: "scoped" }, consent: createConfirmation(), services: {
    searchPublicProducts: async () => { throw new Error("private caller data"); },
  } });
  assert.equal((await tools.search_products.execute({ query: "TV", unsupported: "secret" })).status, "invalid_details");
  const failed = await tools.search_products.execute({ query: "TV" });
  assert.equal(failed.status, "unavailable");
  assert.doesNotMatch(JSON.stringify(failed), /private caller data/);
  assert.equal((await tools.track_order.execute({ reference: "PEABCD234567" })).status, "verified_number_required");
});

test("a discarded draft or a call that has ended cannot submit a repair", async () => {
  const consent = createConfirmation();
  let created = 0;
  const tools = createVoiceTools({ call: { _id: "ended", phone: from }, consent, services: {
    Call: { exists: async () => false },
    createRepairBooking: async () => { created++; },
  } });
  await tools.review_repair.execute(repairDetails);
  consent.assistantSpoken("TV repair, problem no picture, service address Test Road, PIN 825101. Should I book this repair?");
  speech(consent, "Confirm the repair", "accepted");
  assert.equal((await tools.discard_review.execute({ kind: "repair" })).status, "draft_discarded");
  assert.equal((await tools.submit_repair.execute({})).status, "review_required");
  await tools.review_repair.execute(repairDetails);
  consent.assistantSpoken("TV repair, problem no picture, service address Test Road, PIN 825101. Should I book this repair?");
  speech(consent, "Confirm the repair", "ended-confirmation");
  assert.equal((await tools.submit_repair.execute({})).status, "unavailable");
  assert.equal(created, 0);
});

test("spoken confirmation must follow actual action-question playout, and rejection invalidates it", () => {
  const consent = createConfirmation();
  consent.arm("order");
  speech(consent, "Haan", "early");
  assert.equal(consent.get("order"), null);
  consent.assistantSpoken("Your order details: should I check order status?");
  speech(consent, "Haan", "unrelated-question");
  assert.equal(consent.get("order"), null);
  consent.assistantSpoken("Should I place this order?", { interrupted: true });
  speech(consent, "Haan", "interrupted");
  assert.equal(consent.get("order"), null);
  consent.assistantSpoken("Order total 525 rupees, delivery address Test Road, PIN 825101. Should I place this order?");
  speech(consent, "Nahi abhi mat karo", "declined");
  speech(consent, "Haan", "later-other-topic");
  assert.equal(consent.get("order"), null);
  consent.assistantSpoken("Kya main yeh order place kar doon?");
  speech(consent, "Haan", "fresh-approval");
  assert.equal(consent.get("order").kind, "order");
});
test("Gemini final-only transcript can confirm when bound to the current completed spoken question", () => {
  const consent = createConfirmation();
  const adapter = createGeminiConfirmation(consent);
  consent.arm("order");
  consent.assistantSpoken("Order total 525 rupees, delivery address Test Road, PIN 825101. Should I place this order?");
  const began = Date.now() + 10;
  adapter.onSpeechBoundary({ newState: "speaking", speechTimestamp: began });
  adapter.onSpeechBoundary({ newState: "listening", speechTimestamp: began + 10 });
  adapter.onTranscript({ itemId: "final-only", isFinal: true, transcript: "Haan", turnStartedAt: began + 1 });
  assert.equal(consent.get("order").kind, "order");
});
test("a second repair request does not accidentally return the first booking as a new success", async () => {
  const consent = createConfirmation();
  let count = 0;
  const tools = createVoiceTools({ call: { _id: "second-repair", phone: from }, consent, services: {
    Call: { exists: async () => true }, createRepairBooking: async () => ({ _id: "booking-" + ++count }),
  } });
  await tools.review_repair.execute(repairDetails);
  consent.assistantSpoken("Should I book this repair?");
  speech(consent, "Yes", "missing-review");
  assert.equal((await tools.submit_repair.execute({})).status, "awaiting_confirmation");
  consent.assistantSpoken("TV repair, problem no picture, service address Test Road, PIN 825101. Should I book this repair?");
  speech(consent, "Yes", "first-booking");
  assert.equal((await tools.submit_repair.execute({})).reference, "booking-1");
  assert.equal((await tools.review_repair.execute({ ...repairDetails, device: "Mixer" })).status, "already_booked");
  assert.equal((await tools.review_repair.execute({ ...repairDetails, device: "Mixer", newRequest: true })).status, "awaiting_confirmation");
  assert.equal((await tools.submit_repair.execute({})).status, "awaiting_confirmation");
  consent.assistantSpoken("TV repair, problem no picture, service address Test Road, PIN 825101. Should I book this repair?");
  speech(consent, "Yes", "second-booking");
  assert.equal((await tools.submit_repair.execute({})).reference, "booking-2");
  assert.equal(count, 2);
});

test("a voice review cannot silently duplicate a chat's persisted unpaid order", async () => {
  const consent = createConfirmation();
  let reviews = 0;
  const tools = createVoiceTools({ call: { _id: "cross-channel", phone: from }, account: { _id: "shop" }, consent, services: {
    getConversation: async () => ({ _id: "chat", pendingOrderId: "PEABCD234567" }),
    previewCheckout: async ({ conversation }) => {
      reviews++; conversation.checkout = { token: "new-review" };
      return { text: "New order review", buttons: [{ payload: "checkout:online:new-review" }] };
    },
  } });
  const existing = await tools.review_order.execute(orderDetails);
  assert.equal(existing.status, "existing_order");
  assert.equal(existing.reference, "PEABCD234567");
  assert.equal(reviews, 0);
  const fresh = await tools.review_order.execute({ ...orderDetails, newRequest: true });
  assert.equal(fresh.status, "awaiting_confirmation");
  assert.match(fresh.instruction, /separate NEW order/);
  assert.equal(reviews, 1);
});

test("voice replay requires the exact scoped message and spoken permission; paid card never creates a payment", async t => {
  const consent = createConfirmation();
  const reuse = require("../services/whatsappReplyReuseService");
  const account = { _id: "shop", phoneNumberId: "phone" };
  const card = { account: "shop", conversation: "chat", customerWaId: from, direction: "outbound", status: "read",
    waMessageId: "wamid.fan-payment", meta: { kind: "awaiting_payments", orderId: "PEABCD234567" } };
  t.mock.method(reuse, "resolveInboundQuote", async ({ replyToMessageId, conversation }) => {
    assert.equal(conversation.customerWaId, from);
    return { message: replyToMessageId === card.waMessageId ? card : null };
  });
  t.mock.method(reuse, "quotedPaymentReply", async () => ({ target: card, text: "Payment already complete. Do not pay again." }));
  const send = t.mock.method(reuse, "sendQuotedText", async ({ target, text }) => {
    assert.equal(target.waMessageId, card.waMessageId);
    assert.match(text, /Do not pay again/);
  });
  const tools = createVoiceTools({ call: { _id: "ref", phone: from }, account, consent, services: {
    Call: { exists: async () => true }, getConversation: async () => ({ _id: "chat" }), hasVoiceCustomerServiceWindow: async () => true,
  } });
  assert.equal((await tools.offer_previous_whatsapp_result.execute({ referenceId: "wamid.foreign" })).status, "reference_unavailable");
  assert.equal((await tools.offer_previous_whatsapp_result.execute({ referenceId: card.waMessageId })).status, "awaiting_confirmation");
  speech(consent, "Haan", "early-ref");
  assert.equal((await tools.send_previous_whatsapp_result.execute({})).status, "confirmation_required");
  consent.assistantSpoken("Should I send the selected result to your WhatsApp?");
  speech(consent, "Haan", "ref-approved");
  assert.equal((await tools.send_previous_whatsapp_result.execute({})).status, "sent");
  assert.equal(send.mock.callCount(), 1);
  assert.equal((await tools.send_previous_whatsapp_result.execute({})).status, "confirmation_required");
});
