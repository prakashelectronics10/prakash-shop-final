const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
const Order = require("../models/Order");
const ShopProduct = require("../models/ShopProduct");
const Coupon = require("../models/Coupon");
const AdditionalCharge = require("../models/AdditionalCharge");
const razorpay = require("../services/razorpayService");
const cloud = require("../services/whatsappCloudApiService");
const accounts = require("../services/whatsappAccountService");
const transactional = require("../services/whatsappTransactionalService");
const notifications = require("../services/orderNotificationService");
const env = require("../config/env");

const now = new Date();
const orderId = "PEABCD234567";
const linkId = "plink_testWebsite";
const paymentUrl = "https://rzp.io/rzp/shopCheckout";
const customer = { name: "Vivek Kumar", phone: "9000000001", whatsappNumber: "9000000002", address: "Chitarpur main road", pincode: "825101" };
const order = {
  _id: "66b000000000000000000004", source: "website", orderId, customer, paymentStatus: "pending",
  paymentMethod: "online", orderStatus: "awaiting_payment", razorpayPaymentLinkId: linkId, paymentLinkUrl: paymentUrl,
  paymentLinkExpiresAt: new Date(now.getTime() + 3600000), total: 849, subtotal: 849, whatsappOrderGreetingOptIn: true,
  items: [{ productName: "Bluetooth Speaker", retailerId: "SPK-01", productImageUrl: "/logo512.png", quantity: 1, unitPrice: 849 }],
};

function run(handler, request) {
  const response = { status() { return this; }, set() { return this; } };
  return new Promise((resolve, reject) => handler(request, { ...response, json: resolve }, reject));
}

test("website payment starts Standard Checkout and checks for abandonment only after expiry", async (t) => {
  const productId = "66b000000000000000000001";
  t.mock.method(ShopProduct, "findOne", () => ({ lean: async () => ({ _id: productId, name: "Speaker", quantity: 8, price: 849, sku: "SPK-01" }) }));
  t.mock.method(Coupon, "find", () => ({ sort: () => ({ lean: async () => [] }) }));
  t.mock.method(AdditionalCharge, "findOne", ({ slug }) => ({ slug, name: slug === "delivery-charge" ? "Delivery charge" : "Platform fee",
    isActive: true, isSystem: true, sortOrder: slug === "delivery-charge" ? -100 : -99 }));
  t.mock.method(AdditionalCharge, "find", () => ({ sort: () => ({ lean: async () => [] }) }));
  const providerOrderId = "order_testCheckout";
  const createOrder = t.mock.method(razorpay, "createRazorpayOrder", async (request) => {
    assert.equal(request.amount, 84900);
    assert.deepEqual(request.notes, { internalOrderId: request.receipt, channel: "website" });
    return { id: providerOrderId, receipt: request.receipt, amount: request.amount, currency: "INR", status: "created" };
  });
  const createLink = t.mock.method(razorpay, "createPaymentLink", async () => assert.fail("Standard Checkout must start without a link"));
  const insert = t.mock.method(Order, "create", async (values) => values);
  const { createPaymentOrder } = require("../controllers/orderController");
  const result = await run(createPaymentOrder, { body: { customer, items: [{ sourceId: productId, quantity: 1 }] } });
  assert.equal(result.data.paymentUrl, undefined);
  assert.equal(result.data.paymentLinkId, undefined);
  assert.equal(result.data.razorpayOrderId, providerOrderId);
  const saved = insert.mock.calls[0].arguments[0];
  assert.equal(saved.orderId, createOrder.mock.calls[0].arguments[0].receipt);
  assert.equal(saved.customer.whatsappNumber, customer.whatsappNumber);
  assert.equal(saved.websiteWhatsAppNextAttemptAt, saved.websiteCheckoutExpiresAt);
  assert.equal(result.data.checkoutExpiresAt, saved.websiteCheckoutExpiresAt);
  assert.ok(saved.websiteCheckoutExpiresAt > now);
  assert.equal(saved.websitePaymentRecoveryRequestedAt, undefined);
  assert.equal(saved.whatsappOrderGreetingOptIn, undefined);
  assert.equal(createLink.mock.callCount(), 0);
});

