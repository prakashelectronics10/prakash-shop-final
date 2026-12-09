const test = require("node:test");
const assert = require("node:assert/strict");
const { handlePaymentIssueFlow, resolveCopyCodeFromConversation } = require("../services/whatsappTransactionalService");
const { previewCheckout } = require("../services/whatsappCheckoutService");
const Order = require("../models/Order");

test("payment failure draft never absorbs a new product, other flow or stale order button", async () => {
  const conversation = { _id: "chat", customerWaId: "919999999999", flowState: {
    type: "payment_issue", step: "awaiting_issue_details", orderId: "PENEWORDER1", startedAt: new Date(),
  }, save: async () => { throw new Error("Must not mutate unrelated flow"); } };
  const args = { account: {}, conversation };
  assert.deepEqual(await handlePaymentIssueFlow({ ...args, customerMessage: "Bluetooth speakers dikhao" }), { handled: false });
  assert.deepEqual(await handlePaymentIssueFlow({ ...args, customerMessage: "Yes" }), { handled: false });
  assert.deepEqual(await handlePaymentIssueFlow({ ...args, isFlowReply: true, flowReplyResponseJson: JSON.stringify({ flow_token: "customer_review_other", feedback: "Nice" }) }), { handled: false });
  assert.deepEqual(await handlePaymentIssueFlow({ ...args, buttonReplyId: "payment_issue_yes", replyToMessageId: "wamid.old",
    selectedMessage: { meta: { kind: "payment_unsuccessful", orderId: "PEOLDORDER1" } } }), { handled: false });
});
test("copy action uses exact selected prior message, not latest stored order", async () => {
  const conversation = { lastCopyCodes: { orderId: "PENEWORDER1" } };
  assert.equal(await resolveCopyCodeFromConversation(conversation, "copy_order", "Copy Order ID", { meta: { orderId: "PEOLDORDER1" } }, true), "PEOLDORDER1");
  assert.equal(await resolveCopyCodeFromConversation(conversation, "copy_order", "Copy Order ID", null, true), "");
});
test("new item selection does not resend the old unpaid order payment card", async t => {
  const previous = { sourceType: "shop-product", sourceId: "1234567890abcdef12345678", quantity: 1 };
  const conversation = { _id: "chat", checkout: { orderId: "PEOLDORDER1", token: "old", items: [previous] } };
  t.mock.method(Order, "findOne", async () => ({ orderId: "PEOLDORDER1", paymentStatus: "pending", orderStatus: "awaiting_payment", total: 1543.97, paymentLinkUrl: "https://rzp.io/i/mock" }));
  const result = await previewCheckout({ account: {}, conversation, patch: { items: [{ ...previous, sourceId: "1234567890abcdef12345679" }] } });
  assert.equal(result.paymentRequestOrderId, undefined);
  assert.match(result.text, /alag naya order/i);
  assert.ok(result.buttons.some(button => button.payload === "checkout:new:old"));
  assert.equal(conversation.checkout.orderId, "PEOLDORDER1");
});
