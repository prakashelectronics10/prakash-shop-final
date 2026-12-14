const test = require("node:test");
const assert = require("node:assert/strict");
const { calendarRange, dateKey, analyticsVisitorHash, recordActivity, conversionFilters, visitorPipeline, periodKeys, metricSummary } = require("../services/websiteAnalyticsService");
const { groupAccounts, extractPricing, fetchAccountPricing, combinePricing } = require("../services/whatsappSpendAnalytics");
const AppAccount = require("../models/CustomerAppAccount");
const { getAppAccounts } = require("../controllers/websiteAnalyticsController");

test("app account reporting provides the complete count and a paged minimal identity view", async (t) => {
  const accounts = Array.from({ length: 26 }, (_, index) => ({
    _id: (100 - index).toString(16).padStart(24, "0"),
    name: "App customer", whatsappNumber: "9000000001", avatar: "profile image", savedAddress: "private address",
  }));
  const filters = [];
  t.mock.method(AppAccount, "countDocuments", async (filter) => {
    assert.deepEqual(filter, {});
    return accounts.length;
  });
  t.mock.method(AppAccount, "find", (filter) => {
    filters.push(filter);
    return {
      select(value) { assert.equal(value, "name whatsappNumber createdAt"); return this; },
      sort(value) { assert.deepEqual(value, { _id: -1 }); return this; },
      limit(value) { assert.equal(value, 26); return this; },
      lean: async () => accounts.filter((account) => !filter._id || account._id < filter._id.$lt),
    };
  });
  const load = (query = {}) => new Promise((resolve, reject) => getAppAccounts({ query }, {
    set(key, value) { assert.equal(key, "Cache-Control"); assert.equal(value, "no-store"); return this; },
    json: resolve,
  }, reject));
  const first = (await load()).data;
  assert.equal(first.total, 26);
  assert.equal(first.items.length, 25);
  assert.equal(first.nextCursor, first.items[24].id);
  assert.deepEqual(Object.keys(first.items[0]), ["id", "name", "whatsappNumber", "createdAt"]);
  const next = (await load({ cursor: first.nextCursor })).data;
  assert.deepEqual(filters[1], { _id: { $lt: first.nextCursor } });
  assert.equal(next.items.length, 1);
  assert.equal(next.nextCursor, "");
  await assert.rejects(load({ cursor: { $ne: null } }), { statusCode: 400 });
});

test("calendar reports use IST midnight and Monday/real month/year boundaries, provider UTC separately", () => {
  const now = new Date("2026-12-10T03:00:00.000Z");
  assert.equal(calendarRange("today", now).start.toISOString(), "2026-12-09T18:30:00.000Z");
  assert.equal(calendarRange("week", now).fromDay, "2026-12-07");
  assert.equal(calendarRange("month", now).fromDay, "2026-12-01");
  assert.equal(calendarRange("year", now).fromDay, "2026-01-01");
  assert.equal(dateKey(new Date("2026-12-09T19:00:00Z")), "2026-12-10");
  assert.equal(calendarRange("today", now, 0).start.toISOString(), "2026-12-10T00:00:00.000Z");
  assert.equal(periodKeys(calendarRange("year", now)).length, 12);
  assert.equal(calendarRange("week", new Date("2027-01-01T12:00:00Z")).fromDay, "2026-12-28");
});

test("privacy opt-out, known bots and malformed browser IDs are excluded, stored identifier is hashed", () => {
  const raw = "a".repeat(32);
  const hash = analyticsVisitorHash(raw);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.notEqual(hash, raw);
  assert.equal(analyticsVisitorHash(raw.toUpperCase()), hash);
  assert.equal(analyticsVisitorHash(raw, { headers: { dnt: "1" } }), "");
  assert.equal(analyticsVisitorHash(raw, { headers: { "sec-gpc": "1" } }), "");
  assert.equal(analyticsVisitorHash(raw, { headers: { "user-agent": "Googlebot" } }), "");
  assert.equal(analyticsVisitorHash("a@b.com"), "");
});

test("page and chat events write bounded anonymous counters, duplicate race retries without upsert", async () => {
  const calls = [];
  const Model = { updateOne: async (...args) => {
    calls.push(args);
    if (calls.length === 1) throw Object.assign(new Error("duplicate"), { code: 11000 });
  } };
  const visitorId = "a".repeat(32), eventId = "b".repeat(32), now = new Date("2026-12-09T19:00:00Z");
  assert.equal(await recordActivity({ visitorId, eventId, section: "products", type: "view", now, Model }), true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0].eventIds.$ne, "view:" + eventId);
  assert.equal(calls[0][0]["eventIds.599"].$exists, false);
  assert.equal(calls[0][1].$setOnInsert.day, "2026-12-10");
  assert.deepEqual(calls[0][1].$inc, { views: 1, "sectionViews.products": 1 });
  assert.equal(calls[1][2].upsert, false);
  await recordActivity({ visitorId, eventId, type: "chat", now, Model });
  assert.deepEqual(calls[2][1].$inc, { chatMessages: 1 });
  assert.equal(await recordActivity({ visitorId, eventId, section: "$private", type: "view", now, Model }), false);
  assert.equal(calls.length, 3);
});

