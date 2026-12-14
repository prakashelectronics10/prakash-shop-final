const mongoose = require("mongoose");
const ShopProduct = require("../models/ShopProduct");
const { clearSitePayloadCache } = require("../services/siteService");
const ProjectPart = require("../models/ProjectPart");
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/asyncHandler");
const slugify = require("../utils/slugify");
const { availableStockQuantity, normalizeStockQuantity } = require("../utils/inventory");
const { applyPricingFields } = require("../utils/productPricing");
const { withContentImageCleanup, clearReplacedImageId } = require("../services/contentImageCleanupService");
const { enqueueProductDelete, enqueueProductSync } = require("../services/metaCatalogService");
const { searchCatalog } = require("../services/catalogSearch");
const publicCatalogProduct = require("../utils/publicCatalogProduct");
const { attachPublicProductRatings } = require("../services/productRatingService");
const { logger } = require("../utils/logger");
const { recordProductView } = require("../services/productAnalyticsService");
const {
  productHasVariants,
  resolveSelectedCombination,
  resolveVariantAvailability,
  resolveVariantImage,
  resolveVariantPricing,
  resolveVariantStock,
  sanitizeProductVariants,
} = require("../utils/productVariants");

const SCIENCE_PROJECTS_CATEGORY = "Wiring Accessories";
const LEGACY_SCIENCE_PROJECTS_CATEGORY = "Science Projects and Parts";

function isWiringAccessoriesCategory(category = "") {
  const value = String(category || "").trim().toLowerCase();
  return value === SCIENCE_PROJECTS_CATEGORY.toLowerCase() || value === LEGACY_SCIENCE_PROJECTS_CATEGORY.toLowerCase();
}

/** Card/list responses — omit heavy text fields detail pages still need. */
const publicListProductProjection = [
  "name",
  "slug",
  "shortDescription",
  "category",
  "mrp",
  "discountPercent",
  "price",
  "quantity",
  "availability",
  "imageUrl",
  "tags",
  "hasVariants",
  "variantGroups",
  "variantCombinations",
  "isActive",
  "showInHeroSlider",
  "isTopProduct",
  "displayOrder",
  "viewCount",
  "createdAt",
].join(" ");

const publicListProjectPartProjection = [
  "name",
  "slug",
  "shortDescription",
  "category",
  "subCategory",
  "mrp",
  "discountPercent",
  "price",
  "stock",
  "availability",
  "imageUrl",
  "tags",
  "hasVariants",
  "variantGroups",
  "variantCombinations",
  "isActive",
  "isTopProduct",
  "displayOrder",
  "viewCount",
  "createdAt",
].join(" ");

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function unique(items) {
  return [...new Set(items.map((item) => String(item || "").trim()).filter(Boolean))];
}

function normalizeAvailability(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "low stock") return "Low Stock";
  if (normalized === "not available" || normalized === "out of stock" || normalized === "unavailable") return "Not Available";
  return "In Stock";
}

