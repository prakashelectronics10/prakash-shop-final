const test = require("node:test");
const assert = require("node:assert/strict");
const Messages = require("../models/WhatsAppMessage");
const Order = require("../models/Order");
const razorpay = require("../services/razorpayService");
const customerService = require("../services/whatsappCustomerService");

const account = { _id: "account-a", phoneNumberId: "phone", accessToken: "test-token" };
const conversation = { _id: "chat-a", customerWaId: "919876543210" };
const record = (props = {}) => ({
  account: account._id, conversation: conversation._id, customerWaId: conversation.customerWaId,
  direction: "outbound", sender: "ai", type: "text", status: "read", waMessageId: "wamid.previous", ...props,
});
const query = (rows) => ({ sort() { return this; }, limit() { return this; }, lean: async () => rows });

test("native Cloud API uses context.message_id for a quoted reply, without modifying ordinary text messages", async (t) => {
  t.mock.method(customerService, "getCustomerState", async () => null);
  const cloud = require("../services/whatsappCloudApiService");
  const payloads = [];
  t.mock.method(global, "fetch", async (_url, opts) => {
    payloads.push(JSON.parse(opts.body));
    return Response.json({ messages: [{ id: "wamid.new" }] });
  });
  const creds = { phoneNumberId: account.phoneNumberId, accessToken: account.accessToken, to: conversation.customerWaId };
  await cloud.sendTextMessage({ ...creds, text: "Yeh pehle bheja tha.", replyToMessageId: "wamid.previous" });
  await cloud.sendTextMessage({ ...creds, text: "Regular reply" });
  assert.deepEqual(payloads[0].context, { message_id: "wamid.previous" });
  assert.equal(payloads[0].text.body, "Yeh pehle bheja tha.");
  assert.equal(payloads[0].to, conversation.customerWaId);
  assert.equal(payloads[1].context, undefined);
});

test("history scope, live product/price checks, and model-reference selection", async (t) => {
  const reuse = require("../services/whatsappReplyReuseService");
  const { formatINR } = require("../utils/productPricing");
  const origin = "https://prakashelectronics.in";
  const products = [1, 2, 3].map((n) => ({ id: String(n), name: "Speaker " + n, price: 1000 + n,
    productUrl: origin + "/product/speaker-" + n, imageUrl: origin + "/seed-assets/speaker.png", available: true }));
  const live = new Map(products.map((p) => [p.id, p]));
  const card = record({ waMessageId: "wamid.carousel", type: "interactive", meta: { kind: "product_carousel", productIds: ["1", "2"] },
    text: products.slice(0, 2).map((p) => p.name + " · " + formatINR(p.price)).join("\n"),
    buttons: products.slice(0, 2).map((p) => ({ type: "url", url: p.productUrl })) });
  const info = record({ waMessageId: "wamid.info", text: "Prakash Electronics is located in Chitarpur, Jharkhand." });
  const quote = record({ waMessageId: "wamid.quote", text: "Here is the message", meta: { kind: "quoted_reply" } });
  const expiredPayment = record({ waMessageId: "wamid.pay", text: "Payment link https://rzp.io/i/example", meta: { kind: "payment_request", orderId: "PE1234567890" } });
  t.mock.method(Messages, "find", (filter) => {
    assert.equal(filter.account, account._id);
    assert.equal(filter.conversation, conversation._id);
    assert.equal(filter.customerWaId, conversation.customerWaId);
    assert.equal(filter.direction, "outbound");
    return query([card, info, quote, expiredPayment, { ...card, account: "account-b" },
      { ...card, conversation: "chat-b" }, { ...card, status: "failed" }]);
  });
  const prior = await reuse.priorMessages(account, conversation);
  assert.deepEqual(prior.map((m) => m.waMessageId), ["wamid.carousel", "wamid.info", "wamid.pay"]);
  let candidates = reuse.reusableCandidates(prior, live);
  assert.deepEqual(candidates.map((c) => c.message.waMessageId), ["wamid.carousel", "wamid.info"]);
  const plan = (selectedProducts, refs = [], customerMessage = "Bluetooth speakers again") => reuse.planQuotes({
    selectedProducts, selectedOffers: [], candidates, requestedRefs: refs, customerMessage, replyText: "Here are the results",
  });
  assert.deepEqual(plan(products).map((c) => c.productIds), [["1", "2"]]);
  assert.equal(plan([], [candidates[1]], "Address again")[0].message.waMessageId, "wamid.info");
  assert.equal(plan(products, [], "more speakers").length, 0);
  live.get("2").available = false;
  candidates = reuse.reusableCandidates(prior, live);
  assert.equal(plan(products).length, 0);
  live.get("2").available = true;
  live.get("2").price = 2000;
  candidates = reuse.reusableCandidates(prior, live);
  assert.equal(plan(products).length, 0);
});