test("funnel rates use the correct denominator and deduplicated outcomes, no division by zero", () => {
  const data = metricSummary({ visitors: 100, views: 240, explored: 40, bought: 15, booked: 10, converted: 20, chatted: 25, exploredBought: 12, exploredBooked: 8, exploredConverted: 16 });
  assert.equal(data.explorationRate, 40);
  assert.equal(data.pulseRate, 25);
  assert.equal(data.conversionRate, 20);
  assert.equal(data.exploredPurchaseRate, 30);
  assert.equal(data.exploredBookingRate, 20);
  assert.equal(data.exploredConversionRate, 40);
  assert.equal(data.viewsPerVisitor, 2.4);
  assert.equal(metricSummary().conversionRate, null);
  assert.equal(metricSummary().exploredBookingRate, null);
});

test("visitor pipeline aggregates genuine paid / booked website records, counts only tracked visitors and three distinct sections", () => {
  const range = calendarRange("month", new Date("2026-12-10T12:00:00Z"));
  const filters = conversionFilters(range);
  assert.equal(filters.orders.paymentStatus, "paid");
  assert.deepEqual(filters.orders.orderStatus, { $ne: "cancelled" });
  assert.ok(filters.orders.paidAt.$gte instanceof Date);
  assert.ok(!filters.bookings.bookingSource.$in.includes("whatsapp"));
  const pipeline = visitorPipeline(range, "orders", "bookings");
  assert.equal(pipeline.filter((stage) => stage.$unionWith).length, 2);
  assert.ok(pipeline.some((stage) => stage.$match?.views?.$gt === 0));
  assert.ok(pipeline.some((stage) => stage.$set?.explored?.$gte?.[1] === 3));
  assert.deepEqual(pipeline.find((stage) => stage.$set?.converted).$set.converted, { $or: ["$bought", "$booked"] });
});

test("WABA accounts deduplicate across phone accounts and preserve alternate credentials", () => {
  const groups = groupAccounts([
    { businessAccountId: "123", accessToken: "a" },
    { businessAccountId: "123", accessToken: "a" },
    { businessAccountId: "123", accessToken: "b" },
    { businessAccountId: "88", accessToken: "c" },
  ], { businessAccountId: "88", accessToken: "c" });
  assert.equal(groups.size, 2);
  assert.deepEqual(groups.get("123"), ["a", "b"]);
});

test("Meta pricing uses provider costs, separate currencies, categories and explicit missing periods", () => {
  const range = calendarRange("week", new Date("2026-12-10T12:00:00Z"), 0);
  const start = Date.parse("2026-12-07T00:00:00Z") / 1000;
  const input = extractPricing({ data: [{ data_points: [
    { start, cost: 1.24, volume: 3, pricing_category: "MARKETING" },
    { start, cost: 0, volume: 5, pricing_category: "SERVICE" },
  ] }] });
  const report = combinePricing([
    { currency: "INR", points: input.points }, { currency: "INR", points: [{ start, cost: 0.31, volume: 2, category: "MARKETING" }] },
    { currency: "USD", points: [{ start, cost: 4, volume: 1, category: "UTILITY" }] },
  ], range);
  assert.equal(report.length, 2);
  assert.equal(report[0].cost, 1.55);
  assert.equal(report[0].volume, 10);
  assert.equal(report[0].categories.find((c) => c.category === "SERVICE").cost, 0);
  assert.equal(report[0].trend[0].reported, true);
  assert.equal(report[0].trend[1].reported, false);
  assert.equal(report[1].cost, 4);
  assert.throws(() => extractPricing({ data: [{ data_points: [{ start, volume: 4 }] }] }), /incomplete/);
  assert.throws(() => extractPricing({ error: {} }), /not returned/);
});

