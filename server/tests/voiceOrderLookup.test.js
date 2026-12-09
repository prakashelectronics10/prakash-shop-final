const assert = require("node:assert/strict");
const test = require("node:test");
const { createVoiceTools, createConfirmation } = require("../services/whatsappVoiceTools");
const { voiceInstructions } = require("../services/whatsappVoiceAudio");

const caller = "919000000001";
const first = "PEABCD234567";
const second = "PEZZZZ234567";
const foreign = "PEXABC234567";
const outsideDay = "PEYABC234567";
const order = (orderId, whatsappNumber, createdAt, paidAt) => ({
  orderId, createdAt: new Date(createdAt), paidAt: paidAt ? new Date(paidAt) : null,
  orderStatus: "out_for_delivery", paymentStatus: "paid", paymentMethod: "online", total: 849,
  statusUpdatedAt: new Date("2026-11-30T08:45:00Z"), customer: { whatsappNumber, phone: "9000000003",
    name: orderId === foreign ? "Private third party" : "Test Customer", address: "Test delivery address", pincode: "825101" },
  items: [{ productName: "Bluetooth Speaker", quantity: 1, lineTotal: 849 }],
});
const records = [
  order(first, "9000000001", "2026-11-28T18:30:00Z"),
  order(second, "+919000000001", "2026-11-28T17:00:00Z", "2026-11-29T18:29:59Z"),
  order(foreign, "9000000002", "2026-11-29T00:15:00Z"),
  order(outsideDay, caller, "2026-11-29T18:30:00Z"),
];

test("voice lists by the India calendar day, waits for a selection, and rechecks WhatsApp ownership for details", async (t) => {
  let active = true;
  let projected;
  const Order = {
    aggregate(pipeline) {
      const [{ $match: filter }, { $project }, { $facet }] = pipeline;
      assert.deepEqual(filter["customer.whatsappNumber"].$in, ["9000000001", "919000000001", "+919000000001"]);
      const range = filter.$or[0].paidAt;
      assert.equal(range.$gte.toISOString(), "2026-11-28T18:30:00.000Z");
      assert.equal(range.$lt.toISOString(), "2026-11-29T18:30:00.000Z");
      assert.equal(filter.$or[1].paidAt, null);
      assert.equal($project["customer.phone"], undefined);
      const eligible = records.filter((row) => filter["customer.whatsappNumber"].$in.includes(row.customer.whatsappNumber)
        && (row.paidAt || row.createdAt) >= range.$gte && (row.paidAt || row.createdAt) < range.$lt)
        .sort((a, b) => (b.paidAt || b.createdAt) - (a.paidAt || a.createdAt));
      const offset = $facet.orders.find((step) => "$skip" in step).$skip;
      return { option: async () => [{ orders: eligible.slice(offset, offset + 5), count: [{ total: eligible.length }] }] };
    },
    findOne(filter) {
      assert.equal(Object.hasOwn(filter, "customer.phone"), false);
      const matching = records.filter((row) => filter["customer.whatsappNumber"].$in.includes(row.customer.whatsappNumber)
        && (!filter.orderId || row.orderId === filter.orderId));
      const query = {
        select(fields) { projected = fields; return this; }, maxTimeMS() { return this; },
        sort() { matching.sort((a, b) => b.createdAt - a.createdAt); return this; }, lean: async () => matching[0],
      };
      return query;
    },
  };
  const list = t.mock.method(Order, "aggregate");
  const load = t.mock.method(Order, "findOne");
  const tools = createVoiceTools({ call: { _id: "voice-a", phone: caller }, consent: createConfirmation(), services: {
    Order, Call: { exists: async (filter) => filter._id === "voice-a" && filter.state === "active" && active },
  } });
  assert.equal((await tools.track_order.execute({ choice: 1 })).status, "selection_required");
  assert.equal(load.mock.callCount(), 0);
  assert.equal((await tools.list_orders_by_date.execute({ date: "2026-02-30" })).status, "invalid_date");
  assert.equal(list.mock.callCount(), 0);
  assert.equal((await tools.list_orders_by_date.execute({ date: "2026-11-29", whatsappNumber: "9000000002" })).status, "invalid_details");
  const result = await tools.list_orders_by_date.execute({ date: "2026-11-29" });
  assert.equal(result.total, 2);
  assert.deepEqual(result.orders.map((entry) => entry.reference), [second, first]);
  assert.doesNotMatch(JSON.stringify(result), /delivery address|person|900000000/);
  const status = await tools.track_order.execute({ choice: 1 });
  assert.equal(status.reference, second);
  assert.equal(status.status, "out_for_delivery");
  assert.equal(status.delivery, undefined);
  assert.doesNotMatch(projected, /customer|items\./);
  const details = await tools.track_order.execute({ choice: 2, view: "all" });
  assert.equal(details.delivery.pincode, "825101");
  assert.equal(details.items[0].productName, "Bluetooth Speaker");
  assert.doesNotMatch(JSON.stringify(details), /9000000003/);
  assert.deepEqual(await tools.track_order.execute({ reference: foreign, view: "all" }), { status: "not_found_for_this_caller" });
  assert.equal((await tools.get_my_delivery_details.execute({})).reference, outsideDay);
  assert.equal((await tools.get_my_delivery_details.execute({})).verifiedWhatsAppNumber, `+${caller}`);
  active = false;
  assert.equal((await tools.track_order.execute({ choice: 1, view: "all" })).status, "unavailable");
  const unknown = createVoiceTools({ call: { _id: "voice-b", caller: "scoped-id" }, consent: createConfirmation(), services: { Order } });
  assert.equal((await unknown.list_orders_by_date.execute({ date: "2026-11-29" })).status, "verified_number_required");
  assert.equal((await unknown.get_my_delivery_details.execute({})).status, "verified_number_required");
});

