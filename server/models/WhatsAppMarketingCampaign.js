const mongoose = require("mongoose");

const recipientSchema = new mongoose.Schema({
  number: { type: String, required: true },
  status: { type: String, enum: ["queued", "sending", "sent", "failed", "skipped", "unconfirmed"], required: true },
  claim: String,
  claimedAt: Date,
  attempts: Number,
  notBefore: Date,
  waMessageId: String,
  acceptedAt: Date,
  deliveryStatus: { type: String, enum: ["failed", "delivered", "read"] },
  deliveryRank: Number,
  deliveryAt: Date,
  errorCode: Number,
  reason: String,
  retryAfter: Date,
}, { _id: false });

const campaignSchema = new mongoose.Schema({
  _id: String,
  account: { type: mongoose.Schema.Types.ObjectId, ref: "WhatsAppAccount", required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", required: true },
  offer: { type: mongoose.Schema.Types.ObjectId, ref: "Offer", required: true },
  title: { type: String, required: true },
  description: { type: String, required: true },
  imageUrl: { type: String, required: true },
  code: String,
  templateId: { type: String, required: true },
  withoutCode: Boolean,
  unitRate: { type: Number, required: true },
  recipients: { type: [recipientSchema], required: true },
}, { timestamps: true });

campaignSchema.index({ "recipients.status": 1, createdAt: 1 });
campaignSchema.index({ account: 1, createdAt: -1 });
campaignSchema.index({ "recipients.waMessageId": 1 }, { sparse: true });
campaignSchema.index({ account: 1, updatedAt: -1 });

module.exports = mongoose.model("WhatsAppMarketingCampaign", campaignSchema);
