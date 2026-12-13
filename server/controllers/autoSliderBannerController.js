const AutoSliderBanner = require("../models/AutoSliderBanner");
const ShopProduct = require("../models/ShopProduct");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { withContentImageCleanup, clearReplacedImageId } = require("../services/contentImageCleanupService");
const { clearSitePayloadCache } = require("../services/siteService");
const { normalizeStageColor, stageColorOrDefault } = require("../utils/bannerStageColor");
const { announceBanner } = require("../services/customerPushService");

function normalizeBannerMutation(body = {}) {
  if (!Object.prototype.hasOwnProperty.call(body, "stageBackgroundColor")) return body;
  const stageBackgroundColor = normalizeStageColor(body.stageBackgroundColor);
  if (!stageBackgroundColor) {
    throw new AppError("Home background color must be a #RRGGBB value", 400);
  }
  return { ...body, stageBackgroundColor };
}

async function normalizeOrders(target) {
  const items = await AutoSliderBanner.find().sort({ displayOrder: 1, createdAt: -1 }).select("_id displayOrder").lean();
  const current = items.find((item) => String(item._id) === String(target._id));
  if (!current) return;
  const ordered = items.filter((item) => String(item._id) !== String(target._id));
  const at = Math.max(0, Math.min(ordered.length, Number(target.displayOrder || ordered.length + 1) - 1));
  ordered.splice(at, 0, current);
  await AutoSliderBanner.bulkWrite(ordered.map((item, index) => ({ updateOne: { filter: { _id: item._id }, update: { $set: { displayOrder: index + 1 } } } })));
}

exports.listAutoSliderBanners = asyncHandler(async (_req, res) => {
  const [banners, products] = await Promise.all([
    AutoSliderBanner.find().sort({ displayOrder: 1, createdAt: -1 }).lean(),
    ShopProduct.find({ showInHeroSlider: true }).select("name slug imageUrl imagePublicId shortDescription isActive displayOrder").sort({ displayOrder: 1, name: 1 }).lean(),
  ]);
  res.json({
    success: true,
    data: {
      banners: banners.map((banner) => ({
        ...banner,
        stageBackgroundColor: stageColorOrDefault(banner.stageBackgroundColor),
      })),
      products,
    },
  });
});

exports.createAutoSliderBanner = asyncHandler(async (req, res) => {
  const banner = await AutoSliderBanner.create(normalizeBannerMutation(req.body));
  try {
    await normalizeOrders(banner);
  } finally {
    clearSitePayloadCache();
  }
  await announceBanner(banner);
  res.status(201).json({ success: true, data: banner });
});

exports.updateAutoSliderBanner = asyncHandler(async (req, res) => {
  const update = normalizeBannerMutation(req.body);
  const previous = await AutoSliderBanner.findById(req.params.id);
  if (!previous) throw new AppError("Banner not found", 404);
  const changes = clearReplacedImageId(previous, update);
  const banner = await withContentImageCleanup(AutoSliderBanner, previous, changes, () => (
    AutoSliderBanner.findByIdAndUpdate(req.params.id, changes, { new: true, runValidators: true })
  ));
  if (!banner) throw new AppError("Banner not found", 404);
  try {
    await normalizeOrders(banner);
  } finally {
    clearSitePayloadCache();
  }
  if (previous.isActive === false) await announceBanner(banner);
  res.json({ success: true, data: banner });
});

exports.deleteAutoSliderBanner = asyncHandler(async (req, res) => {
  const banner = await AutoSliderBanner.findById(req.params.id);
  if (!banner) throw new AppError("Banner not found", 404);
  await withContentImageCleanup(AutoSliderBanner, banner, null, () => banner.deleteOne());
  res.json({ success: true });
});