test("provider request reads cost/volume from Graph, follows cursor without exposing token, uses monthly for year", async () => {
  const range = calendarRange("year", new Date("2026-12-10T12:00:00Z"), 0);
  const calls = [];
  const start = Date.parse("2026-01-01T00:00:00Z") / 1000;
  const request = async (params) => {
    calls.push(params);
    if (params.path === "") return { currency: "INR" };
    if (params.query.after) return { data: [{ data_points: [{ start, cost: 2, volume: 3, pricing_category: "UTILITY" }] }] };
    return { data: [{ data_points: [{ start, cost: 4, volume: 5, pricing_category: "MARKETING" }] }], paging: { next: "https://untrusted.example/next", cursors: { after: "cursor" } } };
  };
  const result = await fetchAccountPricing("123", "secret", range, request);
  assert.equal(result.currency, "INR");
  assert.equal(result.points.length, 2);
  assert.equal(calls[1].query.granularity, "MONTHLY");
  assert.deepEqual(calls[1].query.metric_types, ["COST", "VOLUME"]);
  assert.equal(calls[2].query.after, "cursor");
  assert.equal(calls[2].path, "pricing_analytics");
  assert.ok(calls.every((call) => call.method === "GET" && call.businessAccountId === "123"));
});

test("website report fills untracked trend buckets without inventing history and includes separate business record counts", async () => {
  const Daily = require("../models/WebsiteAnalyticsDaily");
  const Order = require("../models/Order");
  const Booking = require("../models/Booking");
  const { websiteReport } = require("../services/websiteAnalyticsService");
  const originals = { daily: Daily.aggregate, first: Daily.findOne, order: Order.aggregate, booking: Booking.aggregate };
  const now = new Date("2026-12-10T08:30:00Z");
  let calls = 0;
  try {
    Daily.aggregate = () => ({ allowDiskUse: async () => [
      [{ visitors: 2, views: 5, explored: 1, bought: 1, converted: 1, exploredBought: 1, exploredConverted: 1 }],
      [{ _id: "2026-12-10", visitors: 2, views: 5 }],
      [{ _id: "home", views: 3 }, { _id: "products", views: 2 }],
    ][calls++] });
    Daily.findOne = () => ({ sort: () => ({ select: () => ({ lean: async () => ({ day: "2026-12-10" }) }) }) });
    Order.aggregate = async () => [{ count: 4, revenue: 1500, attributed: 1 }];
    Booking.aggregate = async () => [{ count: 3, attributed: 0 }];
    const report = await websiteReport("month", now);
    assert.equal(report.metrics.visitors, 2);
    assert.equal(report.metrics.exploredPurchaseRate, 100);
    assert.equal(report.trend[0].reported, false);
    assert.equal(report.trend.at(-1).reported, true);
    assert.equal(report.trend.at(-1).views, 5);
    assert.equal(report.commerce.paidOrders, 4);
    assert.equal(report.commerce.repairBookings, 3);
    assert.equal(report.coverageStart, "2026-12-10");
  } finally { Daily.aggregate = originals.daily; Daily.findOne = originals.first; Order.aggregate = originals.order; Booking.aggregate = originals.booking; }
});

test("expanded Graph field fallback retains report currency and no-data distinction", async () => {
  const range = calendarRange("today", new Date("2026-12-10T12:00:00Z"), 0);
  const request = async ({ path, query }) => {
    if (query.fields === "currency") return { currency: "INR" };
    if (path === "pricing_analytics") {
      assert.equal(query.granularity, "HALF_HOUR");
      throw Object.assign(new Error("unsupported edge"), { status: 400 });
    }
    assert.match(query.fields, /pricing_analytics\.start\(/);
    assert.ok(query.fields.includes('.metric_types(["COST","VOLUME"]).dimensions(["PRICING_CATEGORY"])'));
    return { pricing_analytics: { data: [] } };
  };
  const result = await fetchAccountPricing("123", "secret", range, request);
  const [report] = combinePricing([result], range);
  assert.equal(report.currency, "INR");
  assert.equal(report.trend[0].reported, false);
  assert.equal(report.categories.length, 0);
});


test("malformed pricing edge uses expanded field, permission errors remain unavailable", async () => {
  const range = calendarRange("week", new Date("2026-12-10T12:00:00Z"), 0);
  const request = async ({ path, query }) => {
    if (query.fields === "currency") return { currency: "INR" };
    if (path === "pricing_analytics") return { unexpected: true };
    return { pricing_analytics: { data: [] } };
  };
  assert.deepEqual(await fetchAccountPricing("123", "secret", range, request), { currency: "INR", points: [] });
  await assert.rejects(fetchAccountPricing("123", "secret", range, async ({ path, query }) => {
    if (query.fields === "currency") return { currency: "INR" };
    assert.equal(path, "pricing_analytics");
    throw Object.assign(new Error("Permission denied"), { status: 403 });
  }), /Permission denied/);
});