test("only a verified existing unpaid payment message in this chat can be quoted", async (t) => {
  const { previousPaymentReply, paymentLinkRequested } = require("../services/whatsappReplyReuseService");
  const orderId = "PEABCDEFGHJK";
  const previous = record({ waMessageId: "wamid.payment", sender: "system", type: "interactive",
    text: "Payment request", meta: { kind: "payment_request", orderId } });
  const order = { _id: "order-a", orderId, source: "whatsapp", whatsappAccount: account._id, whatsappConversation: conversation._id,
    paymentMethod: "online", paymentStatus: "pending", orderStatus: "awaiting_payment", total: 500,
    items: [{ productName: "Bluetooth Speaker", variantSummary: "Black" }],
    razorpayPaymentLinkId: "plink_A", paymentLinkUrl: "https://rzp.io/i/test-link", paymentRequestMessageId: previous.waMessageId,
    paymentLinkExpiresAt: new Date(Date.now() + 3600000) };
  let orders = [order];
  let history = [previous];
  let providerLink = { id: order.razorpayPaymentLinkId, reference_id: orderId, short_url: order.paymentLinkUrl, currency: "INR",
    amount: 50000, amount_paid: 0, status: "created", expire_by: Math.floor(Date.now() / 1000) + 3600 };
  t.mock.method(Messages, "find", () => query(history));
  t.mock.method(Order, "find", () => query(orders));
  t.mock.method(Order, "exists", async () => true);
  const fetchLink = t.mock.method(razorpay, "getPaymentLink", async (id) => {
    assert.equal(id, order.razorpayPaymentLinkId);
    return providerLink;
  });
  const create = t.mock.method(razorpay, "createPaymentLink", async () => { throw new Error("Never create a duplicate"); });
  const check = (customerMessage = "Payment link do") => previousPaymentReply({ account, conversation, customerMessage });
  assert.equal(paymentLinkRequested("मुझे पेमेंट लिंक दो"), true);
  assert.equal(paymentLinkRequested("I want to buy this speaker, payment link do"), false);
  assert.equal(paymentLinkRequested("check payment status"), false);
  assert.equal((await check()).target.waMessageId, previous.waMessageId);
  assert.equal(fetchLink.mock.callCount(), 1);
  assert.equal(create.mock.callCount(), 0);
  assert.equal((await check("payment link chahiye")).target.waMessageId, previous.waMessageId);
  assert.equal((await check("payment link for Bluetooth speaker")).target.waMessageId, previous.waMessageId);
  assert.match((await check("payment link for fan")).text, /match nahi hua/);

  providerLink = { ...providerLink, status: "expired" };
  assert.equal((await check()).target, undefined);
  providerLink = { ...providerLink, status: "created", short_url: "https://rzp.io/i/different" };
  assert.equal((await check()).target, undefined);
  providerLink = { ...providerLink, short_url: order.paymentLinkUrl, status: "paid", amount_paid: 50000 };
  assert.equal((await check()).target, undefined);
  orders = [{ ...order, paymentStatus: "paid", orderStatus: "confirmed" }];
  assert.match((await check()).text, /dobara payment na karein/);
  orders = [{ ...order, whatsappConversation: "another-chat" }];
  assert.equal(await check(), null);
  orders = [order];
  history = [{ ...previous, status: "failed" }];
  assert.equal(await check(), null);
  assert.equal(create.mock.callCount(), 0);
});
