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

test("website payment creates one hosted link and a reminder only when opted in", async (t) => {
  const productId = "66b000000000000000000001";
  t.mock.method(ShopProduct, "findOne", () => ({ lean: async () => ({ _id: productId, name: "Speaker", quantity: 8, price: 849, sku: "SPK-01" }) }));
  t.mock.method(Coupon, "find", () => ({ sort: () => ({ lean: async () => [] }) }));
  t.mock.method(AdditionalCharge, "findOne", ({ slug }) => ({ slug, name: slug === "delivery-charge" ? "Delivery charge" : "Platform fee",
    isActive: true, isSystem: true, sortOrder: slug === "delivery-charge" ? -100 : -99 }));
  t.mock.method(AdditionalCharge, "find", () => ({ sort: () => ({ lean: async () => [] }) }));
  const createLink = t.mock.method(razorpay, "createPaymentLink", async (request) => {
    assert.equal(request.amount, 84900);
    assert.equal(request.channel, "website");
    assert.ok(request.callbackUrl.endsWith("/checkout?payment=resume"));
    return { id: linkId, short_url: paymentUrl, reference_id: request.referenceId, amount: request.amount, currency: "INR", status: "created" };
  });
  const insert = t.mock.method(Order, "create", async (values) => values);
  const { createPaymentOrder } = require("../controllers/orderController");
  for (const optIn of [true, false]) {
    const result = await run(createPaymentOrder, { body: { customer, items: [{ sourceId: productId, quantity: 1 }], whatsappOrderGreetingOptIn: optIn } });
    assert.equal(result.data.paymentUrl, paymentUrl);
    assert.equal(result.data.paymentLinkId, linkId);
    assert.equal(result.data.razorpayOrderId, undefined);
    const saved = insert.mock.calls.at(-1).arguments[0];
    assert.equal(saved.orderId, createLink.mock.calls.at(-1).arguments[0].referenceId);
    assert.equal(saved.paymentLinkUrl, paymentUrl);
    assert.equal(Boolean(saved.websiteWhatsAppNextAttemptAt), optIn);
  }
});

test("signed hosted capture queues confirmation once, and rejects a different amount", async (t) => {
  t.mock.method(Order, "findOne", async (filter) => {
    assert.equal(filter.orderId, orderId);
    assert.ok(filter.source.$in.includes("website"));
    return order;
  });
  let confirmed;
  const updates = t.mock.method(Order, "findOneAndUpdate", async (filter, update) => {
    assert.equal(filter.razorpayPaymentLinkId, linkId);
    assert.deepEqual(filter.paymentStatus.$in, ["pending", "failed"]);
    if (confirmed) return null;
    confirmed = { ...order, ...update.$set };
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
  assert.ok(confirmed.websiteWhatsAppNextAttemptAt instanceof Date);
});

test("reminder uses the Meta order card, and verified confirmation includes details and tracking", async (t) => {
  const { deliverNextWebsiteCheckoutMessage } = require("../services/websiteCheckoutWhatsAppService");
  const catalogId = env.metaCatalog.catalogId;
  env.metaCatalog.catalogId = "catalog-test";
  t.after(() => { env.metaCatalog.catalogId = catalogId; });
  let current = { ...order };
  let active = false;
  t.mock.method(Order, "findOneAndUpdate", async () => active ? null : (active = true, current));
  t.mock.method(Order, "exists", async () => true);
  const writes = t.mock.method(Order, "updateOne", async (_filter, update) => Object.assign(current, update.$set));
  const checkout = require("../services/whatsappCheckoutService");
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
