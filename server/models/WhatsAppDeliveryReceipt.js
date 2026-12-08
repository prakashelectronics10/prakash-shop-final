const mongoose = require("mongoose");

const STATUS_RANK = new Map([["sent", 1], ["failed", 2], ["delivered", 3], ["read", 4]]);

const schema = new mongoose.Schema({
  _id: String,
  status: { type: String, required: true },
  rank: { type: Number, required: true },
  errorCode: Number,
  eventAt: Date,
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
});

schema.statics.idForMessage = (phoneNumberId, messageId) => `${phoneNumberId}:${messageId}`;
schema.statics.rankForStatus = (status) => STATUS_RANK.get(status);
schema.statics.retentionMs = 24 * 60 * 60 * 1000;

module.exports = mongoose.model("WhatsAppDeliveryReceipt", schema);