test("an unpaid dismissal or signed failure queues recovery once, while authorized payments wait", async (t) => {
  const providerOrderId = "order_testDirect";
  const direct = { ...order, razorpayOrderId: providerOrderId, razorpayPaymentLinkId: "", whatsappOrderGreetingOptIn: undefined };
  const attempt = { id: "pay_website", order_id: providerOrderId, status: "authorized", amount: 84900, currency: "INR" };
  let attempts = [attempt];
  t.mock.method(razorpay, "getRazorpayOrderPayments", async () => ({ items: attempts }));
  t.mock.method(Order, "findOne", async () => ({ ...direct }));
  let updates = 0;
  t.mock.method(Order, "findOneAndUpdate", async (filter, { $set, $min }) => {
    assert.equal(filter.websitePaymentRecoveryRequestedAt, null);
    assert.equal(filter.orderStatus, "awaiting_payment");
    Object.assign(direct, $set, $min);
    updates += 1;
    return { ...direct };
  });
  const secret = env.razorpay.webhookSecret;
  env.razorpay.webhookSecret = "webhook-standard-fixture";
  t.after(() => { env.razorpay.webhookSecret = secret; });
  const { getCheckoutPaymentStatus, markPaymentFailed, handleRazorpayWebhook } = require("../controllers/orderController");
  const body = { orderId, razorpayOrderId: providerOrderId, reportIncomplete: true };
  assert.equal((await run(getCheckoutPaymentStatus, { body })).data.processing, true);
  assert.equal(updates, 0);
  attempt.status = "failed";
  assert.equal((await run(getCheckoutPaymentStatus, { body: { ...body, reportIncomplete: false } })).data.recoveryPending, undefined);
  assert.equal(updates, 0);
  const payload = Buffer.from(JSON.stringify({ event: "payment.failed", payload: { payment: { entity: attempt } } }));
  const signature = crypto.createHmac("sha256", env.razorpay.webhookSecret).update(payload).digest("hex");
  assert.equal((await run(handleRazorpayWebhook, { body: payload, get: () => signature })).success, true);
  assert.equal((await run(markPaymentFailed, { body })).data.recoveryPending, true);
  assert.equal((await run(getCheckoutPaymentStatus, { body })).data.recoveryPending, true);
  assert.equal(direct.orderStatus, "awaiting_payment");
  assert.equal(direct.paymentStatus, "failed");
  assert.ok(direct.websiteWhatsAppNextAttemptAt > direct.websitePaymentRecoveryRequestedAt);
  assert.equal(updates, 1);

  delete direct.websitePaymentRecoveryRequestedAt;
  attempts = [];
  direct.paymentStatus = "pending";
  assert.equal((await run(getCheckoutPaymentStatus, { body })).data.recoveryPending, true);
  assert.equal(direct.paymentStatus, "pending");
  assert.equal(updates, 2);
});

test("a late Standard Checkout capture confirms the order and closes an existing recovery link", async (t) => {
  const direct = { ...order, websitePaymentRecoveryRequestedAt: now, razorpayOrderId: "order_lateCapture" };
  const captured = { id: "pay_lateCapture", order_id: direct.razorpayOrderId, status: "captured", amount: 84900, currency: "INR" };
  t.mock.method(razorpay, "getRazorpayOrderPayments", async () => ({ items: [captured] }));
  t.mock.method(Order, "findOneAndUpdate", async (filter, update) => {
    assert.equal(filter.razorpayOrderId, direct.razorpayOrderId);
    return { ...direct, ...update.$set };
  });
  t.mock.method(notifications, "enqueueOrderPaidNotification", () => {});
  t.mock.method(require("../services/orderInvoiceService"), "createOrderInvoice", async () => {});
  const cancel = t.mock.method(razorpay, "cancelPaymentLink", async () => {});
  const { reconcileOrderPayment } = require("../services/orderGatewayPaymentService");
  const result = await reconcileOrderPayment(direct);
  assert.equal(result.order.orderStatus, "confirmed");
  assert.equal(result.order.razorpayPaymentId, captured.id);
  assert.deepEqual(cancel.mock.calls[0].arguments, [linkId]);
});

