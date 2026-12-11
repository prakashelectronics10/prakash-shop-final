const { Types } = require("mongoose");
const ShopProduct = require("../models/ShopProduct");
const ProjectPart = require("../models/ProjectPart");
const ProductAnalyticsDaily = require("../models/ProductAnalyticsDaily");
const Order = require("../models/Order");
const AppError = require("../utils/AppError");
const { availableStockQuantity } = require("../utils/inventory");
const { productHasVariants, resolveVariantStock } = require("../utils/productVariants");
const { resolveProductPricing } = require("../utils/productPricing");
const { attachPublicProductRatings } = require("./productRatingService");
const { calendarRange, dateKey, periodKeys, PERIODS } = require("./websiteAnalyticsService");

const SOURCE_MODELS = { "shop-product": ShopProduct, "project-part": ProjectPart };
const dayMs = 86400000;

async function recordProductView({ sourceType, productId, now = new Date(), Model = ProductAnalyticsDaily }) {
  if (!Object.hasOwn(SOURCE_MODELS, sourceType) || !Types.ObjectId.isValid(productId)) return;
  const day = dateKey(now);
  const _id = `${sourceType}:${String(productId)}:${day}`;
  const update = {
    $setOnInsert: { sourceType, productId, day, expiresAt: new Date(now.getTime() + 400 * dayMs) },
    $inc: { views: 1 },
  };
  try { await Model.updateOne({ _id }, update, { upsert: true, setDefaultsOnInsert: false }); }
  catch (error) {
    if (error?.code !== 11000) throw error;
    await Model.updateOne({ _id }, update, { upsert: false });
  }
}

function orderTotalsStages() {
  // Multiple variants/lines of the same product in a single order are one
  // order but every purchased unit contributes to the revenue and quantity.
  return [
    { $group: { _id: "$_id", units: { $sum: "$items.quantity" },
      revenue: { $sum: "$itemRevenue" }, discount: { $sum: "$itemDiscount" },
      source: { $first: "$source" }, paidAt: { $first: "$paidAt" } } },
    { $group: { _id: null, orders: { $sum: 1 }, units: { $sum: "$units" },
      revenue: { $sum: "$revenue" }, discount: { $sum: "$discount" },
      websiteOrders: { $sum: { $cond: [{ $or: [{ $eq: ["$source", "website"] }, { $eq: [{ $ifNull: ["$source", null] }, null] }] }, 1, 0] } },
      undatedOrders: { $sum: { $cond: [{ $eq: [{ $ifNull: ["$paidAt", null] }, null] }, 1, 0] } } } },
  ];
}

function productOrderPipeline(sourceType, productId, range) {
  const item = { sourceType, productId: new Types.ObjectId(productId) };
  const paidRange = { paidAt: { $gte: range.start, $lte: range.end } };
  const dateFormat = range.bucket === "month" ? "%Y-%m" : "%Y-%m-%d";
  return [
    { $match: { items: { $elemMatch: item }, paymentStatus: "paid",
      orderStatus: { $nin: ["cancelled", "awaiting_payment"] }, "refund.status": { $ne: "processed" } } },
    { $unwind: "$items" },
    { $match: { "items.productId": item.productId, "items.sourceType": sourceType } },
    { $set: {
      itemRevenue: { $max: [0, { $subtract: [{ $ifNull: ["$items.lineTotal", { $multiply: ["$items.unitPrice", "$items.quantity"] }] }, { $ifNull: ["$items.discountAmount", 0] }] }] },
      itemDiscount: { $ifNull: ["$items.discountAmount", 0] },
    } },
    { $facet: {
      lifetime: orderTotalsStages(),
      period: [{ $match: paidRange }, ...orderTotalsStages()],
      trend: [{ $match: paidRange },
        { $group: { _id: { key: { $dateToString: { date: "$paidAt", format: dateFormat, timezone: "Asia/Kolkata" } }, order: "$_id" },
          units: { $sum: "$items.quantity" }, revenue: { $sum: "$itemRevenue" } } },
        { $group: { _id: "$_id.key", orders: { $sum: 1 }, units: { $sum: "$units" }, revenue: { $sum: "$revenue" } } },
      ],
      channels: [{ $match: paidRange },
        { $group: { _id: "$_id", source: { $first: { $ifNull: ["$source", "website"] } }, units: { $sum: "$items.quantity" }, revenue: { $sum: "$itemRevenue" } } },
        { $group: { _id: "$source", orders: { $sum: 1 }, units: { $sum: "$units" }, revenue: { $sum: "$revenue" } } },
        { $sort: { revenue: -1 } },
      ],
      variants: [{ $match: { ...paidRange, "items.variantCombinationId": { $exists: true, $nin: ["", null] } } },
        { $group: { _id: "$items.variantCombinationId", label: { $first: "$items.variantSummary" },
          units: { $sum: "$items.quantity" }, revenue: { $sum: "$itemRevenue" } } },
        { $sort: { units: -1, revenue: -1 } }, { $limit: 8 } ],
    } },
  ];
}

const money = (value) => Math.round((Number(value) || 0) * 100) / 100;
function totals(row = {}) {
  const units = Number(row.units || 0), orders = Number(row.orders || 0), revenue = money(row.revenue);
  return { units, orders, revenue, discount: money(row.discount), websiteOrders: Number(row.websiteOrders || 0),
    undatedOrders: Number(row.undatedOrders || 0), averageUnitPrice: units ? money(revenue / units) : null };
}

