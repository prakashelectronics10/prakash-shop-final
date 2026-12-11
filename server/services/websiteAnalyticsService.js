const crypto = require("crypto");
const WebsiteAnalyticsDaily = require("../models/WebsiteAnalyticsDaily");
const Order = require("../models/Order");
const Booking = require("../models/Booking");

const DAY_MS = 86400000;
const IST_OFFSET = 330 * 60000;
const PERIODS = ["today", "week", "month", "year"];
const SECTIONS = ["home", "products", "product_detail", "wiring", "services", "booking", "pulse_ai", "cart", "checkout", "orders", "gallery", "about", "contact", "offers", "legal"];
const MAX_EVENTS_PER_DAY = 600;
const ID_PATTERN = /^[a-f0-9]{32}$/i;
const dateKey = (date, offset = IST_OFFSET) => new Date(date.getTime() + offset).toISOString().slice(0, 10);

function calendarRange(period, now = new Date(), offset = IST_OFFSET) {
  if (!PERIODS.includes(period)) throw new Error("Invalid analytics period");
  const local = new Date(now.getTime() + offset);
  const start = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  if (period === "week") start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  if (period === "month" || period === "year") start.setUTCDate(1);
  if (period === "year") start.setUTCMonth(0);
  return {
    period,
    start: new Date(start.getTime() - offset),
    end: now,
    fromDay: start.toISOString().slice(0, 10),
    toDay: dateKey(now, offset),
    bucket: period === "year" ? "month" : "day",
  };
}

function analyticsVisitorHash(raw, req) {
  if (typeof raw !== "string" || !ID_PATTERN.test(raw)) return "";
  const headers = req?.headers || {};
  if (headers.dnt === "1" || headers["sec-gpc"] === "1"
    || /bot\b|crawler|spider|headlesschrome|facebookexternalhit|preview|lighthouse/i.test(String(headers["user-agent"] || ""))) return "";
  return crypto.createHash("sha256").update(raw.toLowerCase()).digest("hex");
}

async function recordActivity({ visitorId, eventId, section, type, req, now = new Date(), Model = WebsiteAnalyticsDaily }) {
  const visitorHash = analyticsVisitorHash(visitorId, req);
  if (!visitorHash || typeof eventId !== "string" || !ID_PATTERN.test(eventId)
    || !["view", "chat"].includes(type) || (type === "view" && !SECTIONS.includes(section))) return false;
  const day = dateKey(now);
  const id = `${day}:${visitorHash}`;
  const key = `${type}:${eventId.toLowerCase()}`;
  const filter = { _id: id, eventIds: { $ne: key }, [`eventIds.${MAX_EVENTS_PER_DAY - 1}`]: { $exists: false } };
  const update = {
    $setOnInsert: { visitorHash, day, expiresAt: new Date(now.getTime() + 400 * DAY_MS) },
    $inc: type === "view" ? { views: 1, [`sectionViews.${section}`]: 1 } : { chatMessages: 1 },
    $addToSet: { eventIds: key, ...(type === "view" && { sections: section }) },
  };
  // An upsert racing a duplicate event must never increment twice. A retry
  // without upsert also handles two different first events arriving together.
  try {
    await Model.updateOne(filter, update, { upsert: true, setDefaultsOnInsert: false });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    await Model.updateOne(filter, update, { upsert: false });
  }
  return true;
}

const WEB_BOOKING_SOURCES = ["manual", "service", "cart", "product-detail", null];
function conversionFilters(range) {
  const time = { $gte: range.start, $lte: range.end };
  return {
    orders: { source: { $in: ["website", null] }, paymentStatus: "paid", orderStatus: { $ne: "cancelled" }, paidAt: time },
    bookings: { bookingSource: { $in: WEB_BOOKING_SOURCES }, requestedAt: time },
  };
}

function visitorPipeline(range, orderCollection = Order.collection.name, bookingCollection = Booking.collection.name) {
  const filter = conversionFilters(range);
  const identified = { analyticsVisitorHash: { $type: "string" } };
  const conversion = (criteria, field) => [
    { $match: { ...criteria, ...identified } },
    { $group: { _id: "$analyticsVisitorHash", n: { $sum: 1 } } },
    { $project: { _id: 0, visitorHash: "$_id", views: { $literal: 0 }, chatMessages: { $literal: 0 }, sections: { $literal: [] }, [field]: "$n" } },
  ];
  return [
    { $match: { day: { $gte: range.fromDay, $lte: range.toDay } } },
    { $project: { visitorHash: 1, views: { $ifNull: ["$views", 0] }, chatMessages: { $ifNull: ["$chatMessages", 0] }, sections: { $ifNull: ["$sections", []] } } },
    { $unionWith: { coll: orderCollection, pipeline: conversion(filter.orders, "purchases") } },
    { $unionWith: { coll: bookingCollection, pipeline: conversion(filter.bookings, "bookings") } },
    { $group: { _id: "$visitorHash", views: { $sum: "$views" }, chats: { $sum: "$chatMessages" }, sections: { $push: "$sections" }, purchases: { $sum: "$purchases" }, bookings: { $sum: "$bookings" } } },
    // Do not count a commerce action as a visitor when page tracking was off.
    { $match: { views: { $gt: 0 } } },
    { $set: {
      explored: { $gte: [{ $size: { $reduce: { input: "$sections", initialValue: [], in: { $setUnion: ["$$value", "$$this"] } } } }, 3] },
      bought: { $gt: ["$purchases", 0] }, booked: { $gt: ["$bookings", 0] }, chatted: { $gt: ["$chats", 0] },
    } },
    { $set: { converted: { $or: ["$bought", "$booked"] } } },
    { $group: {
      _id: null, visitors: { $sum: 1 }, views: { $sum: "$views" }, chatMessages: { $sum: "$chats" },
      explored: { $sum: { $cond: ["$explored", 1, 0] } },
      bought: { $sum: { $cond: ["$bought", 1, 0] } },
      booked: { $sum: { $cond: ["$booked", 1, 0] } },
      converted: { $sum: { $cond: ["$converted", 1, 0] } },
      chatted: { $sum: { $cond: ["$chatted", 1, 0] } },
      exploredBought: { $sum: { $cond: [{ $and: ["$explored", "$bought"] }, 1, 0] } },
      exploredBooked: { $sum: { $cond: [{ $and: ["$explored", "$booked"] }, 1, 0] } },
      exploredConverted: { $sum: { $cond: [{ $and: ["$explored", "$converted"] }, 1, 0] } },
    } },
  ];
}