function buildFilter(query, publicOnly = true) {
  const filter = publicOnly ? { isActive: true } : {};
  if (typeof query.category === "string" && query.category.trim()) {
    filter.category = publicOnly
      ? new RegExp(`^${escapeRegex(query.category.trim())}$`, "i")
      : query.category;
  }

  if (query.search) {
    const cleanedSearch = String(query.search).trim().replace(/^#+/, "");
    const searchRegex = { $regex: escapeRegex(cleanedSearch), $options: "i" };
    filter.$or = [
      { name: searchRegex },
      { shortDescription: searchRegex },
      { description: searchRegex },
      { category: searchRegex },
      { tags: searchRegex },
    ];
  }

  const minPrice = query.minPrice === "" || query.minPrice === undefined ? null : Number(query.minPrice);
  const maxPrice = query.maxPrice === "" || query.maxPrice === undefined ? null : Number(query.maxPrice);
  if (Number.isFinite(minPrice) || Number.isFinite(maxPrice)) {
    filter.price = {};
    if (Number.isFinite(minPrice)) filter.price.$gte = minPrice;
    if (Number.isFinite(maxPrice)) filter.price.$lte = maxPrice;
  }

  return filter;
}

function buildPublicShopFilter(query) {
  if (isWiringAccessoriesCategory(query.category)) return null;
  return buildFilter(query, true);
}

function buildPublicProjectPartFilter(query) {
  if (query.category && !isWiringAccessoriesCategory(query.category)) return null;
  const filter = { isActive: true };

  if (query.search) {
    const cleanedSearch = String(query.search).trim().replace(/^#+/, "");
    const searchRegex = { $regex: escapeRegex(cleanedSearch), $options: "i" };
    filter.$or = [
      { name: searchRegex },
      { shortDescription: searchRegex },
      { description: searchRegex },
      { category: searchRegex },
      { subCategory: searchRegex },
      { tags: searchRegex },
    ];
  }

  const minPrice = query.minPrice === "" || query.minPrice === undefined ? null : Number(query.minPrice);
  const maxPrice = query.maxPrice === "" || query.maxPrice === undefined ? null : Number(query.maxPrice);
  if (Number.isFinite(minPrice) || Number.isFinite(maxPrice)) {
    filter.price = {};
    if (Number.isFinite(minPrice)) filter.price.$gte = minPrice;
    if (Number.isFinite(maxPrice)) filter.price.$lte = maxPrice;
  }

  return filter;
}

function normalizeShopProduct(product, { detail = false } = {}) {
  const hasVariants = productHasVariants(product);
  const defaultCombination = hasVariants ? resolveSelectedCombination(product) : null;
  const stockQuantity = hasVariants
    ? resolveVariantStock(product, defaultCombination)
    : availableStockQuantity(product, "quantity");
  const pricing = hasVariants && !detail ? resolveVariantPricing(product, defaultCombination) : null;
  return {
    ...product,
    hasVariants,
    variantGroups: Array.isArray(product.variantGroups) ? product.variantGroups : [],
    variantCombinations: Array.isArray(product.variantCombinations) ? product.variantCombinations : [],
    quantity: product.quantity ?? 1,
    stockQuantity,
    availability: hasVariants && !detail ? resolveVariantAvailability(product, defaultCombination) : product.availability,
    ...(pricing ? { price: pricing.price, mrp: pricing.mrp, discountPercent: null } : {}),
    ...(hasVariants && defaultCombination
      ? {
          defaultVariantCombinationId: defaultCombination.id,
          ...(detail ? {} : { imageUrl: resolveVariantImage(product, defaultCombination) || product.imageUrl }),
        }
      : {}),
    viewCount: Number(product.viewCount || 0),
    sourceType: "shop-product",
    sourceCollection: "shop-products",
    sourceId: String(product._id || ""),
  };
}

function normalizeProjectPart(part, { detail = false } = {}) {
  const originalCategory = part.originalCategory || part.category || "Wiring Products";
  const originalSubCategory = part.originalSubCategory || part.subCategory || "";
  const hasVariants = productHasVariants(part);
  const defaultCombination = hasVariants ? resolveSelectedCombination(part) : null;
  const stockQuantity = hasVariants
    ? resolveVariantStock(part, defaultCombination)
    : availableStockQuantity(part, "stock");
  const pricing = hasVariants && !detail ? resolveVariantPricing(part, defaultCombination) : null;
  return {
    ...part,
    hasVariants,
    variantGroups: Array.isArray(part.variantGroups) ? part.variantGroups : [],
    variantCombinations: Array.isArray(part.variantCombinations) ? part.variantCombinations : [],
    stock: part.stock ?? 1,
    quantity: part.stock ?? 1,
    stockQuantity,
    availability: hasVariants && !detail ? resolveVariantAvailability(part, defaultCombination) : part.availability,
    ...(pricing ? { price: pricing.price, mrp: pricing.mrp, discountPercent: null } : {}),
    ...(hasVariants && defaultCombination
      ? {
          defaultVariantCombinationId: defaultCombination.id,
          ...(detail ? {} : { imageUrl: resolveVariantImage(part, defaultCombination) || part.imageUrl }),
        }
      : {}),
    viewCount: Number(part.viewCount || 0),
    category: SCIENCE_PROJECTS_CATEGORY,
    originalCategory,
    originalSubCategory,
    subCategory: originalSubCategory,
    sourceType: "project-part",
    sourceCollection: "project-parts",
    sourceId: String(part._id || ""),
    specifications: Array.isArray(part.specifications) ? part.specifications : [],
    tags: unique([SCIENCE_PROJECTS_CATEGORY, originalCategory, originalSubCategory, ...(part.tags || [])]),
  };
}

function projectShopProductFields() {
  return {
    name: 1,
    slug: 1,
    shortDescription: 1,
    category: 1,
    originalCategory: { $literal: "" },
    originalSubCategory: { $literal: "" },
    subCategory: { $literal: "" },
    mrp: 1,
    discountPercent: 1,
    price: 1,
    quantity: { $ifNull: ["$quantity", 1] },
    stock: { $ifNull: ["$quantity", 1] },
    stockQuantity: { $ifNull: ["$quantity", 1] },
    availability: 1,
    imageUrl: 1,
    tags: { $ifNull: ["$tags", []] },
    hasVariants: { $ifNull: ["$hasVariants", false] },
    variantGroups: { $ifNull: ["$variantGroups", []] },
    variantCombinations: { $ifNull: ["$variantCombinations", []] },
    isActive: 1,
    showInHeroSlider: 1,
    isTopProduct: 1,
    displayOrder: { $ifNull: ["$displayOrder", 0] },
    viewCount: { $ifNull: ["$viewCount", 0] },
    createdAt: 1,
    sourceType: { $literal: "shop-product" },
    sourceCollection: { $literal: "shop-products" },
    sourceId: { $toString: "$_id" },
  };
}

function projectProjectPartFields() {
  return {
    name: 1,
    slug: 1,
    shortDescription: 1,
    category: { $literal: SCIENCE_PROJECTS_CATEGORY },
    originalCategory: { $ifNull: ["$category", "Wiring Products"] },
    originalSubCategory: { $ifNull: ["$subCategory", ""] },
    subCategory: { $ifNull: ["$subCategory", ""] },
    mrp: 1,
    discountPercent: 1,
    price: 1,
    quantity: { $ifNull: ["$stock", 1] },
    stock: { $ifNull: ["$stock", 1] },
    stockQuantity: { $ifNull: ["$stock", 1] },
    availability: 1,
    imageUrl: 1,
    tags: {
      $setUnion: [
        [SCIENCE_PROJECTS_CATEGORY],
        [{ $ifNull: ["$category", ""] }],
        [{ $ifNull: ["$subCategory", ""] }],
        { $ifNull: ["$tags", []] },
      ],
    },
    hasVariants: { $ifNull: ["$hasVariants", false] },
    variantGroups: { $ifNull: ["$variantGroups", []] },
    variantCombinations: { $ifNull: ["$variantCombinations", []] },
    isActive: 1,
    showInHeroSlider: { $literal: false },
    isTopProduct: 1,
    displayOrder: { $ifNull: ["$displayOrder", 0] },
    viewCount: { $ifNull: ["$viewCount", 0] },
    createdAt: 1,
    sourceType: { $literal: "project-part" },
    sourceCollection: { $literal: "project-parts" },
    sourceId: { $toString: "$_id" },
  };
}

function sortPublicCatalog(a, b) {
  const orderA = Number(a.displayOrder || 0);
  const orderB = Number(b.displayOrder || 0);
  if (orderA !== orderB) return orderA - orderB;
  return String(a.name || "").localeCompare(String(b.name || ""));
}

async function normalizeShopDisplayOrders(targetProduct) {
  if (!targetProduct?._id) return;
  const items = await ShopProduct.find({})
    .select("_id displayOrder name")
    .sort({ displayOrder: 1, name: 1 })
    .lean();
  const targetId = String(targetProduct._id);
  const target = items.find((item) => String(item._id) === targetId);
  if (!target) return;
  const desiredIndex = Math.min(
    items.length - 1,
    Math.max(0, Number(targetProduct.displayOrder || target.displayOrder || items.length) - 1),
  );
  const ordered = items.filter((item) => String(item._id) !== targetId);
  ordered.splice(desiredIndex, 0, target);
  await ShopProduct.bulkWrite(ordered.map((item, index) => ({
    updateOne: {
      filter: { _id: item._id },
      update: { $set: { displayOrder: index + 1 } },
    },
  })));
}

async function searchPublicProducts(query) {
  const page = positiveInt(query.page, 1);
  const limit = Math.min(positiveInt(query.limit, 60), 120);
  const skip = (page - 1) * limit;
  const loadResults = async (searchFilter) => {
    const filters = searchFilter ? { ...query, search: "" } : query;
    const shopFilter = buildPublicShopFilter(filters);
    const projectPartFilter = buildPublicProjectPartFilter(filters);
    const pipeline = [
      { $match: shopFilter ? { ...shopFilter, ...searchFilter } : { _id: { $exists: false } } },
      { $project: projectShopProductFields() },
    ];

    if (projectPartFilter) {
      pipeline.push({
        $unionWith: {
          coll: ProjectPart.collection.name,
          pipeline: [
            { $match: { ...projectPartFilter, ...searchFilter } },
            { $project: projectProjectPartFields() },
          ],
        },
      });
    }

    pipeline.push(
      { $sort: { displayOrder: 1, name: 1, _id: 1 } },
      {
        $facet: {
          items: [
            { $skip: skip },
            { $limit: limit },
          ],
          meta: [
            { $count: "total" },
          ],
          price: [
            { $group: { _id: null, maxPrice: { $max: "$price" } } },
          ],
        },
      },
    );

    const [result] = await ShopProduct.aggregate(pipeline).option({ maxTimeMS: 7000 });
    return {
      items: result?.items || [],
      total: result?.meta?.[0]?.total || 0,
      maxPrice: result?.price?.[0]?.maxPrice || 0,
    };
  };
  const { items: matches, total, maxPrice, searchMode, canAnalyze } = await searchCatalog(query, loadResults);
  const items = matches.map((item) =>
    item.sourceType === "project-part" ? normalizeProjectPart(item) : normalizeShopProduct(item));
  return { items, total, page, pages: Math.ceil(total / limit), maxPrice, searchMode, canAnalyze };
}

exports.searchPublicProducts = searchPublicProducts;
exports.getShopProducts = catchAsync(async (req, res) => {
  const result = await searchPublicProducts(req.query);
  const items = await attachPublicProductRatings(result.items);
  res.set("Cache-Control", req.query.smartSearch === "analyze" && !result.total
    ? "no-store"
    : "public, max-age=120, stale-while-revalidate=600");
  res.json({ success: true, data: { ...result, items: items.map(publicCatalogProduct) } });
});

async function getPublicProductDetail(identifier, sourceType) {
  const query = mongoose.Types.ObjectId.isValid(identifier)
    ? { _id: identifier, isActive: true }
    : { slug: identifier, isActive: true };
  if (sourceType !== "project-part") {
    const product = await ShopProduct.findOne(query).maxTimeMS(5000).lean();
    if (product) return normalizeShopProduct(product, { detail: true });
  }
  if (sourceType === "shop-product") return null;
  const part = await ProjectPart.findOne(query).maxTimeMS(5000).lean();
  return part ? normalizeProjectPart(part, { detail: true }) : null;
}

exports.getPublicProductDetail = getPublicProductDetail;
exports.getShopProductById = catchAsync(async (req, res) => {
  const product = await getPublicProductDetail(req.params.id);
  if (!product) throw new AppError("Shop product not found", 404);
  res.set("Cache-Control", "public, max-age=120, stale-while-revalidate=600");
  res.json({ success: true, data: publicCatalogProduct(product) });
});

async function listTrendingProducts(limit = 6) {
  const imageFilter = { isActive: true, imageUrl: { $exists: true, $nin: ["", null] } };

  const [shopItems, projectPartItems] = await Promise.all([
    ShopProduct.find(imageFilter)
      .select(publicListProductProjection)
      .sort({ viewCount: -1, displayOrder: 1, name: 1 })
      .limit(limit)
      .maxTimeMS(5000)
      .lean(),
    ProjectPart.find(imageFilter)
      .select(publicListProjectPartProjection)
      .sort({ viewCount: -1, displayOrder: 1, name: 1 })
      .limit(limit)
      .maxTimeMS(5000)
      .lean(),
  ]);

  const items = [
    ...shopItems.map((item) => normalizeShopProduct(item)),
    ...projectPartItems.map((item) => normalizeProjectPart(item)),
  ]
    .sort((a, b) => {
      const viewsA = Number(a.viewCount || 0);
      const viewsB = Number(b.viewCount || 0);
      if (viewsB !== viewsA) return viewsB - viewsA;
      const orderA = Number(a.displayOrder || 0);
      const orderB = Number(b.displayOrder || 0);
      if (orderA !== orderB) return orderA - orderB;
      return String(a.name || "").localeCompare(String(b.name || ""));
    })
    .slice(0, limit);

  return attachPublicProductRatings(items);
}

async function listTopProducts(limit = 8) {
  const topFilter = {
    isActive: true,
    isTopProduct: true,
    imageUrl: { $exists: true, $nin: ["", null] },
  };

  const [shopItems, projectPartItems] = await Promise.all([
    ShopProduct.find(topFilter)
      .select(publicListProductProjection)
      .sort({ displayOrder: 1, name: 1 })
      .limit(limit)
      .maxTimeMS(5000)
      .lean(),
    ProjectPart.find(topFilter)
      .select(publicListProjectPartProjection)
      .sort({ displayOrder: 1, name: 1 })
      .limit(limit)
      .maxTimeMS(5000)
      .lean(),
  ]);

  const items = [
    ...shopItems.map((item) => normalizeShopProduct(item)),
    ...projectPartItems.map((item) => normalizeProjectPart(item)),
  ]
    .sort(sortPublicCatalog)
    .slice(0, limit);

  return attachPublicProductRatings(items);
}

exports.listTrendingProducts = listTrendingProducts;
exports.listTopProducts = listTopProducts;
exports.getTrendingProducts = catchAsync(async (req, res) => {
  const items = await listTrendingProducts(Math.min(positiveInt(req.query.limit, 6), 12));
  res.set("Cache-Control", "public, max-age=120, stale-while-revalidate=600");
  res.json({ success: true, data: { items: items.map(publicCatalogProduct) } });
});
exports.getTopProducts = catchAsync(async (req, res) => {
  const items = await listTopProducts(Math.min(positiveInt(req.query.limit, 8), 16));
  res.set("Cache-Control", "public, max-age=120, stale-while-revalidate=600");
  res.json({ success: true, data: { items: items.map(publicCatalogProduct) } });
});

exports.trackProductView = catchAsync(async (req, res) => {
  const identifier = String(req.params.id || "").trim();
  if (!identifier) throw new AppError("Product id is required", 400);

  const query = mongoose.Types.ObjectId.isValid(identifier)
    ? { _id: identifier, isActive: true }
    : { slug: identifier, isActive: true };

  const requestedSource = req.body?.sourceType;
  let updated = requestedSource === "project-part" ? null : await ShopProduct.findOneAndUpdate(
    query,
    { $inc: { viewCount: 1 } },
    { new: true, projection: { _id: 1, slug: 1, viewCount: 1 } },
  ).lean();

  let sourceType = "shop-product";
  if (!updated && requestedSource !== "shop-product") {
    updated = await ProjectPart.findOneAndUpdate(
      query,
      { $inc: { viewCount: 1 } },
      { new: true, projection: { _id: 1, slug: 1, viewCount: 1 } },
    ).lean();
    sourceType = "project-part";
  }

  if (!updated) throw new AppError("Product not found", 404);

  // Preserve the existing lifetime counter even if period tracking is temporarily unavailable.
  void recordProductView({ sourceType, productId: updated._id }).catch((error) => {
    logger.warn("product_analytics.view_tracking_failed", { code: error.code });
  });

  res.set("Cache-Control", "no-store");
  res.json({
    success: true,
    data: {
      id: String(updated._id),
      slug: updated.slug || "",
      sourceType,
      viewCount: Number(updated.viewCount || 0),
    },
  });
});

exports.getShopProductCategories = catchAsync(async (_req, res) => {
  const [categories, hasProjectParts] = await Promise.all([
    ShopProduct.distinct("category", { isActive: true }),
    ProjectPart.exists({ isActive: true }),
  ]);
  const mergedCategories = unique([
    ...categories,
    hasProjectParts ? SCIENCE_PROJECTS_CATEGORY : "",
  ]).sort();
  res.set("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
  res.json({ success: true, data: mergedCategories });
});

// Admin category suggestions must cover the entire collection (including
// hidden products), not just the first page of the product manager.
exports.listAdminShopProductCategories = catchAsync(async (_req, res) => {
  const categories = await ShopProduct.distinct("category");
  const byName = new Map();
  for (const value of categories) {
    const name = typeof value === "string" ? value.trim() : "";
    if (name && !byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), name);
  }
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data: [...byName.values()].sort((a, b) => a.localeCompare(b)) });
});

