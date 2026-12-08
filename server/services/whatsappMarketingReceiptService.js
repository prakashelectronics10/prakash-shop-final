const Account = require("../models/WhatsAppAccount");
const Campaign = require("../models/WhatsAppMarketingCampaign");
const Receipt = require("../models/WhatsAppDeliveryReceipt");
const { logger } = require("../utils/logger");

const BATCH_SIZE = 500;
const recipientPath = "recipients.$.";

function receiptUpdate(receipt) {
  const { status } = receipt;
  const rank = Receipt.rankForStatus(status);
  if (!rank || status === "sent") return null;
  const legacyEventAt = new Date(+new Date(receipt.expiresAt) - Receipt.retentionMs);
  const at = receipt.eventAt || (Number.isFinite(+legacyEventAt) && legacyEventAt);
  return {
    deliveryStatus: status,
    deliveryRank: rank,
    ...(at && { deliveryAt: at }),
    ...(status === "failed" && Number.isInteger(receipt.errorCode) && { errorCode: receipt.errorCode }),
  };
}

function updateOperation({ accountId, campaignId, waMessageId, fields }) {
  return { updateOne: {
    filter: {
      ...(campaignId && { _id: campaignId }),
      account: accountId,
      recipients: { $elemMatch: {
        waMessageId,
        $or: [{ deliveryRank: null }, { deliveryRank: { $lt: fields.deliveryRank } }],
      } },
    },
    update: {
      $set: Object.fromEntries(Object.entries(fields).map(([key, value]) => [recipientPath + key, value])),
      ...(!Object.hasOwn(fields, "errorCode") && { $unset: { [recipientPath + "errorCode"]: 1 } }),
    },
  } };
}

async function persistMarketingReceipts(writes) {
  if (!writes.length) return;
  try {
    await Campaign.bulkWrite(writes, { ordered: false });
  } catch (error) {
    logger.warn("whatsapp.marketing_receipt_write_failed", { code: error.code });
  }
}

async function applyMarketingReceipts(phoneNumberId, receipts) {
  // If the connection drops after the receipt write, a later campaign read can still reconcile it.
  if (!phoneNumberId || !receipts.length || Campaign.db.readyState !== 1) return;
  try {
    const account = await Account.findOne({ phoneNumberId }).select("_id").lean();
    if (!account) return;
    const writes = [];
    for (const { waMessageId, ...receipt } of receipts) {
      const fields = receiptUpdate(receipt);
      if (fields) writes.push(updateOperation({ accountId: account._id, waMessageId, fields }));
    }
    await persistMarketingReceipts(writes);
  } catch (error) {
    logger.warn("whatsapp.marketing_receipt_account_lookup_failed", { code: error.code });
  }
}

async function refreshMarketingReceipts(campaigns, phoneNumberId) {
  if (!phoneNumberId) return campaigns;
  const recipientsByReceiptId = new Map();
  for (const campaign of campaigns) {
    for (const recipient of campaign.recipients || []) {
      if (!recipient.waMessageId || recipient.deliveryRank >= Receipt.rankForStatus("read")) continue;
      const id = Receipt.idForMessage(phoneNumberId, recipient.waMessageId);
      const entries = recipientsByReceiptId.get(id) || [];
      entries.push({ campaign, recipient });
      recipientsByReceiptId.set(id, entries);
    }
  }

  const ids = [...recipientsByReceiptId.keys()];
  for (let offset = 0; offset < ids.length; offset += BATCH_SIZE) {
    try {
      const receipts = await Receipt.find({ _id: { $in: ids.slice(offset, offset + BATCH_SIZE) }, rank: { $gt: 1 } })
        .select("_id status errorCode eventAt expiresAt").lean();
      const writes = [];
      for (const receipt of receipts) {
        const fields = receiptUpdate(receipt);
        if (!fields) continue;
        for (const { campaign, recipient } of recipientsByReceiptId.get(receipt._id) || []) {
          if (fields.deliveryRank <= (recipient.deliveryRank || 0)) continue;
          Object.assign(recipient, fields);
          if (!Object.hasOwn(fields, "errorCode")) delete recipient.errorCode;
          writes.push(updateOperation({ accountId: campaign.account, campaignId: campaign._id, waMessageId: recipient.waMessageId, fields }));
        }
      }
      await persistMarketingReceipts(writes);
    } catch (error) {
      logger.warn("whatsapp.marketing_receipt_lookup_failed", { code: error.code });
    }
  }
  return campaigns;
}

module.exports = { applyMarketingReceipts, refreshMarketingReceipts };