function periodKeys(range) {
  const keys = [];
  const cursor = new Date(`${range.fromDay}T00:00:00Z`);
  const last = new Date(`${range.toDay}T00:00:00Z`);
  while (cursor <= last) {
    keys.push(cursor.toISOString().slice(0, range.bucket === "month" ? 7 : 10));
    if (range.bucket === "month") cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
}

function metricSummary(row = {}) {
  const keys = ["visitors", "views", "chatMessages", "explored", "bought", "booked", "converted", "chatted", "exploredBought", "exploredBooked", "exploredConverted"];
  const metrics = Object.fromEntries(keys.map((key) => [key, Number(row[key] || 0)]));
  const pct = (numerator, denominator) => denominator ? Math.round(10000 * numerator / denominator) / 100 : null;
  return { ...metrics, explorationRate: pct(metrics.explored, metrics.visitors), conversionRate: pct(metrics.converted, metrics.visitors),
    purchaseRate: pct(metrics.bought, metrics.visitors), bookingRate: pct(metrics.booked, metrics.visitors),
    pulseRate: pct(metrics.chatted, metrics.visitors), exploredPurchaseRate: pct(metrics.exploredBought, metrics.explored),
    exploredBookingRate: pct(metrics.exploredBooked, metrics.explored), exploredConversionRate: pct(metrics.exploredConverted, metrics.explored),
    viewsPerVisitor: metrics.visitors ? Math.round(100 * metrics.views / metrics.visitors) / 100 : null };
}

async function websiteReport(period, now = new Date()) {
  const range = calendarRange(period, now);
  const filter = conversionFilters(range);
  const viewMatch = { day: { $gte: range.fromDay, $lte: range.toDay }, views: { $gt: 0 } };
  const bucket = range.bucket === "month" ? { $substrBytes: ["$day", 0, 7] } : "$day";
  const [visitors, trend, sections, first, orders, bookings] = await Promise.all([
    WebsiteAnalyticsDaily.aggregate(visitorPipeline(range)).allowDiskUse(true),
    WebsiteAnalyticsDaily.aggregate([
      { $match: viewMatch }, { $group: { _id: { period: bucket, visitor: "$visitorHash" }, views: { $sum: "$views" } } },
      { $group: { _id: "$_id.period", visitors: { $sum: 1 }, views: { $sum: "$views" } } },
    ]).allowDiskUse(true),
    WebsiteAnalyticsDaily.aggregate([
      { $match: viewMatch }, { $project: { sections: { $objectToArray: { $ifNull: ["$sectionViews", {}] } } } },
      { $unwind: "$sections" }, { $group: { _id: "$sections.k", views: { $sum: "$sections.v" } } }, { $sort: { views: -1 } },
    ]).allowDiskUse(true),
    WebsiteAnalyticsDaily.findOne({ views: { $gt: 0 } }).sort({ day: 1 }).select("day").lean(),
    Order.aggregate([{ $match: filter.orders }, { $group: { _id: null, count: { $sum: 1 }, revenue: { $sum: "$total" }, attributed: { $sum: { $cond: [{ $eq: [{ $type: "$analyticsVisitorHash" }, "string"] }, 1, 0] } } } }]),
    Booking.aggregate([{ $match: filter.bookings }, { $group: { _id: null, count: { $sum: 1 }, attributed: { $sum: { $cond: [{ $eq: [{ $type: "$analyticsVisitorHash" }, "string"] }, 1, 0] } } } }]),
  ]);
  const indexedTrend = new Map(trend.map((item) => [item._id, item]));
  const commerce = orders[0] || {};
  const repairs = bookings[0] || {};
  return {
    range: { ...range, timezone: "Asia/Kolkata" }, coverageStart: first?.day || null, metrics: metricSummary(visitors[0]),
    trend: periodKeys(range).map((key) => ({ key, visitors: indexedTrend.get(key)?.visitors || 0, views: indexedTrend.get(key)?.views || 0, reported: Boolean(first?.day && key >= first.day.slice(0, key.length)) })),
    sections: sections.filter((s) => SECTIONS.includes(s._id)).map((s) => ({ key: s._id, views: s.views })),
    commerce: { paidOrders: commerce.count || 0, revenue: Math.round((commerce.revenue || 0) * 100) / 100, repairBookings: repairs.count || 0, attributedOrders: commerce.attributed || 0, attributedBookings: repairs.attributed || 0 },
  };
}

module.exports = { PERIODS, SECTIONS, calendarRange, dateKey, analyticsVisitorHash, recordActivity, conversionFilters, visitorPipeline, periodKeys, metricSummary, websiteReport };
