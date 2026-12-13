const ProjectPart = require("../models/ProjectPart");
const mongoose = require("mongoose");
const AppError = require("../utils/AppError");
const catchAsync = require("../utils/asyncHandler");
const { normalizeStockQuantity } = require("../utils/inventory");
const { applyPricingFields } = require("../utils/productPricing");
const { withContentImageCleanup, clearReplacedImageId } = require("../services/contentImageCleanupService");
const { enqueueProductDelete, enqueueProductSync } = require("../services/metaCatalogService");
const { searchCatalog } = require("../services/catalogSearch");
const publicCatalogProduct = require("../utils/publicCatalogProduct");
const { attachPublicProductRatings } = require("../services/productRatingService");
const { WIRING_CATEGORY, announceCategory, isNewShopCategory } = require("../services/customerPushService");
const { logger } = require("../utils/logger");
const {
  sanitizeProductVariants,
} = require("../utils/productVariants");

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeAvailability(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "low stock") return "Low Stock";
  if (normalized === "not available" || normalized === "out of stock" || normalized === "unavailable") return "Not Available";
  return "In Stock";
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function normalizeDisplayOrders(targetPart) {
  if (!targetPart?._id) return;
  const items = await ProjectPart.find({})
    .select("_id displayOrder name")
    .sort({ displayOrder: 1, name: 1 })
    .lean();
  const targetId = String(targetPart._id);
  const target = items.find((item) => String(item._id) === targetId);
  if (!target) return;
  const desiredIndex = Math.min(
    items.length - 1,
    Math.max(0, Number(targetPart.displayOrder || target.displayOrder || items.length) - 1),
  );
  const ordered = items.filter((item) => String(item._id) !== targetId);
  ordered.splice(desiredIndex, 0, target);
  await ProjectPart.bulkWrite(ordered.map((item, index) => ({
    updateOne: {
      filter: { _id: item._id },
      update: { $set: { displayOrder: index + 1 } },
    },
  })));
}