test("voice instructions ask for a date and a specific order and use live storefront sections", () => {
  const prompt = voiceInstructions({ languages: ["hi", "hinglish", "en"] }, "Store guidance",
    { checkout: { delivery: { address: "Test Road", pincode: "834001" } } });
  assert.match(prompt, /first ask which date/);
  assert.match(prompt, /Ask which one they want/);
  assert.match(prompt, /sole identity for private order data/);
  assert.match(prompt, /Shop Highlights, Recent Updates/);
  assert.match(prompt, /Store guidance/);
  assert.match(prompt, /Ask only for missing/);
  assert.match(prompt, /"address":"Test Road","pincode":"834001"/);
});

test("default date is payment-confirmed date, while explicit creation and paid searches are independent", async () => {
  const { listCallerOrders, readCallerOrder } = require("../services/voiceOrderLookupService");
  const row = order(second, caller, "2026-11-28T17:00:00Z", "2026-11-29T18:29:59Z");
  const db = { aggregate: pipeline => ({ option: async () => {
    const filter = pipeline[0].$match;
    const between = (value, bounds) => value >= bounds.$gte && value < bounds.$lt;
    const found = filter.createdAt ? between(row.createdAt, filter.createdAt) : between(row.paidAt, filter.paidAt || filter.$or[0].paidAt);
    return [{ orders: found ? [row] : [], count: [{ total: found ? 1 : 0 }] }];
  } }), findOne: () => ({ select() { return this; }, maxTimeMS() { return this; }, lean: async () => row }) };
  const byDefault = await listCallerOrders(db, {}, "2026-11-29", 1);
  assert.equal(byDefault.total, 1);
  assert.notEqual(byDefault.orders[0].createdAtIndia, byDefault.orders[0].paymentCompletedAtIndia);
  assert.equal(byDefault.orders[0].placedAtIndia, byDefault.orders[0].paymentCompletedAtIndia);
  assert.equal((await listCallerOrders(db, {}, "2026-11-28", 1, "created")).total, 1);
  assert.equal((await listCallerOrders(db, {}, "2026-11-28", 1, "paid")).total, 0);
  const details = await readCallerOrder(db, {}, second, "status", 1);
  assert.equal(details.placedAtIndia, details.paymentCompletedAtIndia);
  assert.notEqual(details.createdAtIndia, details.paymentCompletedAtIndia);
});
