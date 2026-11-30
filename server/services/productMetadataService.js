const mongoose = require("mongoose");
const ShopProduct = require("../models/ShopProduct");
const ProjectPart = require("../models/ProjectPart");
const { isConnected } = require("../config/db");
const { resolveProductPricing } = require("../utils/productPricing");
const { availableStockQuantity } = require("../utils/inventory");
const { resolveSelectedCombination, resolveVariantPricing, resolveVariantStock, resolveVariantImage, resolveVariantSku } = require("../utils/productVariants");
const { listPublicCouponsForProduct } = require("./couponService");

const DEFAULT_SITE_NAME = "Prakash Electronics and Electricals";
const DEFAULT_DESCRIPTION = "Electronics products, accessories, and science project parts from Prakash Electronics.";

function trimText(value, fallback = "", maxLength = 220) {
  const text = String(value || fallback || "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trim()}...` : text;
}

function absoluteUrl(value, origin) {
  const url = String(value || "").trim();
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url.replace(/^http:\/\//i, "https://");
  if (url.startsWith("//")) return `https:${url}`;
  if (url.startsWith("/")) return `${origin}${url}`;
  return `${origin}/${url}`;
}

function cloudinaryOgImage(value) {
  const url = String(value || "").trim().replace(/^http:\/\//i, "https://");
  if (!/^https:\/\/res\.cloudinary\.com\//i.test(url) || !url.includes("/image/upload/")) {
    return url;
  }
  if (url.includes("f_jpg") && url.includes("w_1200") && url.includes("h_630") && url.includes("c_fill")) {
    return url;
  }
  const marker = "/image/upload/";
  const suffix = url.slice(url.indexOf(marker) + marker.length);
  const transformation = "f_jpg,q_auto:good,c_fill,g_auto,w_1200,h_630";
  const version = suffix.match(/(^|\/)v\d+\//);
  if (!version) return url.replace(marker, `${marker}${transformation}/`);
  const insertAt = version.index + (version[1] ? 1 : 0);
  return `${url.slice(0, url.indexOf(marker) + marker.length)}${suffix.slice(0, insertAt)}${transformation}/${suffix.slice(insertAt)}`;
}

function productIdentifier(product = {}) {
  return String(product.slug || product._id || "").trim();
}

function productDetailPath(product) {
  const identifier = productIdentifier(product);
  return identifier ? `/product/${encodeURIComponent(identifier)}` : "";
}

function serializeProductMeta(product, { origin, sourceType, variantId }) {
  const identifier = productIdentifier(product);
  const url = `${origin}${productDetailPath(product)}`;
  const name = trimText(product.name, DEFAULT_SITE_NAME, 150);
  const title = trimText(product.seoTitle || product.name, DEFAULT_SITE_NAME, 90);
  const description = trimText(
    product.seoDescription || product.shortDescription || product.description,
    `${title} is available at Prakash Electronics.`,
    220,
  );
  const variant = resolveSelectedCombination(product, { combinationId: variantId });
  const rawImage = (variant && resolveVariantImage(product, variant)) || product.imageUrl || product.images?.find((item) => item?.url)?.url || "/og-image.jpg";
  const image = absoluteUrl(cloudinaryOgImage(rawImage), origin);
  const pricing = variant ? resolveVariantPricing(product, variant) : resolveProductPricing(product);
  const { price } = pricing;
  const stockQuantity = variant ? resolveVariantStock(product, variant)
    : availableStockQuantity(product, sourceType === "project-part" ? "stock" : "quantity");
  const unavailable = stockQuantity < 1
    || /out of stock|not available/i.test(String(product.availability || ""));
  const images = [rawImage, ...(product.images || []).map((item) => item?.url)]
    .filter(Boolean)
    .filter((value, index, list) => list.indexOf(value) === index)
    .map((value) => absoluteUrl(value, origin));

  return {
    identifier,
    name,
    title,
    description,
    fullDescription: trimText(product.description || product.shortDescription, description, 5000),
    shortDescription: trimText(product.shortDescription, description, 500),
    image,
    images,
    imageAlt: /prakash|chitarpur/i.test(name)
      ? name
      : `${name} | Prakash Electronics shop in Chitarpur`,
    url,
    type: "product",
    sourceType,
    sku: String((variant && resolveVariantSku(product, variant)) || product.sku || product._id || identifier),
    brand: trimText(product.brand, "", 80),
    gtin: String(product.gtin || "").trim(),
    mpn: String(product.mpn || "").trim(),
    modelNumber: String(product.modelNumber || "").trim(),
    condition: String(product.condition || "new").trim(),
    category: trimText(product.category, sourceType === "project-part" ? "Wiring Accessories" : "Electronics", 80),
    tags: Array.isArray(product.tags) ? product.tags.map((tag) => trimText(tag, "", 60)).filter(Boolean).slice(0, 12) : [],
    mrp: Number.isFinite(pricing.mrp) && pricing.mrp >= 0 ? pricing.mrp : null,
    price: Number.isFinite(price) && price >= 0 ? price : null,
    discountPercent: pricing.discountPercent,
    stockQuantity,
    availabilityLabel: unavailable ? "Out of Stock" : variant && stockQuantity <= 3 ? "Low Stock" : String(product.availability || "In Stock"),
    availability: unavailable ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
    manufacturer: trimText(product.manufacturer, "", 100),
    warranty: trimText(product.warranty, "", 180),
    specifications: Array.isArray(product.specifications)
      ? product.specifications
        .map((item) => ({
          label: trimText(item?.label, "", 100),
          value: trimText(item?.value, "", 300),
        }))
        .filter((item) => item.label || item.value)
        .slice(0, 50)
      : [],
    shipping: {
      serviceArea: trimText(product.shipping?.serviceArea, "", 180),
      dispatchTime: trimText(product.shipping?.dispatchTime, "", 180),
      deliveryEstimate: trimText(product.shipping?.deliveryEstimate, "", 180),
      chargeNote: trimText(product.shipping?.chargeNote, "", 240),
    },
  };
}

async function findProductForMetadata(identifier, origin, { variantId, includePublicOffers = true } = {}) {
  const safeIdentifier = String(identifier || "").trim();
  if (!safeIdentifier) return null;
  if (!isConnected()) return null;

  const query = mongoose.Types.ObjectId.isValid(safeIdentifier)
    ? { _id: safeIdentifier, isActive: true }
    : { slug: safeIdentifier, isActive: true };
  const fields = "name slug shortDescription description seoTitle seoDescription category mrp discountPercent price quantity stock availability imageUrl images tags specifications isActive sku brand gtin mpn manufacturer modelNumber condition warranty shipping hasVariants variantGroups variantCombinations";

  const [shopProduct, projectPart] = await Promise.all([
    ShopProduct.findOne(query)
      .select(fields)
      .maxTimeMS(5000)
      .lean(),
    ProjectPart.findOne(query)
      .select(fields)
      .maxTimeMS(5000)
      .lean(),
  ]);

  if (shopProduct) {
    const metadata = serializeProductMeta(shopProduct, { origin, sourceType: "shop-product", variantId });
    metadata.publicOffers = includePublicOffers && Number.isFinite(metadata.price)
      ? await listPublicCouponsForProduct(shopProduct, metadata.price).catch(() => [])
      : [];
    return metadata;
  }
  if (projectPart) return serializeProductMeta(projectPart, { origin, sourceType: "project-part", variantId });
  return null;
}

module.exports = {
  DEFAULT_DESCRIPTION,
  DEFAULT_SITE_NAME,
  absoluteUrl,
  cloudinaryOgImage,
  findProductForMetadata,
  productDetailPath,
  serializeProductMeta,
};
