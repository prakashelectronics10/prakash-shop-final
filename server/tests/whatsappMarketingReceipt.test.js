const test = require("node:test");
const assert = require("node:assert/strict");
const Account = require("../models/WhatsAppAccount");
const Campaign = require("../models/WhatsAppMarketingCampaign");
const Receipt = require("../models/WhatsAppDeliveryReceipt");
const { recordDeliveryReceipts } = require("../services/whatsappDeliveryService");
const { refreshMarketingReceipts } = require("../services/whatsappMarketingReceiptService");

const sender = "111111";
const accountId = "abc000000000000000000000";
const testMessage = "wamid.test";

test("marketing failures from the messages webhook keep the Meta code and scope writes to the sender's account", async (t) => {
  const originalReadyState = Campaign.db._readyState;
  Campaign.db._readyState = 1;
  t.after(() => { Campaign.db._readyState = originalReadyState; });
  const accountLookup = t.mock.method(Account, "findOne", () => ({
    select: () => ({ lean: async () => ({ _id: accountId }) }),
  }));
  const stored = t.mock.method(Receipt, "updateOne", async (query, _update, options) => {
    if (query._id.endsWith(":wamid.stale")) {
      if (options?.upsert) throw Object.assign(new Error("newer receipt already stored"), { code: 11000 });
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    }
    return { modifiedCount: 1 };
  });
  const applied = t.mock.method(Campaign, "bulkWrite", async () => ({ modifiedCount: 1 }));

  await recordDeliveryReceipts({ entry: [{ changes: [{ field: "messages", value: {
    metadata: { phone_number_id: sender },
    statuses: [
      { id: testMessage, status: "failed", timestamp: "1786000000", errors: [{ code: 131049 }] },
      { id: "wamid.ack", status: "sent" },
      { id: "wamid.stale", status: "failed", errors: [{ code: 131049 }] },
    ],
  } }] }] });

  const [, receiptWrite] = stored.mock.calls[0].arguments;
  assert.equal(receiptWrite.$set.errorCode, 131049);
  assert.equal(receiptWrite.$set.eventAt.toISOString(), new Date(1786000000000).toISOString());
  assert.equal(stored.mock.callCount(), 4);
  assert.deepEqual(accountLookup.mock.calls[0].arguments, [{ phoneNumberId: sender }]);
  const [operations] = applied.mock.calls[0].arguments;
  assert.equal(operations.length, 1);
  const [{ updateOne: operation }] = operations;
  assert.deepEqual(operation.filter, { account: accountId, recipients: { $elemMatch: {
    waMessageId: testMessage, $or: [{ deliveryRank: null }, { deliveryRank: { $lt: 2 } }],
  } } });
  assert.equal(operation.update.$set["recipients.$.deliveryStatus"], "failed");
  assert.equal(operation.update.$set["recipients.$.errorCode"], 131049);
});

test("campaign reads reconcile early and legacy receipts without downgrading delivery", async (t) => {
  const expiry = new Date("2026-12-09T00:00:00Z");
  const idFor = (wamid) => Receipt.idForMessage(sender, wamid);
  const failure = { waMessageId: testMessage, status: "sent" };
  const delivered = { waMessageId: "wamid.recovered", deliveryRank: 2, deliveryStatus: "failed", errorCode: 131049 };
  const unchanged = { waMessageId: "wamid.delivered", deliveryRank: 3, deliveryStatus: "delivered" };
  const read = { waMessageId: "wamid.read", deliveryRank: 4, deliveryStatus: "read" };
  const campaign = { _id: "campaign-a", account: accountId, recipients: [failure, delivered, unchanged, read] };
  t.mock.method(Receipt, "find", (filter) => {
    assert.deepEqual(filter, { _id: { $in: [idFor(testMessage), idFor("wamid.recovered"), idFor("wamid.delivered")] }, rank: { $gt: 1 } });
    return { select: () => ({ lean: async () => [
      { _id: idFor(testMessage), status: "failed", errorCode: 131049, expiresAt: expiry },
      { _id: idFor("wamid.recovered"), status: "delivered", eventAt: new Date("2026-12-08T00:15:00Z") },
      { _id: idFor("wamid.delivered"), status: "failed", expiresAt: expiry },
    ] }) };
  });
  const applied = t.mock.method(Campaign, "bulkWrite", async () => ({ modifiedCount: 2 }));

  assert.deepEqual(await refreshMarketingReceipts([campaign], sender), [campaign]);
  assert.equal(failure.status, "sent");
  assert.equal(failure.deliveryStatus, "failed");
  assert.equal(failure.deliveryAt.toISOString(), "2026-12-08T00:00:00.000Z");
  assert.equal(failure.errorCode, 131049);
  assert.equal(delivered.deliveryStatus, "delivered");
  assert.equal(delivered.deliveryAt.toISOString(), "2026-12-08T00:15:00.000Z");
  assert.equal(delivered.errorCode, undefined);
  assert.equal(unchanged.deliveryStatus, "delivered");
  assert.equal(read.deliveryStatus, "read");

  const [writes] = applied.mock.calls[0].arguments;
  assert.equal(writes.length, 2);
  assert.equal(writes[0].updateOne.filter._id, "campaign-a");
  assert.equal(writes[0].updateOne.filter.account, accountId);
  assert.deepEqual(writes[1].updateOne.update.$unset, { "recipients.$.errorCode": 1 });
});