test("signed hosted capture queues confirmation once, and rejects a different amount", async (t) => {
  const originalRazorpayOrderId = "order_original";
  const recovered = { ...order, razorpayOrderId: originalRazorpayOrderId, websitePaymentRecoveryRequestedAt: now };
  t.mock.method(Order, "findOne", async (filter) => {
    assert.equal(filter.orderId, orderId);
    assert.ok(filter.source.$in.includes("website"));
    return recovered;
  });
  let confirmed;
  const updates = t.mock.method(Order, "findOneAndUpdate", async (filter, update) => {
    assert.equal(filter.razorpayPaymentLinkId, linkId);
    assert.deepEqual(filter.paymentStatus.$in, ["pending", "failed"]);
    if (confirmed) return null;
    confirmed = { ...recovered, ...update.$set };
    return confirmed;
  });
  const enqueue = t.mock.method(notifications, "enqueueOrderPaidNotification", () => {});
  const originalSecret = env.razorpay.webhookSecret;
  env.razorpay.webhookSecret = "webhook-fixture";
  t.after(() => { env.razorpay.webhookSecret = originalSecret; });
  const modulePath = require.resolve("../services/whatsappCheckoutService");
  delete require.cache[modulePath];
  const { handleRazorpayWebhook } = require("../controllers/orderController");
  const link = { id: linkId, reference_id: orderId, status: "paid", currency: "INR", amount: 84900, amount_paid: 84900, order_id: "order_testWebsite" };
  for (const amount of [84800, 84900, 84900]) {
    const payment = { id: "pay_testWebsite", order_id: link.order_id, status: "captured", currency: "INR", amount };
    const body = Buffer.from(JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: link }, payment: { entity: payment } } }));
    const signature = crypto.createHmac("sha256", env.razorpay.webhookSecret).update(body).digest("hex");
    assert.equal((await run(handleRazorpayWebhook, { body, get: () => signature })).success, true);
  }
  assert.equal(updates.mock.callCount(), 2);
  assert.equal(enqueue.mock.callCount(), 1);
  assert.equal(confirmed.paymentStatus, "paid");
  assert.equal(confirmed.razorpayOrderId, originalRazorpayOrderId);
  assert.ok(confirmed.websiteWhatsAppNextAttemptAt instanceof Date);
});

