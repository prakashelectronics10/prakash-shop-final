const WhatsAppAccount = require("../models/WhatsAppAccount");
const env = require("../config/env");
const { graphRequest } = require("./whatsappCloudApiService");
const { calendarRange, periodKeys } = require("./websiteAnalyticsService");

const cache = new Map();
const inFlight = new Map();
const round = (number) => Math.round(number * 1000000) / 1000000;

function groupAccounts(accounts, fallback = {}) {
  const groups = new Map();
  for (const account of [...accounts, fallback]) {
    const id = String(account?.businessAccountId || "");
    const token = account?.accessToken;
    if (!/^\d+$/.test(id) || typeof token !== "string" || !token) continue;
    if (!groups.has(id)) groups.set(id, []);
    if (!groups.get(id).includes(token)) groups.get(id).push(token);
  }
  return groups;
}

function extractPricing(payload) {
  const result = payload?.pricing_analytics || payload;
  if (!Array.isArray(result?.data)) throw new Error("Pricing analytics not returned");
  const points = [];
  for (const series of result.data) {
    if (!Array.isArray(series?.data_points)) throw new Error("Pricing data is incomplete");
    for (const point of series.data_points) {
      const numeric = (value) => typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : NaN;
      const start = numeric(point.start), cost = numeric(point.cost), volume = numeric(point.volume);
      if (!Number.isFinite(start) || !Number.isFinite(cost) || !Number.isFinite(volume) || volume < 0) {
        throw new Error("Pricing data is incomplete");
      }
      points.push({ start, cost, volume, category: String(point.pricing_category || "OTHER").slice(0, 60) });
    }
  }
  return { points, paging: result.paging };
}

async function fetchAccountPricing(id, token, range, request = graphRequest) {
  const start = Math.floor(range.start.getTime() / 1000);
  const end = Math.floor(range.end.getTime() / 1000);
  const granularity = range.period === "today" ? "HALF_HOUR" : range.bucket === "month" ? "MONTHLY" : "DAILY";
  const base = { businessAccountId: id, accessToken: token, method: "GET", timeoutMs: 9000 };
  const info = await request({ ...base, path: "", query: { fields: "currency" } });
  const currency = String(info?.currency || "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Account currency unavailable");
  const query = { start, end, granularity, metric_types: ["COST", "VOLUME"], dimensions: ["PRICING_CATEGORY"] };
  let page;
  let fieldFallback = false;
  try {
    page = extractPricing(await request({ ...base, path: "pricing_analytics", query }));
  } catch (error) {
    if (![400, 404].includes(error?.status) && !["Pricing analytics not returned", "Pricing data is incomplete"].includes(error?.message)) throw error;
    // Some Graph versions expose pricing as an expanded WABA field instead
    // of the edge. This fallback is still read-only and never estimates rates.
    fieldFallback = true;
    page = extractPricing(await request({ ...base, path: "", query: { fields: `pricing_analytics.start(${start}).end(${end}).granularity(${granularity}).metric_types(${JSON.stringify(query.metric_types)}).dimensions(${JSON.stringify(query.dimensions)})` } }));
  }
  const points = [];
  points.push(...page.points);
  const seen = new Set();
  while (page.paging?.next) {
    const cursor = page.paging?.cursors?.after;
    if (fieldFallback || !cursor || seen.has(cursor) || seen.size >= 20) throw new Error("Pricing pagination incomplete");
    seen.add(cursor);
    // Never follow an arbitrary next URL (which may contain credentials).
    page = extractPricing(await request({ ...base, path: "pricing_analytics", query: { ...query, after: cursor } }));
    points.push(...page.points);
  }
  return { currency, points };
}

function combinePricing(results, range) {
  const byCurrency = new Map();
  const keys = periodKeys(range);
  const valid = new Set(keys);
  for (const result of results) {
    if (!byCurrency.has(result.currency)) byCurrency.set(result.currency, { currency: result.currency, cost: 0, volume: 0, categories: new Map(), trend: new Map() });
    const group = byCurrency.get(result.currency);
    for (const point of result.points) {
      const key = new Date(point.start * 1000).toISOString().slice(0, range.bucket === "month" ? 7 : 10);
      if (!valid.has(key)) continue;
      group.cost += point.cost;
      group.volume += point.volume;
      const category = group.categories.get(point.category) || { category: point.category, cost: 0, volume: 0 };
      category.cost += point.cost; category.volume += point.volume;
      group.categories.set(point.category, category);
      const day = group.trend.get(key) || { key, cost: 0, volume: 0 };
      day.cost += point.cost; day.volume += point.volume;
      group.trend.set(key, day);
    }
  }
  return [...byCurrency.values()].map((group) => ({
    currency: group.currency, cost: round(group.cost), volume: group.volume,
    categories: [...group.categories.values()].map((c) => ({ ...c, cost: round(c.cost) })).sort((a, b) => b.cost - a.cost),
    trend: keys.map((key) => {
      const item = group.trend.get(key);
      return { key, cost: round(item?.cost || 0), volume: item?.volume || 0, reported: Boolean(item) };
    }),
  }));
}

async function spendReport(period, now = new Date()) {
  // Meta pricing buckets are UTC. Do not pretend UTC daily buckets are IST.
  const range = calendarRange(period, now, 0);
  const accounts = await WhatsAppAccount.find({}).select("businessAccountId accessToken isActive").sort({ isActive: -1, updatedAt: -1 }).lean();
  const groups = groupAccounts(accounts, env.whatsapp);
  const cacheKey = `${period}:${range.fromDay}:${range.toDay}:${[...groups.keys()].sort().join(",")}`;
  const saved = cache.get(cacheKey);
  if (saved && Date.now() - saved.time < (saved.data.status === "complete" ? 300000 : 60000)) return saved.data;
  if (inFlight.has(cacheKey)) return inFlight.get(cacheKey);
  const job = (async () => {
    const results = await Promise.all([...groups].map(async ([id, tokens]) => {
      // One WABA may have multiple connected phone numbers. Count its pricing
      // exactly once, trying a second configured token only if necessary.
      for (const token of tokens.slice(0, 2)) {
        try { return await fetchAccountPricing(id, token, range); } catch (_) { /* report missing account below */ }
      }
      return null;
    }));
    const successful = results.filter(Boolean);
    const data = {
      range: { ...range, timezone: "UTC" }, source: "Meta pricing analytics", fetchedAt: new Date(),
      status: !successful.length ? "unavailable" : successful.length < groups.size ? "partial" : "complete",
      accounts: groups.size, reportedAccounts: successful.length,
      currencies: combinePricing(successful, range),
    };
    cache.set(cacheKey, { time: Date.now(), data });
    if (cache.size > 24) cache.delete(cache.keys().next().value);
    return data;
  })();
  inFlight.set(cacheKey, job);
  try { return await job; } finally { inFlight.delete(cacheKey); }
}

module.exports = { groupAccounts, extractPricing, fetchAccountPricing, combinePricing, spendReport };
