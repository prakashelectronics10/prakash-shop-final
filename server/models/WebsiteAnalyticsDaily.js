const mongoose = require("mongoose");

// One bounded, anonymous daily rollup per browser, not a log of individual
// navigation URLs or customer details. Expire analytics after 400 days.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  visitorHash: { type: String, required: true },
  day: { type: String, required: true },
  views: { type: Number, default: 0 },
  sections: { type: [String], default: [] },
  sectionViews: { type: mongoose.Schema.Types.Mixed, default: {} },
  chatMessages: { type: Number, default: 0 },
  eventIds: { type: [String], default: [], select: false },
  expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
}, { versionKey: false });
schema.index({ day: 1, visitorHash: 1 });
module.exports = mongoose.model("WebsiteAnalyticsDaily", schema);