test("the recovery worker checks an expired checkout and sends one link to the saved WhatsApp number once payment is no longer processing", async (t) => {
  const { deliverNextWebsiteCheckoutMessage } = require("../services/websiteCheckoutWhatsAppService");
  const catalogId = env.metaCatalog.catalogId;
  env.metaCatalog.catalogId = "catalog-test";
  t.after(() => { env.metaCatalog.catalogId = catalogId; });
  let current = { ...order, razorpayOrderId: "order_testDirect", razorpayPaymentLinkId: "", paymentLinkUrl: "",
    paymentLinkExpiresAt: undefined, whatsappOrderGreetingOptIn: undefined, websiteCheckoutExpiresAt: now };
  let active = false;
  t.mock.method(Order, "findOneAndUpdate", async (filter, update) => {
    if (update.$set.razorpayPaymentLinkId) return Object.assign(current, update.$set);
    if (active) return null;
    assert.ok(filter.$and[1].$or.some((state) => state.$or?.some((trigger) => trigger.websiteCheckoutExpiresAt?.$lte === now)));
    active = true;
    return current;
  });
  t.mock.method(Order, "exists", async () => true);
  const writes = t.mock.method(Order, "updateOne", async (_filter, update) => Object.assign(current, update.$set));
  const checkout = require("../services/whatsappCheckoutService");
  let attempts = [{ id: "pay_wait", order_id: current.razorpayOrderId, status: "authorized", amount: 84900, currency: "INR" }];
  t.mock.method(razorpay, "getRazorpayOrderPayments", async () => ({ items: attempts }));
  const createLink = t.mock.method(checkout, "findOrCreateOrderPaymentLink", async (saved, options) => {
    assert.equal(saved.orderId, orderId);
    assert.equal(options.channel, "website");
    assert.ok(options.callbackUrl.endsWith("/checkout?payment=resume"));
    return { id: linkId, short_url: paymentUrl, reference_id: orderId };
  });
  const provider = t.mock.method(checkout, "resumeHostedPayment", async () => ({ order: current, paymentUrl }));
  t.mock.method(accounts, "getActiveWhatsAppAccount", async () => ({ _id: "account", phoneNumberId: "phone-test", accessToken: "token" }));
  t.mock.method(transactional, "prepareConversation", async (_account, number) => ({ conversation: { _id: "conversation" }, customerWaId: `91${number}` }));
  t.mock.method(transactional, "greetBeforeOrderUpdate", async () => {});
  const record = t.mock.method(transactional, "recordOutbound", async () => {});
  t.mock.method(cloud, "graphRequest", async ({ businessAccountId }) => {
    if (businessAccountId === "1194916849722522") return { name: "awaiting_payments", status: "APPROVED", language: "en", components: [
      { type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Hello {{1}}, please review and pay." },
      { type: "BUTTONS", buttons: [{ type: "ORDER_DETAILS" }] },
    ] };
    assert.equal(businessAccountId, "1164060856171166");
    return { name: "order_confirmed_with_details", status: "APPROVED", language: "en", components: [
      { type: "HEADER", format: "TEXT" }, { type: "BODY", text: "Hello {{1}}, order {{2}} includes {{3}}. Paid {{4}}." },
      { type: "BUTTONS", buttons: [{ type: "URL", text: "Visit website", url: "https://prakashelectronics.in/orders?id={{1}}" }] },
    ] };
  });
  const send = t.mock.method(cloud, "sendTemplateMessage", async () => ({ messages: [{ id: "wamid.test" }] }));
  assert.equal(await deliverNextWebsiteCheckoutMessage(now), true);
  assert.equal(createLink.mock.callCount(), 0);
  assert.equal(send.mock.callCount(), 0);
  attempts = [];
  active = false;
  assert.equal(await deliverNextWebsiteCheckoutMessage(now), true);
  assert.equal(createLink.mock.callCount(), 1);
  assert.equal(current.websitePaymentRecoveryRequestedAt, now);
  const [reminder] = send.mock.calls[0].arguments;
  assert.equal(reminder.to, "919000000002");
  assert.equal(reminder.templateName, "awaiting_payments");
  const card = reminder.components.find((part) => part.sub_type === "order_details").parameters[0].action.order_details;
  assert.equal(card.reference_id, orderId);
  assert.equal(card.order.items[0].retailer_id, "SPK-01");
  assert.equal(card.payment_settings[0].payment_link.uri, paymentUrl);
  assert.ok(writes.mock.calls.some(({ arguments: [, update] }) => update.$set?.whatsappPaymentFailedNotifiedAt instanceof Date));

  current = { ...order, paymentStatus: "paid", orderStatus: "confirmed" };
  active = false;
  assert.equal(await deliverNextWebsiteCheckoutMessage(now), true);
  const [confirmation] = send.mock.calls[1].arguments;
  assert.equal(confirmation.templateName, "order_confirmed_with_details");
  assert.deepEqual(confirmation.components[0].parameters.map(({ text }) => text), ["Vivek Kumar", orderId, "Bluetooth Speaker × 1", "₹849.00"]);
  assert.equal(confirmation.components[1].parameters[0].text, orderId);
  assert.equal(record.mock.calls[1].arguments[0].buttons[0].url, `https://prakashelectronics.in/orders?id=${orderId}`);
  assert.equal(provider.mock.callCount(), 1);
  assert.equal(createLink.mock.callCount(), 1);
  assert.equal(await deliverNextWebsiteCheckoutMessage(now), false);
});

test("a pending Meta confirmation template remains queued and sends no substitute message", async (t) => {
  const { deliverNextWebsiteCheckoutMessage } = require("../services/websiteCheckoutWhatsAppService");
  t.mock.method(Order, "findOneAndUpdate", async () => ({ ...order, paymentStatus: "paid", orderStatus: "confirmed" }));
  const update = t.mock.method(Order, "updateOne", async () => {});
  t.mock.method(accounts, "getActiveWhatsAppAccount", async () => ({ phoneNumberId: "phone-pending", accessToken: "token" }));
  t.mock.method(cloud, "graphRequest", async () => ({ name: "order_confirmed_with_details", status: "PENDING" }));
  const send = t.mock.method(cloud, "sendTemplateMessage", async () => { throw new Error("Unexpected outbound request"); });
  assert.equal(await deliverNextWebsiteCheckoutMessage(now), true);
  assert.equal(send.mock.callCount(), 0);
  assert.ok(update.mock.calls[0].arguments[1].$set.websiteWhatsAppNextAttemptAt > now);
});

test("a voice checkout sends the approved awaiting_payments template to the verified caller and retries against the same link", async (t) => {
  const WhatsAppAccount = require("../models/WhatsAppAccount");
  const { deliverNextWebsiteCheckoutMessage } = require("../services/websiteCheckoutWhatsAppService");
  const current = { ...order, source: "whatsapp", whatsappAccount: "voice-account", whatsappVoiceCall: "voice-session",
    whatsappVoiceMessaging: true, paymentRequestFormat: "order_details", paymentRequestMessageId: "",
    razorpayPaymentLinkId: "", paymentLinkUrl: "", paymentLinkExpiresAt: undefined,
    whatsappOrderGreetingOptIn: false, websiteWhatsAppNextAttemptAt: now, async save() {} };
  const business = { _id: current.whatsappAccount, phoneNumberId: "phone-voice-order", accessToken: "voice-sender-token" };
  const catalogId = env.metaCatalog.catalogId;
  const keys = { ...env.razorpay };
  env.metaCatalog.catalogId = "voice-catalog";
  Object.assign(env.razorpay, { keyId: "rzp_live_voice_fixture", keySecret: "fixture", webhookSecret: "fixture" });
  t.after(() => { env.metaCatalog.catalogId = catalogId; Object.assign(env.razorpay, keys); });
  t.mock.method(Order, "findOneAndUpdate", async (filter, update) => {
    assert.ok(filter.$and[1].$or.some((state) => state.source === current.source
      && state.whatsappVoiceMessaging && state.paymentRequestFormat === "order_details"
      && state.paymentRequestMessageId === "" && !state.razorpayPaymentLinkId));
    if (!current.websiteWhatsAppNextAttemptAt || current.websiteWhatsAppNextAttemptAt > filter.websiteWhatsAppNextAttemptAt.$lte
      || current.websiteWhatsAppClaimUntil || current.paymentRequestMessageId) return null;
    return Object.assign(current, update.$set);
  });
  t.mock.method(Order, "exists", async (filter) => filter.paymentRequestMessageId === current.paymentRequestMessageId);
  t.mock.method(Order, "updateOne", async (filter, update) => {
    assert.equal(filter.websiteWhatsAppClaimUntil, current.websiteWhatsAppClaimUntil);
    Object.assign(current, update.$set);
    for (const field of Object.keys(update.$unset || {})) delete current[field];
  });
  t.mock.method(WhatsAppAccount, "findOne", async (filter) => {
    assert.deepEqual(filter, { _id: current.whatsappAccount, isActive: true });
    return business;
  });
  const defaultAccount = t.mock.method(accounts, "getActiveWhatsAppAccount", async () => assert.fail("Use the original sender"));
  t.mock.method(transactional, "prepareConversation", async (account, number) => {
    assert.equal(account, business);
    assert.equal(number, customer.whatsappNumber);
    return { conversation: { _id: "voice-chat" }, customerWaId: "919000000002" };
  });
  const record = t.mock.method(transactional, "recordOutbound", async () => {});
  t.mock.method(cloud, "graphRequest", async ({ businessAccountId, accessToken }) => {
    assert.equal(businessAccountId, "1194916849722522");
    assert.equal(accessToken, business.accessToken);
    return { name: "awaiting_payments", status: "APPROVED", language: "en", components: [
      { type: "BODY", text: "Hello {{1}}, please review and pay." }, { type: "BUTTONS", buttons: [{ type: "ORDER_DETAILS" }] },
    ] };
  });
  let created = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const link = { id: linkId, reference_id: orderId, currency: "INR", amount: 84900,
      amount_paid: 0, status: "created", short_url: paymentUrl };
    if (String(url).endsWith(`?reference_id=${orderId}`)) return Response.json({ payment_links: [] });
    if (options.method === "POST") {
      const body = JSON.parse(options.body);
      assert.equal(body.reference_id, orderId);
      assert.equal(body.amount, 84900);
      assert.equal(body.accept_partial, false);
      created++;
    } else {
      assert.ok(String(url).endsWith(`/payment_links/${linkId}`));
    }
    return Response.json(link);
  });
  let attempts = 0;
  const send = t.mock.method(cloud, "sendTemplateMessage", async () => {
    if (++attempts === 1) throw new Error("temporary WhatsApp failure");
    return { messages: [{ id: "wamid.voice" }] };
  });

  assert.equal(await deliverNextWebsiteCheckoutMessage(now), true);
  assert.equal(current.razorpayPaymentLinkId, linkId);
  assert.equal(current.paymentRequestMessageId, "");
  assert.equal(current.websiteWhatsAppClaimUntil, undefined);
  assert.ok(current.websiteWhatsAppNextAttemptAt > now);
  assert.equal(await deliverNextWebsiteCheckoutMessage(current.websiteWhatsAppNextAttemptAt), true);
  const [message] = send.mock.calls.at(-1).arguments;
  assert.equal(message.phoneNumberId, business.phoneNumberId);
  assert.equal(message.to, "919000000002");
  assert.equal(message.templateName, "awaiting_payments");
  assert.equal(message.components[0].parameters[0].text, customer.name);
  const details = message.components[1].parameters[0].action.order_details;
  assert.equal(details.reference_id, orderId);
  assert.equal(details.order.catalog_id, "voice-catalog");
  assert.equal(details.order.items[0].retailer_id, "SPK-01");
  assert.equal(details.payment_settings[0].payment_link.uri, paymentUrl);
  assert.equal(current.paymentRequestMessageId, "wamid.voice");
  assert.equal(current.paymentStatus, "pending");
  assert.equal(current.websiteWhatsAppNextAttemptAt, undefined);
  assert.equal(defaultAccount.mock.callCount(), 0);
  assert.equal(record.mock.calls[0].arguments[0].meta.orderId, orderId);
  assert.equal(await deliverNextWebsiteCheckoutMessage(now), false);
  assert.equal(created, 1);
});
