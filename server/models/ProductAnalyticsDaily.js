const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  sourceType: { type: String, enum: ["shop-product", "project-part"], required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, required: true },
  day: { type: String, required: true },
  views: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
}, { versionKey: false });
schema.index({ sourceType: 1, productId: 1, day: 1 });
schema.index({ day: 1 });
module.exports = mongoose.model("ProductAnalyticsDaily", schema);
