const mongoose = require("mongoose");
const { DEFAULT_STAGE_COLOR, STAGE_HEX } = require("../utils/bannerStageColor");

const autoSliderBannerSchema = new mongoose.Schema(
  {
    imageUrl: { type: String, required: true, trim: true },
    imagePublicId: { type: String, default: "", trim: true },
    title: { type: String, default: "", trim: true },
    alt: { type: String, default: "", trim: true },
    link: { type: String, default: "", trim: true },
    displayOrder: { type: Number, default: 0, index: true },
    isActive: { type: Boolean, default: true, index: true },
    stageBackgroundColor: { type: String, trim: true, uppercase: true, default: DEFAULT_STAGE_COLOR, match: STAGE_HEX },
    notificationMessage: { type: String, trim: true, default: "", maxlength: 240 },
    notificationIncludeImage: { type: Boolean, default: true },
  },
  { timestamps: true },
);

autoSliderBannerSchema.index({ isActive: 1, displayOrder: 1, createdAt: -1 });

module.exports = mongoose.model("AutoSliderBanner", autoSliderBannerSchema);
