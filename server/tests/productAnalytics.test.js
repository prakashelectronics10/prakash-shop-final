const test = require("node:test");
const assert = require("node:assert/strict");
const { Types } = require("mongoose");
const { calendarRange } = require("../services/websiteAnalyticsService");
const { recordProductView, productOrderPipeline, buildProductAnalyticsReport } = require("../services/productAnalyticsService");
const id = new Types.ObjectId();
const range = calendarRange("month", new Date("2026-12-11T10:00:00Z"));

test("product aggregation isolates matching source and line items, paid status and confirmation-date period", () => {
  const pipeline = productOrderPipeline("shop-product", id, range);
  assert.equal(pipeline[0].$match.paymentStatus, "paid");
  assert.deepEqual(pipeline[0].$match.items.$elemMatch, { sourceType: "shop-product", productId: id });
  assert.deepEqual(pipeline[2].$match, { "items.productId": id, "items.sourceType": "shop-product" });
  assert.equal(pipeline[3].$set.itemRevenue.$max[1].$subtract[1].$ifNull[0], "$items.discountAmount");
  const facet = pipeline[4].$facet;
  assert.deepEqual(facet.period[0].$match.paidAt, { $gte: range.start, $lte: range.end });
  assert.equal(facet.period[1].$group._id, "$_id");
  assert.equal(facet.period[2].$group.orders.$sum, 1);
});

test("daily product views are atomic and keyed by source, ID and Indian local day", async () => {
  const calls = [];
  const Model = { updateOne: async (...args) => { calls.push(args); if (calls.length === 1) throw Object.assign(new Error("duplicate"), { code: 11000 }); } };
  await recordProductView({ sourceType: "project-part", productId: id, now: new Date("2026-12-10T20:00:00Z"), Model });
  assert.equal(calls[0][0]._id, `project-part:${id}:2026-12-11`);
  assert.equal(calls[0][1].$inc.views, 1);
  assert.equal(calls[1][2].upsert, false);
  await recordProductView({ sourceType: "__proto__", productId: id, Model });
  assert.equal(calls.length, 2);
});

test("report displays real lifetime and period data separately, with unknown historical views", () => {
  const product = { name: "Speaker", price: 100, quantity: 0, viewCount: 1234 };
  const sales = { lifetime: [{ orders: 4, units: 6, revenue: 550, discount: 50, undatedOrders: 1 }],
    period: [{ orders: 2, units: 3, revenue: 280, websiteOrders: 1, discount: 20 }],
    trend: [{ _id: "2026-12-10", units: 3, orders: 2, revenue: 280 }],
    channels: [{ _id: "whatsapp", orders: 1, units: 2, revenue: 190 }] };
  const inputs = { product, sourceType: "shop-product", range, sales, viewRows: [{ _id: "2026-12-10", views: 20 }], rating: { average: 5, total: 2 } };
  const partial = buildProductAnalyticsReport({ ...inputs, coverageStart: "2026-12-10" });
  assert.equal(partial.lifetime.views, 1234);
  assert.equal(partial.lifetime.undatedOrders, 1);
  assert.equal(partial.selected.trackedViews, 20);
  assert.equal(partial.selected.ordersPer100Views, null);
  assert.equal(partial.trend[0].views, null);
  assert.equal(partial.selected.averageUnitPrice, 93.33);
  assert.equal(partial.stock.units, 0);
  assert.ok(partial.insights.some(row => row.type === "warning"));
  const full = buildProductAnalyticsReport({ ...inputs, coverageStart: "2026-11-30" });
  assert.equal(full.selected.ordersPer100Views, 5);
  assert.equal(full.trend[0].views, 0);
  const missing = buildProductAnalyticsReport({ product, sourceType: "shop-product", range });
  assert.equal(missing.selected.trackedViews, null);
  assert.equal(missing.selected.averageUnitPrice, null);
  assert.equal(missing.selected.units, 0);
});
