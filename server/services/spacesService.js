const { cloudinary, configureCloudinary } = require("../config/cloudinary");
const SpaceImage = require("../models/SpaceImage");
const AppError = require("../utils/AppError");
const { uploadBuffer } = require("./cloudinaryService");

const EDITABLE_FORMATS = new Set(["jpg", "jpeg", "png", "webp", "avif", "gif"]);
const PUBLIC_TYPE = "upload";
const replacements = new Set();

function checkConfiguration() {
  if (!configureCloudinary()) throw new AppError("Cloudinary is not configured.", 503);
}

function isPublic(asset) {
  const folder = asset.asset_folder || asset.public_id.split("/").slice(0, -1).join("/");
  const restrictedFolder = /(?:^|\/)(?:discussion|files|whatsapp-docs|unavailable-demand)(?:\/|$)/i.test(folder);
  return asset.type === PUBLIC_TYPE && (!asset.access_mode || asset.access_mode === "public")
    && !restrictedFolder && !asset.access_control?.length && !asset.context?.custom?.access_control && !asset.context?.access_control;
}

function serializeAsset(asset) {
  const libraries = asset.context?.custom || asset.context || {};
  const downloadable = isPublic(asset);
  const deliveryOptions = { secure: true, resource_type: "image", type: asset.type };
  const originalUrl = downloadable ? asset.original_secure_url || asset.secure_url || cloudinary.url(asset.public_id, {
    ...deliveryOptions, format: asset.format, version: asset.version,
  }) : "";
  const thumbnailUrl = downloadable ? cloudinary.url(asset.public_id, {
    ...deliveryOptions, version: asset.version,
    transformation: [{ fetch_format: "auto", quality: "auto:good", crop: "limit", width: 480 }],
  }) : "";
  const url = downloadable ? cloudinary.url(asset.public_id, {
    ...deliveryOptions,
    transformation: [{ fetch_format: "auto", quality: "auto:good", crop: "limit", width: 1600 }],
  }) : "";
  return {
    id: asset.asset_id,
    publicId: asset.public_id,
    name: libraries.spaces_name || asset.display_name || asset.filename || asset.public_id.split("/").at(-1),
    alt: libraries.alt || "",
    folder: asset.asset_folder || asset.public_id.split("/").slice(0, -1).join("/"),
    format: asset.format,
    width: asset.width,
    height: asset.height,
    bytes: asset.bytes,
    createdAt: asset.created_at,
    version: String(asset.version || ""),
    previewUrl: originalUrl,
    thumbnailUrl,
    url,
    whatsappUrl: downloadable ? cloudinary.url(asset.public_id, {
      ...deliveryOptions, format: "jpg", transformation: [{ quality: "auto:good", crop: "limit", width: 1600 }],
    }) : "",
    selectable: downloadable,
    canEdit: asset.type !== "fetch",
    canReplace: downloadable && EDITABLE_FORMATS.has(asset.format),
  };
}

async function listImages({ query, cursor }) {
  checkConfiguration();
  const words = String(query || "").trim().split(/\s+/).filter(Boolean).slice(0, 6);
  const matches = words.map((word) => {
    const term = JSON.stringify(word);
    return `(filename:${term} OR public_id:${term} OR context.spaces_name:${term} OR display_name:${term})`;
  });
  const expression = ["resource_type:image", "status:active", ...matches].join(" AND ");
  const search = cloudinary.search.expression(expression).sort_by("created_at", "desc")
    .max_results(36).with_field("context");
  if (cursor) search.next_cursor(cursor);
  const result = await search.execute();
  return { items: result.resources.map(serializeAsset), nextCursor: result.next_cursor || "", total: result.total_count };
}

async function getAsset(id) {
  checkConfiguration();
  try {
    const asset = await cloudinary.api.resource_by_asset_id(id, { context: true, tags: true, metadata: true });
    if (asset.resource_type === "image") return asset;
  } catch (error) {
    if (error.http_code !== 404) throw error;
  }
  throw new AppError("This image is no longer available.", 404);
}

async function pinAsset(asset) {
  const image = serializeAsset(asset);
  if (!image.selectable) throw new AppError("Only publicly deliverable images can be reused.", 422);
  await SpaceImage.updateOne({ _id: image.id }, {
    $set: { publicId: image.publicId, url: image.url },
  }, { upsert: true });
  return image;
}

function imageContext(name, alt, asset) {
  return { ...(asset?.context?.custom || asset?.context || {}), spaces_name: name, alt };
}

async function addImage({ buffer, name, alt }) {
  const asset = await uploadBuffer(buffer, { folder: "spaces", context: imageContext(name, alt) });
  return pinAsset({ ...asset, type: PUBLIC_TYPE, context: imageContext(name, alt) });
}

async function editImage(id, { name, alt }) {
  const asset = await getAsset(id);
  if (asset.type === "fetch") throw new AppError("Remote fetch assets are managed at their source.", 422);
  const context = imageContext(name, alt, asset);
  await cloudinary.api.update(asset.public_id, { resource_type: "image", type: asset.type, context });
  return serializeAsset({ ...asset, context });
}

async function replaceImage(id, { buffer, version }) {
  if (replacements.has(id)) throw new AppError("This image is already being replaced.", 409);
  replacements.add(id);
  try {
    const asset = await getAsset(id);
    if (!isPublic(asset) || !EDITABLE_FORMATS.has(asset.format)) {
      throw new AppError("This image's delivery type or format does not support replacement in Spaces.", 422);
    }
    if (String(asset.version) !== version) throw new AppError("This image changed. Reopen the dialog and try again.", 409);
    const updated = await uploadBuffer(buffer, {
      exactPublicId: asset.public_id,
      type: asset.type,
      overwrite: true,
      invalidate: true,
      format: asset.format,
      context: asset.context?.custom || asset.context,
      tags: asset.tags,
      metadata: asset.metadata,
    });
    return serializeAsset({ ...asset, ...updated, secure_url: updated.original_secure_url || updated.secure_url });
  } finally {
    replacements.delete(id);
  }
}

async function selectImage(id) {
  return pinAsset(await getAsset(id));
}

async function brandingImages(id, transformations) {
  const asset = await getAsset(id);
  await pinAsset(asset);
  return transformations.map(({ format, width, height, ...transform }) => ({
    url: cloudinary.url(asset.public_id, {
      secure: true, resource_type: "image", type: PUBLIC_TYPE, transformation: [{ ...transform, width, height }], format,
    }),
    publicId: asset.public_id, width, height, format, updatedAt: new Date(),
  }));
}

module.exports = { listImages, addImage, editImage, replaceImage, selectImage, brandingImages };
