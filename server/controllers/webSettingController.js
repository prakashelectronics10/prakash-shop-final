const WebSetting = require("../models/WebSetting");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { uploadBuffer } = require("../services/cloudinaryService");
const { withContentImageCleanup } = require("../services/contentImageCleanupService");
const { processOgImage, processFavicon } = require("../services/imageProcessingService");
const { normalizeSettings } = require("../utils/webSettings");
const { brandingImages } = require("../services/spacesService");

const faviconSizes = [16, 32, 48, 180, 192, 512];

async function getOrCreateSettings() {
  return WebSetting.findOneAndUpdate(
    { key: "global" },
    { $setOnInsert: { key: "global" } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
}

const getWebSettings = asyncHandler(async (_req, res) => {
  const settings = await getOrCreateSettings();
  res.json({ success: true, data: normalizeSettings(settings) });
});

const uploadOgImage = asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError("OG image file is required", 400);
  const settings = await getOrCreateSettings();
  const processed = await processOgImage(req.file.buffer);
  const uploaded = await uploadBuffer(processed.buffer, {
    folder: "prakash-electronics/web-settings/og",
    public_id: `og-image-${Date.now()}`,
    overwrite: true,
    resource_type: "image",
    format: "jpg",
  });

  const ogImage = {
    url: uploaded.secure_url,
    publicId: uploaded.public_id,
    width: processed.width,
    height: processed.height,
    format: processed.format,
    bytes: processed.bytes,
    updatedAt: new Date(),
  };
  await saveMediaSettings(settings, { ogImage });

  res.status(201).json({ success: true, data: normalizeSettings(settings) });
});

const deleteOgImage = asyncHandler(async (_req, res) => {
  const settings = await getOrCreateSettings();
  await saveMediaSettings(settings, { ogImage: {} });
  res.json({ success: true, data: normalizeSettings(settings) });
});

const uploadFavicon = asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError("Favicon file is required", 400);
  const settings = await getOrCreateSettings();
  const processedSizes = await Promise.all(faviconSizes.map((size) => processFavicon(req.file.buffer, size)));
  const uploads = await Promise.all(
    processedSizes.map((processed) =>
      uploadBuffer(processed.buffer, {
        folder: "prakash-electronics/web-settings/favicon",
        public_id: `favicon-${processed.size}-${Date.now()}`,
        overwrite: true,
        resource_type: "image",
        format: "png",
        transformation: [{ quality: "auto" }],
      }),
    ),
  );

  const assets = uploads.map((uploaded, index) => ({
    url: uploaded.secure_url,
    publicId: uploaded.public_id,
    width: processedSizes[index].width,
    height: processedSizes[index].height,
    format: processedSizes[index].format,
    bytes: processedSizes[index].bytes,
    updatedAt: new Date(),
  }));

  await saveFaviconSettings(settings, assets);

  res.status(201).json({ success: true, data: normalizeSettings(settings) });
});

function saveFaviconSettings(settings, assets) {
  return saveMediaSettings(settings, {
    favicon: assets.find((asset) => asset.width === 32) || assets[0],
    appleTouchIcon: assets.find((asset) => asset.width === 180) || assets[assets.length - 1],
    faviconSizes: assets,
  });
}

const deleteFavicon = asyncHandler(async (_req, res) => {
  const settings = await getOrCreateSettings();
  await saveMediaSettings(settings, { favicon: {}, appleTouchIcon: {}, faviconSizes: [] });
  res.json({ success: true, data: normalizeSettings(settings) });
});

function saveMediaSettings(settings, changes) {
  return withContentImageCleanup(WebSetting, settings, changes, () => {
    settings.set(changes);
    return settings.save();
  });
}

function selectedAssetId(req) {
  const id = req.body?.spaceImageId;
  if (typeof id !== "string" || !/^[a-z0-9_-]{1,80}$/i.test(id)) throw new AppError("Select an image from Spaces.", 400);
  return id;
}

const ogImageFromSpaces = asyncHandler(async (req, res) => {
  const [ogImage] = await brandingImages(selectedAssetId(req), [
    { format: "jpg", width: 1200, height: 630, crop: "fill", gravity: "auto", quality: 82 },
  ]);
  const settings = await getOrCreateSettings();
  await saveMediaSettings(settings, { ogImage });
  res.json({ success: true, data: normalizeSettings(settings) });
});

const faviconFromSpaces = asyncHandler(async (req, res) => {
  const assets = await brandingImages(selectedAssetId(req), faviconSizes.map((size) => ({
    format: "png", width: size, height: size, crop: "pad", background: "transparent",
  })));
  const settings = await getOrCreateSettings();
  await saveFaviconSettings(settings, assets);
  res.json({ success: true, data: normalizeSettings(settings) });
});

module.exports = {
  ogImageFromSpaces,
  faviconFromSpaces,
  getWebSettings,
  uploadOgImage,
  deleteOgImage,
  uploadFavicon,
  deleteFavicon,
  normalizeSettings,
};
