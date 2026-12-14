const env = require("../config/env");
const ContentImageCleanup = require("../models/ContentImageCleanup");
const cloudinary = require("./cloudinaryService");
const { clearSitePayloadCache } = require("./siteService");
const { logger } = require("../utils/logger");

const LEASE_MS = 2 * 60_000;
const RETRY_MS = 5 * 60_000;
const COVER_FIELDS = ["imageUrl", "imagePublicId"];
const ICON_FIELDS = ["iconImageUrl", "iconImagePublicId"];
const ASSET_FIELDS = ["url", "publicId", "imageUrl", "imagePublicId", "src", "originalUrl", "optimizedUrl"];
const PRODUCT_FIELDS = [
  ...COVER_FIELDS, ...under("images", ASSET_FIELDS),
  ...under("variantGroups.options", COVER_FIELDS), ...under("variantCombinations", COVER_FIELDS),
];
const SOCIAL_FIELDS = [...ICON_FIELDS, "iconUrl"];
const IMAGE_FIELDS = {
  Admin: ["avatarUrl", "avatarPublicId"],
  AutoSliderBanner: COVER_FIELDS,
  Booking: [...COVER_FIELDS, ...under("images", ASSET_FIELDS)],
  BrandSlider: COVER_FIELDS,
  Category: COVER_FIELDS,
  ContactInfo: under("socialLinks", SOCIAL_FIELDS),
  Coupon: ["bannerImageUrl", "bannerImagePublicId"],
  FileAsset: ["fileUrl", "downloadUrl", "secureUrl", "publicId"],
  HeroSection: under("image", ASSET_FIELDS),
  Invoice: ["business.logoUrl", "business.logoPublicId", "signatureUrl"],
  InvoiceSetting: ["business.logoUrl", "signatureUrl"],
  Offer: COVER_FIELDS,
  Product: [...COVER_FIELDS, ...ICON_FIELDS, ...under("gallery", ASSET_FIELDS)],
  ProjectPart: PRODUCT_FIELDS,
  ProjectPartSlider: COVER_FIELDS,
  ShopCategoryCard: COVER_FIELDS,
  ShopProduct: PRODUCT_FIELDS,
  SpaceImage: ["publicId", "url"],
  SiteContent: [
    ...under("value.items", [...ASSET_FIELDS, ...ICON_FIELDS, "photoUrl", "coverImageUrl"]),
    ...under("value.reasons", [...ASSET_FIELDS, ...SOCIAL_FIELDS, "image", "image.url", "image.publicId", "photoUrl", "coverImageUrl"]),
    ...under("value.socialLinks", SOCIAL_FIELDS),
    "value.logoUrl", "value.logoPublicId", "value.logo.url", "value.logo.publicId",
  ],
  WebSetting: [
    ...under("ogImage", ASSET_FIELDS), ...under("favicon", ASSET_FIELDS),
    ...under("appleTouchIcon", ASSET_FIELDS), ...under("faviconSizes", ASSET_FIELDS),
  ],
  WhatsAppGreeting: [
    ...COVER_FIELDS, "imageSourceUrl",
    ...under("messages", [...COVER_FIELDS, "imageSourceUrl", "imageUrls", "imagePublicIds"]),
  ],
};

function under(prefix, fields) {
  return fields.map((field) => [prefix, field].join("."));
}

function valuesAt(value, [key, ...tail]) {
  if (Array.isArray(value)) return value.flatMap((item) => valuesAt(item, key ? [key, ...tail] : []));
  if (!key) return typeof value === "string" ? [value] : [];
  return value ? valuesAt(value[key], tail) : [];
}

function imageId(value, field) {
  const url = /^https?:\/\//i.test(value.trim());
  if (url) {
    if (!env.cloudinary.cloudName) return "";
    return cloudinary.extractPublicIdFromUrl(value, { cloudName: env.cloudinary.cloudName });
  }
  if (!/publicids?$/i.test(field)) return "";
  const id = cloudinary.extractPublicIdFromUrl(value);
  return id.startsWith(cloudinary.normalizeFolder("") + "/") ? id : "";
}

