const assert = require("node:assert/strict");
const test = require("node:test");
const Campaign = require("../models/WhatsAppMarketingCampaign");
const Account = require("../models/WhatsAppAccount");
const Offer = require("../models/Offer");
const audience = require("../services/whatsappMarketingAudienceService");
const delivery = require("../services/whatsappMarketingDeliveryService");
const receipts = require("../services/whatsappMarketingReceiptService");
const conversation = require("../services/whatsappConversationService");

test("campaigns reject pending templates, queue checked numbers once, and recheck permission at delivery", async (t) => {
  const account = { _id: "test-account", phoneNumberId: "sender", businessAccountId: "waba" };
  const offer = { _id: "66b000000000000000000001", title: "Speaker offer", code: "AUDIO10", description: "Save today" };
  const checked = "919876543210";
  const skipped = "919876543211";
  const unchecked = "919876543212";
  let status = "PENDING";
  let stored;
  let claimed;
  let permission = true;
  const eligibleNumbers = new Set(["919876543210"]);
  let failure;
  let recent = [];
  let pendingReceipt;
  const query = (value) => ({ select() { return this; }, lean: async () => value });
  t.mock.method(Offer, "findOne", ({ _id }) => query(_id === offer._id ? offer : null));
  t.mock.method(Offer, "exists", async () => true);
  t.mock.method(Account, "findOne", () => query(account));
  t.mock.method(Campaign, "findById", () => query(stored));
  t.mock.method(Campaign, "find", (filter) => {
    assert.equal(filter.account, account._id);
    return query(structuredClone(recent));
  });
  t.mock.method(receipts, "refreshMarketingReceipts", async (campaigns, phoneNumberId) => {
    assert.equal(phoneNumberId, account.phoneNumberId);
    for (const campaign of campaigns) {
      for (const recipient of campaign.recipients) {
        if (recipient.waMessageId === pendingReceipt?.waMessageId && pendingReceipt) Object.assign(recipient, pendingReceipt);
      }
    }
    return campaigns;
  });
  const create = t.mock.method(Campaign, "create", async (value) => { stored = value; return stored; });
  t.mock.method(Campaign, "findOneAndUpdate", (filter, update) => {
    assert.equal(filter.recipients.$elemMatch.status, "queued");
    assert.equal(update.$set["recipients.$.status"], "sending");
    return query(claimed);
  });
  const update = t.mock.method(Campaign, "updateOne", async () => ({ modifiedCount: 1 }));
  const register = t.mock.method(audience, "registerMarketingContacts", async () => {});
  t.mock.method(audience, "getMarketingEligibility", async (_account, numbers) =>
    new Set(permission ? numbers.filter((number) => eligibleNumbers.has(number)) : []));
  t.mock.method(delivery, "loadMarketingTemplate", async () => ({ id: "template-id", copyCode: true, canSend: status === "APPROVED", status }));
  const preflight = t.mock.method(delivery, "buildMarketingComponents", () => []);
  const send = t.mock.method(delivery, "sendMarketingTemplate", async () => {
    if (failure) throw failure;
    return { messages: [{ id: "wamid.success" }] };
  });
  const record = t.mock.method(conversation, "recordMessage", async () => {});
  const { queueCampaign, deliverNextCampaignRecipient, serializeCampaign } = require("../services/whatsappMarketingCampaignService");
  const args = { account, adminId: "admin", input: { requestId: "same-request", offerId: offer._id,
    numbers: [checked, checked, skipped], newContacts: [{ number: checked, consent: true }, { number: unchecked, consent: true }] } };

  await assert.rejects(queueCampaign(args), /PENDING/);
  assert.equal(create.mock.callCount(), 0);
  assert.equal(register.mock.callCount(), 0);
  status = "APPROVED";
  const result = await queueCampaign(args);
  assert.equal(result.total, 2);
  assert.equal(result.skipped, 1);
  assert.equal(result.estimatedCost, 0.86);
  assert.deepEqual(register.mock.calls[0].arguments[1], [{ number: checked, consent: true }]);
  assert.equal(preflight.mock.calls[0].arguments[0].code, "AUDIO10");
  assert.equal((await queueCampaign(args)).id, result.id);
  assert.equal(create.mock.callCount(), 1);
  assert.equal(send.mock.callCount(), 0);

  claimed = { ...stored, recipients: [{ number: checked }] };
  permission = false;
  await deliverNextCampaignRecipient();
  assert.equal(update.mock.calls.at(-1).arguments[1].$set["recipients.$.status"], "skipped");
  assert.equal(send.mock.callCount(), 0);
  permission = true;
  await deliverNextCampaignRecipient();
  assert.equal(send.mock.calls[0].arguments[0].offerUrlSuffix, offer._id);
  assert.equal(update.mock.calls.at(-1).arguments[1].$set["recipients.$.waMessageId"], "wamid.success");
  assert.equal(record.mock.calls[0].arguments[0].meta.campaignId, result.id);

  failure = Object.assign(new Error("Meta rejected delivery"), { status: 400, payload: { error: { code: 131049 } } });
  await deliverNextCampaignRecipient();
  assert.equal(update.mock.calls.at(-1).arguments[1].$set["recipients.$.status"], "failed");
  assert.equal(update.mock.calls.at(-1).arguments[1].$set["recipients.$.errorCode"], 131049);
  failure = Object.assign(new Error("Meta rate limit"), { status: 429 });
  await deliverNextCampaignRecipient();
  assert.equal(update.mock.calls.at(-1).arguments[1].$set["recipients.$.status"], "queued");
  assert.ok(update.mock.calls.at(-1).arguments[1].$set["recipients.$.notBefore"] > new Date());
  failure = new Error("Network timeout");
  await deliverNextCampaignRecipient();
  assert.equal(update.mock.calls.at(-1).arguments[1].$set["recipients.$.status"], "unconfirmed");
  assert.equal(record.mock.callCount(), 1);

  const failureAt = new Date(Date.now() - 30_000);
  pendingReceipt = { waMessageId: "wamid.prior", errorCode: 131049, deliveryStatus: "failed", deliveryRank: 2, deliveryAt: failureAt };
  recent = [{ _id: "prior", account: account._id, updatedAt: failureAt,
    recipients: [{ number: checked, status: "sent", waMessageId: pendingReceipt.waMessageId }] }];
  const sendsBeforeLimit = send.mock.callCount();
  await deliverNextCampaignRecipient();
  const blocked = update.mock.calls.at(-1).arguments[1].$set;
  assert.equal(blocked["recipients.$.status"], "skipped");
  assert.equal(blocked["recipients.$.reason"], "marketing_limit");
  assert.equal(+blocked["recipients.$.retryAfter"], +failureAt + 86_400_000);
  assert.equal(send.mock.callCount(), sendsBeforeLimit);

  stored = null;
  await assert.rejects(queueCampaign(args), /Wait at least 24 hours/);
  assert.equal(create.mock.callCount(), 1);
  eligibleNumbers.add(skipped);
  const mixed = await queueCampaign(args);
  assert.equal(mixed.skipped, 1);
  assert.equal(mixed.limited, 1);
  assert.equal(stored.recipients[0].reason, "marketing_limit");
  assert.equal(stored.recipients[1].status, "queued");

  const summary = serializeCampaign({ _id: "status", unitRate: 0.8631, recipients: [
    { number: checked, status: "sent", ...pendingReceipt },
    { number: skipped, status: "sent", deliveryStatus: "read" },
    { number: unchecked, status: "sent", acceptedAt: failureAt },
  ] }, { includeFailures: true, now: +failureAt + 1000 });
  assert.equal(summary.status, "awaiting_delivery");
  assert.equal(summary.sent, 3);
  assert.equal(summary.delivered, 1);
  assert.equal(summary.awaitingDelivery, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.limited, 1);
  assert.equal(summary.recipients[0].errorCode, 131049);
  assert.equal(+summary.recipients[0].retryAfter, +failureAt + 86_400_000);
});
