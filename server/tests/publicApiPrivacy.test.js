const assert = require("node:assert/strict");
const test = require("node:test");
const env = require("../config/env");
const Order = require("../models/Order");
const { downloadOrderInvoice, getPublicOrder } = require("../controllers/orderController");
const { orderInvoicePath, verifyOrderInvoiceToken } = require("../services/orderInvoiceService");
const publicCatalogProduct = require("../utils/publicCatalogProduct");

test("public tracking returns progress without customer, checkout or invoice fields", async (t) => {
  const order = {
    orderId: "PEEXAMPLE234",
    orderStatus: "delivered",
    paymentStatus: "paid",
    createdAt: new Date("2026-01-01"),
    paidAt: new Date("2026-01-02"),
    statusUpdatedAt: new Date("2026-01-03"),
    customer: { name: "Example customer", address: "Example address" },
    items: [{ name: "Example item" }],
    refund: { status: "not_required", amount: 0 },
  };
  t.mock.method(Order, "findOne", (filter) => {
    assert.equal(filter.orderId, order.orderId);
    return { select: () => ({ lean: async () => order }) };
  });
  const result = await new Promise((resolve, reject) => getPublicOrder({ params: { orderId: order.orderId } },
    { set: (name, value) => assert.deepEqual([name, value], ["Cache-Control", "no-store"]), json: resolve }, reject));
  assert.deepEqual(result.data, {
    orderId: order.orderId,
    orderStatus: order.orderStatus,
    paymentStatus: order.paymentStatus,
    paymentMethod: "online",
    placedAt: order.paidAt,
    statusUpdatedAt: order.statusUpdatedAt,
    refund: { status: "not_required" },
  });
});

test("invoice access expires and rejects a bare or different order ID before any database read", async (t) => {
  const jwtSecret = env.jwtSecret;
  env.jwtSecret = "synthetic-test-secret-for-order-invoices";
  t.after(() => { env.jwtSecret = jwtSecret; });
  const orderId = "PEEXAMPLE234";
  const token = orderInvoicePath(orderId).split("/").at(-1);
  assert.equal(verifyOrderInvoiceToken(orderId, token), true);
  const find = t.mock.method(Order, "findOne", () => assert.fail("Unauthorized invoice accessed the database"));
  const request = (params) => new Promise((resolve, reject) => downloadOrderInvoice({ params },
    { setHeader() {}, send: resolve }, reject));
  await assert.rejects(request({ orderId }), { statusCode: 401 });
  await assert.rejects(request({ orderId: "PEEXAMPLE567", token }), { statusCode: 401 });
  t.mock.method(Date, "now", () => Number(token.split(".")[0]));
  await assert.rejects(request({ orderId, token }), { statusCode: 401 });
  assert.equal(find.mock.callCount(), 0);
});

test("public catalog keeps images, pricing and variants while omitting integration metadata", () => {
  assert.deepEqual(publicCatalogProduct({
    _id: "fixture",
    price: 1499,
    metaCatalog: { error: "integration error" },
    imagePublicId: "storage-id",
    images: [{ url: "/image.webp", alt: "Product", publicId: "storage-id" }],
    variantGroups: [{ id: "colour", options: [{ id: "blue", label: "Blue", imagePublicId: "storage-id" }] }],
    variantCombinations: [{ id: "blue-option", optionIds: ["blue"], stock: 3, imagePublicId: "storage-id" }],
    ratingSummary: { average: 5, total: 1 },
    __v: 2,
  }), {
    _id: "fixture",
    price: 1499,
    images: [{ url: "/image.webp", alt: "Product" }],
    variantGroups: [{ id: "colour", options: [{ id: "blue", label: "Blue" }] }],
    variantCombinations: [{ id: "blue-option", optionIds: ["blue"], stock: 3 }],
    ratingSummary: { average: 5, total: 1 },
  });
});