exports.listShopProducts = catchAsync(async (req, res) => {
  const page = positiveInt(req.query.page, 1);
  const limit = Math.min(positiveInt(req.query.limit, 100), 200);
  const filter = buildFilter(req.query, false);
  const [items, total] = await Promise.all([
    ShopProduct.find(filter)
      .sort({ displayOrder: 1, name: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ShopProduct.countDocuments(filter),
  ]);

  res.json({ success: true, data: { items, total, page, pages: Math.ceil(total / limit) } });
});

const { announceCategory, isNewShopCategory } = require("../services/customerPushService");

exports.createShopProduct = catchAsync(async (req, res) => {
  const gtin = String(req.body.gtin || "").replace(/\s+/g, "");
  if (gtin && !/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(gtin)) {
    throw new AppError("GTIN must contain 8, 12, 13, or 14 digits", 400);
  }
  const pricing = applyPricingFields(req.body);
  const variants = sanitizeProductVariants(req.body);
  const category = req.body.category || "Electronics";
  const newCategory = req.body.isActive !== false && await isNewShopCategory(category);
  const product = await ShopProduct.create({
    ...req.body,
    gtin,
    ...pricing,
    ...variants,
    slug: req.body.slug || slugify(req.body.name),
    category,
    quantity: normalizeStockQuantity(req.body.quantity, 1),
    availability: normalizeAvailability(req.body.availability),
    tags: req.body.tags || [],
    specifications: req.body.specifications || [],
  });
  await normalizeShopDisplayOrders(product);
  if (newCategory) await announceCategory(product);
  if (product.showInHeroSlider) clearSitePayloadCache();
  await enqueueProductSync("shop-product", product).catch((error) => {
    logger.error("meta_catalog.enqueue_failed", { sourceType: "shop-product", productId: product.id, error: error.message });
  });
  res.status(201).json({ success: true, data: product });
});

exports.updateShopProduct = catchAsync(async (req, res) => {
  const existing = await ShopProduct.findById(req.params.id);
  if (!existing) throw new AppError("Shop product not found", 404);
  const pricing = applyPricingFields(req.body);
  const gtin = String(req.body.gtin || "").replace(/\s+/g, "");
  if (gtin && !/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(gtin)) {
    throw new AppError("GTIN must contain 8, 12, 13, or 14 digits", 400);
  }
  const variants = Object.prototype.hasOwnProperty.call(req.body, "hasVariants")
    || Object.prototype.hasOwnProperty.call(req.body, "variantGroups")
    || Object.prototype.hasOwnProperty.call(req.body, "variantCombinations")
    ? sanitizeProductVariants(req.body)
    : {
      hasVariants: existing.hasVariants === true,
      variantGroups: existing.variantGroups || [],
      variantCombinations: existing.variantCombinations || [],
    };
  const payload = {
    ...req.body,
    gtin,
    ...pricing,
    ...variants,
    slug: req.body.slug || slugify(req.body.name),
    sku: String(existing.sku || req.body.sku || `PE-${String(existing._id).slice(-10)}`).trim().toUpperCase(),
    category: req.body.category || "Electronics",
    quantity: normalizeStockQuantity(req.body.quantity, 1),
    tags: req.body.tags || [],
    specifications: req.body.specifications || [],
  };
  if (Object.prototype.hasOwnProperty.call(req.body, "availability")) {
    payload.availability = normalizeAvailability(req.body.availability);
  }
  const changes = clearReplacedImageId(existing, payload);
  const newCategory = (payload.isActive ?? existing.isActive) && await isNewShopCategory(payload.category, existing);
  const product = await withContentImageCleanup(ShopProduct, existing, changes, () => ShopProduct.findByIdAndUpdate(req.params.id, changes, {
    new: true,
    runValidators: true,
  }));
  if (!product) throw new AppError("Shop product not found", 404);
  await normalizeShopDisplayOrders(product);
  if (newCategory) await announceCategory(product);
  await enqueueProductSync("shop-product", product).catch((error) => {
    logger.error("meta_catalog.enqueue_failed", { sourceType: "shop-product", productId: product.id, error: error.message });
  });
  res.json({ success: true, data: product });
});

exports.deleteShopProduct = catchAsync(async (req, res) => {
  const product = await ShopProduct.findById(req.params.id);
  if (!product) throw new AppError("Shop product not found", 404);

  await withContentImageCleanup(ShopProduct, product, null, async () => {
    await enqueueProductDelete("shop-product", product);
    await product.deleteOne();
  });
  res.json({ success: true, message: "Shop product deleted successfully" });
});