function productStockSnapshot(product, sourceType) {
  const combinations = productHasVariants(product) ? product.variantCombinations || [] : null;
  if (combinations) return { units: null, availableVariants: combinations.filter((item) => resolveVariantStock(product, item) > 0).length, totalVariants: combinations.length, availability: product.availability || "" };
  const units = /not available|unavailable/i.test(product.availability || "") ? 0
    : availableStockQuantity(product, sourceType === "project-part" ? "stock" : "quantity");
  return { units, availability: units === 0 ? "Out of Stock" : product.availability || "In Stock" };
}

function buildProductAnalyticsReport({ product, sourceType, range, sales = {}, viewRows = [], coverageStart, rating }) {
  const lifetime = totals(sales.lifetime?.[0]);
  lifetime.views = Math.max(0, Number(product.viewCount || 0));
  const selected = totals(sales.period?.[0]);
  const viewMap = new Map(viewRows.map((row) => [row._id, Number(row.views || 0)]));
  const salesMap = new Map((sales.trend || []).map((row) => [row._id, row]));
  // The first tracking day is partial. Only calculate a period-level rate
  // if the whole selected period is covered by daily view tracking.
  const completeViewCoverage = Boolean(coverageStart && coverageStart < range.fromDay);
  const trackedViews = [...viewMap.values()].reduce((sum, value) => sum + value, 0);
  selected.trackedViews = coverageStart && coverageStart <= range.toDay ? trackedViews : null;
  selected.ordersPer100Views = completeViewCoverage && trackedViews ? money(selected.websiteOrders / trackedViews * 100) : null;
  const trend = periodKeys(range).map((key) => ({
    key, views: coverageStart && key >= coverageStart.slice(0, key.length) ? viewMap.get(key) || 0 : null,
    units: Number(salesMap.get(key)?.units || 0), orders: Number(salesMap.get(key)?.orders || 0),
    revenue: money(salesMap.get(key)?.revenue),
  }));
  const channels = (sales.channels || []).map((row) => ({ channel: ["website", "whatsapp"].includes(row._id) ? row._id : "other",
    orders: row.orders, units: row.units, revenue: money(row.revenue) }));
  const variants = (sales.variants || []).map((row) => ({ id: String(row._id), label: row.label || "Saved variant", units: row.units, revenue: money(row.revenue) }));
  const stock = productStockSnapshot(product, sourceType);
  const insights = [];
  if (stock.units === 0 || (stock.totalVariants > 0 && stock.availableVariants === 0)) insights.push({ type: "warning", text: "This product has no stock available. Restock before promoting it." });
  else if (stock.units != null && stock.units <= 3) insights.push({ type: "warning", text: "Stock is low. Consider replenishing it." });
  if (completeViewCoverage && trackedViews > 0 && selected.orders === 0) insights.push({ type: "info", text: "The product received detail views but no confirmed paid orders in this period. Review its listing, price or availability." });
  if (channels.length && selected.orders > 0) {
    const leading = channels[0];
    insights.push({ type: "success", text: `${leading.channel === "whatsapp" ? "WhatsApp" : leading.channel === "website" ? "Website" : "Other channels"} contributed the most product revenue in this period.` });
  }
  if (variants.length) insights.push({ type: "info", text: `Top-selling option: ${variants[0].label} (${variants[0].units} units).` });
  if (!insights.length) insights.push({ type: "info", text: "More recorded activity will make the product performance insights more useful." });
  return {
    product: { name: product.name, imageUrl: product.imageUrl || "", category: product.category || "", sourceType,
      price: resolveProductPricing(product).price, isActive: product.isActive !== false },
    range: { ...range, timezone: "Asia/Kolkata" }, coverageStart, completeViewCoverage,
    lifetime, selected, trend, channels, variants, stock, rating: rating || null, insights,
  };
}

async function productAnalyticsReport(sourceType, id, period = "month", now = new Date()) {
  const Model = SOURCE_MODELS[sourceType];
  if (!Object.hasOwn(SOURCE_MODELS, sourceType) || !/^[a-f0-9]{24}$/i.test(String(id || "")) || !PERIODS.includes(period)) throw new AppError("Invalid product analytics request", 400);
  const product = await Model.findById(id).lean();
  if (!product) throw new AppError("Product not found", 404);
  const range = calendarRange(period, now);
  const productId = new Types.ObjectId(id);
  const [salesRows, viewRows, firstView, ratedProducts] = await Promise.all([
    Order.aggregate(productOrderPipeline(sourceType, id, range)).allowDiskUse(true).option({ maxTimeMS: 15000 }),
    ProductAnalyticsDaily.aggregate([
      { $match: { sourceType, productId, day: { $gte: range.fromDay, $lte: range.toDay } } },
      { $group: { _id: range.bucket === "month" ? { $substrBytes: ["$day", 0, 7] } : "$day", views: { $sum: "$views" } } },
    ]).option({ maxTimeMS: 5000 }),
    ProductAnalyticsDaily.findOne({}).sort({ day: 1 }).select("day").lean(),
    attachPublicProductRatings([product], { defaultSourceType: sourceType }),
  ]);
  return buildProductAnalyticsReport({ product, sourceType, range, sales: salesRows[0] || {}, viewRows,
    coverageStart: firstView?.day || null, rating: ratedProducts[0]?.ratingSummary });
}

module.exports = { recordProductView, productOrderPipeline, buildProductAnalyticsReport, productAnalyticsReport, productStockSnapshot };
