const WhatsAppDeliveryReceipt = require("../models/WhatsAppDeliveryReceipt");
const { applyMarketingReceipts } = require("./whatsappMarketingReceiptService");

const deliveryReceiptId = WhatsAppDeliveryReceipt.idForMessage;

async function recordDeliveryReceipts(payload) {
  const marketingReceipts = new Map();
  for (const entry of payload?.entry || []) {
    for (const change of entry.changes || []) {
      const phoneNumberId = change.value?.metadata?.phone_number_id;
      if (change.field !== "messages" || !phoneNumberId) continue;
      for (const event of change.value?.statuses || []) {
        const rank = WhatsAppDeliveryReceipt.rankForStatus(event.status);
        if (typeof event.id !== "string" || !event.id || !rank) continue;
        const _id = deliveryReceiptId(phoneNumberId, event.id);
        const filter = { _id, rank: { $lt: rank } };
        const timestamp = Number(event.timestamp) * 1000;
        const eventAt = timestamp > 0 && Number.isFinite(+new Date(timestamp)) ? new Date(timestamp) : new Date();
        const detail = { status: event.status, rank, eventAt, expiresAt: new Date(Date.now() + WhatsAppDeliveryReceipt.retentionMs) };
        if (event.status === "failed" && Number.isInteger(event.errors?.[0]?.code)) detail.errorCode = event.errors[0].code;
        const update = { $set: detail, ...(detail.errorCode === undefined ? { $unset: { errorCode: 1 } } : {}) };
        let stored;
        try {
          stored = await WhatsAppDeliveryReceipt.updateOne(filter, update, { upsert: true });
        } catch (error) {
          if (error.code !== 11000) throw error;
          stored = await WhatsAppDeliveryReceipt.updateOne(filter, update);
        }
        if (event.status !== "sent" && (stored.modifiedCount || stored.upsertedCount)) {
          const receipts = marketingReceipts.get(phoneNumberId) || [];
          receipts.push({ waMessageId: event.id, ...detail });
          marketingReceipts.set(phoneNumberId, receipts);
        }
      }
    }
  }
  for (const [phoneNumberId, receipts] of marketingReceipts) {
    await applyMarketingReceipts(phoneNumberId, receipts);
  }
}

module.exports = { deliveryReceiptId, recordDeliveryReceipts };