// Public API - Get all project parts
exports.getProjectParts = catchAsync(async (req, res) => {
  const { category, subCategory, search, sort = "displayOrder" } = req.query;
  const limit = Math.min(positiveInt(req.query.limit, 50), 200);
  const page = positiveInt(req.query.page, 1);
  const sortField = ["displayOrder", "name", "createdAt", "price"].includes(sort) ? sort : "displayOrder";

  const query = { isActive: true };

  if (typeof category === "string" && category) {
    query.category = category;
  }

  if (typeof subCategory === "string" && subCategory) {
    query.subCategory = subCategory;
  }

  const exactFilter = {};
  if (search) {
    const cleanedSearch = String(search).trim().replace(/^#+/, "");
    const searchRegex = { $regex: escapeRegex(cleanedSearch), $options: "i" };
    exactFilter.$or = [
      { name: searchRegex },
      { shortDescription: searchRegex },
      { description: searchRegex },
      { category: searchRegex },
      { subCategory: searchRegex },
      { tags: searchRegex },
    ];
  }

  const { items, total, maxPrice, searchMode, canAnalyze } = await searchCatalog(req.query, async (searchFilter = exactFilter) => {
    const filter = { ...query, ...searchFilter };
    const [items, total, priceStats] = await Promise.all([
      ProjectPart.find(filter)
        .select("name slug shortDescription category subCategory mrp discountPercent price stock availability imageUrl tags hasVariants isActive isFeatured isTopProduct displayOrder viewCount createdAt")
        .sort({ [sortField]: 1, displayOrder: 1, name: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .maxTimeMS(5000)
        .lean(),
      ProjectPart.countDocuments(filter).maxTimeMS(5000),
      ProjectPart.aggregate([
        { $match: filter },
        { $group: { _id: null, maxPrice: { $max: "$price" } } },
      ]).option({ maxTimeMS: 5000 }),
    ]);
    return { items, total, maxPrice: priceStats[0]?.maxPrice || 0 };
  });

  res.set("Cache-Control", req.query.smartSearch === "analyze" && !total
    ? "no-store"
    : "public, max-age=120, stale-while-revalidate=600");
  res.json({
    success: true,
    data: {
      items: await attachPublicProductRatings(items, { defaultSourceType: "project-part" }),
      total,
      page,
      pages: Math.ceil(total / limit),
      maxPrice,
      searchMode,
      canAnalyze,
    },
  });
});

// Public API - Get single project part by slug
exports.getProjectPartBySlug = catchAsync(async (req, res) => {
  const identifier = req.params.slug;
  const query = mongoose.Types.ObjectId.isValid(identifier)
    ? { _id: identifier, isActive: true }
    : { slug: identifier, isActive: true };
  const part = await ProjectPart.findOne(query).maxTimeMS(5000).lean();

  if (!part) {
    throw new AppError("Project part not found", 404);
  }

  res.set("Cache-Control", "public, max-age=120, stale-while-revalidate=600");
  res.json({
    success: true,
    data: publicCatalogProduct(part),
  });
});

// Admin API - List all project parts
exports.listProjectParts = catchAsync(async (req, res) => {
  const { search = "", category = "", subCategory = "" } = req.query;
  const limit = Math.min(positiveInt(req.query.limit, 100), 200);
  const page = positiveInt(req.query.page, 1);

  const query = {};

  if (search) {
    query.$or = [
      { name: { $regex: search, $options: "i" } },
      { description: { $regex: search, $options: "i" } },
      { category: { $regex: search, $options: "i" } },
      { subCategory: { $regex: search, $options: "i" } },
    ];
  }

  if (category) {
    query.category = category;
  }

  if (subCategory) {
    query.subCategory = subCategory;
  }

  const parts = await ProjectPart.find(query)
    .sort({ displayOrder: 1, name: 1 })
    .limit(limit)
    .skip((page - 1) * limit)
    .lean();

  const total = await ProjectPart.countDocuments(query);

  res.json({
    success: true,
    data: {
      items: parts,
      total,
      page,
      pages: Math.ceil(total / limit),
    },
  });
});

// Admin API - Create project part
exports.createProjectPart = catchAsync(async (req, res) => {
  const {
    name,
    slug,
    description,
    shortDescription,
    category,
    subCategory,
    stock,
    availability,
    imageUrl,
    imagePublicId,
    tags,
    isActive,
    isFeatured,
    isTopProduct,
    displayOrder,
  } = req.body;
  const gtin = String(req.body.gtin || "").replace(/\s+/g, "");
  if (gtin && !/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(gtin)) {
    throw new AppError("GTIN must contain 8, 12, 13, or 14 digits", 400);
  }
  const pricing = applyPricingFields(req.body);
  const variants = sanitizeProductVariants(req.body);
  const newCategory = isActive !== false && await isNewShopCategory(WIRING_CATEGORY);

  const part = await ProjectPart.create({
    name,
    slug,
    description,
    shortDescription,
    category: category || "Wiring Products",
    subCategory: String(subCategory || "").trim(),
    ...pricing,
    ...variants,
    stock: normalizeStockQuantity(stock, 1),
    availability: normalizeAvailability(availability),
    imageUrl: imageUrl || "",
    imagePublicId: imagePublicId || "",
    tags: tags || [],
    images: req.body.images || [],
    specifications: req.body.specifications || [],
    sku: req.body.sku || undefined,
    brand: req.body.brand || subCategory || "",
    gtin,
    mpn: req.body.mpn || "",
    manufacturer: req.body.manufacturer || "",
    modelNumber: req.body.modelNumber || "",
    condition: req.body.condition || "new",
    productType: req.body.productType || "",
    googleProductCategory: req.body.googleProductCategory || "",
    warranty: req.body.warranty || "",
    weight: req.body.weight || undefined,
    dimensions: req.body.dimensions || undefined,
    shipping: req.body.shipping || undefined,
    seoTitle: req.body.seoTitle || "",
    seoDescription: req.body.seoDescription || "",
    isActive: isActive !== false,
    isFeatured: isFeatured || false,
    isTopProduct: Boolean(isTopProduct),
    displayOrder: displayOrder || 0,
  });
  await normalizeDisplayOrders(part);
  if (newCategory) await announceCategory({ category: WIRING_CATEGORY, imageUrl: part.imageUrl, isActive: part.isActive });
  await enqueueProductSync("project-part", part).catch((error) => {
    logger.error("meta_catalog.enqueue_failed", { sourceType: "project-part", productId: part.id, error: error.message });
  });

  res.status(201).json({
    success: true,
    data: part,
  });
});

// Admin API - Update project part
exports.updateProjectPart = catchAsync(async (req, res) => {
  const { id } = req.params;
  const existing = await ProjectPart.findById(id);
  if (!existing) throw new AppError("Project part not found", 404);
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
  const updateData = {
    ...req.body,
    gtin,
    sku: String(existing.sku || req.body.sku || `PE-WA-${String(existing._id).slice(-8)}`).trim().toUpperCase(),
    ...pricing,
    ...variants,
    stock: normalizeStockQuantity(req.body.stock ?? req.body.quantity, 1),
  };
  if (Object.prototype.hasOwnProperty.call(req.body, "availability")) {
    updateData.availability = normalizeAvailability(req.body.availability);
  }
  if (Object.prototype.hasOwnProperty.call(req.body, "subCategory")) {
    updateData.subCategory = String(req.body.subCategory || "").trim();
  }
  if (Object.prototype.hasOwnProperty.call(req.body, "category")) {
    updateData.category = String(req.body.category || "").trim() || "Wiring Products";
  }

  const changes = clearReplacedImageId(existing, updateData);
  const newCategory = existing.isActive === false && updateData.isActive === true && await isNewShopCategory(WIRING_CATEGORY);
  const part = await withContentImageCleanup(ProjectPart, existing, changes, () => ProjectPart.findByIdAndUpdate(id, changes, {
    new: true,
    runValidators: true,
  }));

  if (!part) {
    throw new AppError("Project part not found", 404);
  }
  await normalizeDisplayOrders(part);
  if (newCategory) await announceCategory({ category: WIRING_CATEGORY, imageUrl: part.imageUrl, isActive: part.isActive });
  await enqueueProductSync("project-part", part).catch((error) => {
    logger.error("meta_catalog.enqueue_failed", { sourceType: "project-part", productId: part.id, error: error.message });
  });

  res.json({
    success: true,
    data: part,
  });
});

// Admin API - Delete project part
exports.deleteProjectPart = catchAsync(async (req, res) => {
  const { id } = req.params;

  const part = await ProjectPart.findById(id);

  if (!part) {
    throw new AppError("Project part not found", 404);
  }

  await withContentImageCleanup(ProjectPart, part, null, async () => {
    await enqueueProductDelete("project-part", part);
    await part.deleteOne();
  });

  res.json({
    success: true,
    message: "Project part deleted successfully",
  });
});

// Get categories for project parts / wiring accessories
exports.getProjectPartCategories = catchAsync(async (req, res) => {
  const categories = (await ProjectPart.distinct("category", { isActive: true }))
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));

  res.set("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
  res.json({
    success: true,
    data: categories,
  });
});

// Get sub-categories (brands) optionally filtered by category
exports.getProjectPartSubCategories = catchAsync(async (req, res) => {
  const category = String(req.query.category || "").trim();
  const match = { isActive: true, subCategory: { $nin: [null, ""] } };
  if (category) match.category = category;

  const subCategories = (await ProjectPart.distinct("subCategory", match))
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));

  res.set("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
  res.json({
    success: true,
    data: subCategories,
  });
});

// Taxonomy for admin/public filters: categories + brands grouped by category
exports.getProjectPartTaxonomy = catchAsync(async (req, res) => {
  const parts = await ProjectPart.find({ isActive: true })
    .select("category subCategory")
    .lean()
    .maxTimeMS(5000);

  const categorySet = new Set();
  const allSubCategories = new Set();
  const byCategory = {};

  parts.forEach((part) => {
    const category = String(part.category || "").trim();
    const subCategory = String(part.subCategory || "").trim();
    if (category) categorySet.add(category);
    if (!category) return;
    if (!byCategory[category]) byCategory[category] = new Set();
    if (subCategory) {
      byCategory[category].add(subCategory);
      allSubCategories.add(subCategory);
    }
  });

  const categories = [...categorySet].sort((a, b) => a.localeCompare(b));
  const subCategoriesByCategory = Object.fromEntries(
    categories.map((category) => [
      category,
      [...(byCategory[category] || [])].sort((a, b) => a.localeCompare(b)),
    ]),
  );

  res.set("Cache-Control", "public, max-age=120, stale-while-revalidate=600");
  res.json({
    success: true,
    data: {
      categories,
      subCategories: [...allSubCategories].sort((a, b) => a.localeCompare(b)),
      subCategoriesByCategory,
    },
  });
});