function imageIds(modelName, doc) {
  const fields = IMAGE_FIELDS[modelName] || [];
  return new Set(fields.flatMap((field) => valuesAt(doc, field.split(".")).map((value) => imageId(value, field))).filter(Boolean));
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function unreferencedImageIds(ids) {
  const cloudName = escapeRegex(env.cloudinary.cloudName || "");
  const matches = ids.flatMap((id) => {
    const encoded = id.split("/").map(encodeURIComponent).join("/");
    const suffix = [...new Set([id, encoded])].map(escapeRegex).join("|");
    return [id, new RegExp("^https?://res\\.cloudinary\\.com/" + cloudName + "/image/upload/(?:[^?#]+/)?(?:" + suffix + ")(?:\\.[a-z0-9]+)?(?:[?#].*)?$")];
  });
  const referenced = new Set();
  await Promise.all(Object.entries(IMAGE_FIELDS).map(async ([modelName, fields]) => {
    const Model = require("../models/" + modelName);
    const filter = { $or: fields.map((field) => ({ [field]: { $in: matches } })) };
    const projection = [...new Set(fields.map((field) => field.split(".")[0]))].join(" ");
    const records = await Model.find(filter, projection).lean().maxTimeMS(5000);
    for (const record of records) {
      for (const id of imageIds(modelName, record)) referenced.add(id);
    }
  }));
  return ids.filter((id) => !referenced.has(id));
}

async function deleteUnreferencedImages(ids) {
  if (!ids.length) return 0;
  const unused = await unreferencedImageIds(ids);
  await cloudinary.deleteImagesStrict(unused);
  return unused.length;
}

function clearReplacedImageId(previous, changes) {
  if (Object.hasOwn(changes, "imageUrl") && changes.imageUrl !== previous.imageUrl
    && (!Object.hasOwn(changes, "imagePublicId") || changes.imagePublicId === previous.imagePublicId)) {
    return { ...changes, imagePublicId: "" };
  }
  return changes;
}

async function processCleanup(job) {
  const claim = { _id: job._id, nextAttemptAt: job.nextAttemptAt };
  try {
    await deleteUnreferencedImages(job.publicIds);
    await ContentImageCleanup.deleteOne(claim);
  } catch (error) {
    await ContentImageCleanup.updateOne(claim, { $set: { nextAttemptAt: new Date(Date.now() + RETRY_MS) } });
    logger.warn("content_image_cleanup.retry", { jobId: String(job._id), error: error.message });
  }
}

async function withContentImageCleanup(Model, previous, changes, mutate) {
  const retained = changes ? imageIds(Model.modelName, {
    ...(previous?.toObject?.() || previous), ...changes,
  }) : new Set();
  const removed = [...imageIds(Model.modelName, previous)].filter((id) => !retained.has(id));
  // Persist the cleanup before changing the content. A job left by an interrupted write only deletes unreferenced images.
  const job = removed.length
    ? await ContentImageCleanup.create({ publicIds: removed, nextAttemptAt: new Date(Date.now() + LEASE_MS) })
    : null;
  const result = await mutate();
  clearSitePayloadCache();
  if (job) {
    await processCleanup(job).catch((error) => {
      logger.warn("content_image_cleanup.pending", { jobId: String(job._id), error: error.message });
    });
  }
  return result;
}

async function processNextContentImageCleanup(now = new Date()) {
  const job = await ContentImageCleanup.findOneAndUpdate(
    { nextAttemptAt: { $lte: now } },
    { $set: { nextAttemptAt: new Date(now.getTime() + LEASE_MS) } },
    { sort: { nextAttemptAt: 1 }, new: true },
  ).lean();
  if (job) await processCleanup(job);
}

function startContentImageCleanup() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processNextContentImageCleanup();
    } catch (error) {
      logger.warn("content_image_cleanup.worker_failed", { error: error.message });
    } finally {
      running = false;
    }
  };
  void tick();
  setInterval(tick, 5000).unref();
}

module.exports = { withContentImageCleanup, clearReplacedImageId, deleteUnreferencedImages, startContentImageCleanup, processNextContentImageCleanup };
