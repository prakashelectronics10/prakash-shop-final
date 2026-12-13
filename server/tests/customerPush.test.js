const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const express = require("express");
const firebase = require("../services/mobilePushService");
const Event = require("../models/CustomerPushEvent");
const Session = require("../models/CustomerAppSession");
const Installation = require("../models/CustomerPushInstallation");
const Booking = require("../models/Booking");
const push = require("../services/customerPushService");
const registrations = require("../services/customerPushInstallationService");
const { hashCustomerSecret } = require("../services/customerAppSessionService");
const { displayServicePoints, serviceDetailInput } = require("../utils/serviceListPoints");

test("publish events target the public topic; order and repair updates require a verified owner", async (t) => {
  t.mock.method(firebase, "isCustomerFirebaseConfigured", () => true);
  const jobs = new Map();
  t.mock.method(Event, "updateOne", async (match, update) => {
    if (!jobs.has(match._id)) jobs.set(match._id, { ...match, ...update.$setOnInsert });
  });
  const owner = "507f1f77bcf86cd799439011";
  const art = "https://example.com/banner.png";
  await push.announceCategory({ category: "Electronics", imageUrl: art });
  await push.announceCategory({ category: "electronics" });
  await push.announceService({ _id: "hidden", slug: "hidden", isActive: false });
  await push.announceService({ _id: "s1", slug: "ac-repair", title: "AC repair" });
  await push.announceBanner({ _id: "b1", title: "Summer offer", notificationMessage: "See the summer offer.", imageUrl: art, link: "/product/fan" });
  await push.notifyOrder({ orderId: "PE-UNVERIFIED", customer: { whatsappNumber: "9000000001" } }, "shipped");
  await push.notifyOrder({ orderId: "PE-SIGNED", customerAppAccount: owner }, "confirmed");
  await push.notifyOrder({ orderId: "PE-SIGNED", customerAppAccount: owner }, "shipped");
  await push.notifyOrder({ orderId: "PE-SIGNED", customerAppAccount: owner }, "delivered");
  await push.notifyRepair({ _id: "r1", customerAppAccount: owner }, "booked");
  await push.notifyRepair({ _id: "r1", customerAppAccount: owner }, "repaired");
  assert.equal(jobs.size, 8);
  assert.equal(jobs.get("category:electronics").data.category, "Electronics");
  assert.equal(jobs.get("service:s1").data.serviceSlug, "ac-repair");

  const broadcast = push.buildMessage(jobs.get("banner:b1"));
  assert.equal(broadcast.topic, "prakash_announcements");
  assert.equal(broadcast.notification.body, "See the summer offer.");
  assert.equal(broadcast.android.notification.image, art);
  assert.equal(broadcast.data.link, "/product/fan");
  assert.equal(jobs.get("order:PE-SIGNED:shipped").account, owner);
  const individual = push.buildMessage(jobs.get("repair:r1:repaired"), { _id: "device-id", bindingId: "current-binding", token: "registration" });
  assert.equal(individual.topic, undefined);
  assert.equal(individual.notification, undefined);
  assert.equal(individual.android.priority, "HIGH");
  assert.equal(individual.data.bindingId, "current-binding");
  assert.equal(individual.data.bookingId, "r1");
  assert.throws(() => push.buildMessage({ ...jobs.get("repair:r1:repaired"), account: undefined }), /device binding/);
});

test("installation changes use the secret and only a verified session controls account binding", async (t) => {
  const update = t.mock.method(Installation, "updateOne", async () => {});
  let ready;
  t.mock.method(Installation, "createIndexes", () => new Promise((resolve) => { ready = resolve; }));
  const id = "i".repeat(24);
  const secret = "s".repeat(43);
  const token = "fcm:registration-" + "t".repeat(40);
  const bindingId = "b".repeat(24);
  const session = { account: "verified-owner", _id: "verified-session" };
  const binding = registrations.bindInstallation(id, { secret, token, bindingId, account: "other" }, session);
  assert.equal(update.mock.callCount(), 0);
  ready();
  await binding;
  await registrations.bindInstallation(id, { secret }, null);
  await assert.rejects(registrations.unbindInstallation(id, "short"), { statusCode: 400 });
  const [key, change, options] = update.mock.calls[0].arguments;
  assert.deepEqual(key, { _id: id, secretHash: hashCustomerSecret(secret) });
  assert.deepEqual(change.$set, { token, account: session.account, session: session._id, bindingId });
  assert.equal(options.upsert, true);
  assert.equal(update.mock.calls[1].arguments[1].$set, undefined);
  assert.ok(Object.hasOwn(update.mock.calls[1].arguments[1].$unset, "account"));
});

test("delivery skips signed-out or rebound installations and completes the job", async (t) => {
  const event = { _id: "order:PE-SIGNED:shipped", data: { type: "order" }, account: "owner", title: "Shipped", body: "Your order shipped.", lockUntil: new Date(), deliveredBindings: [] };
  const devices = [
    { _id: "live", account: "owner", session: "live-session", token: "valid-token", bindingId: "current" },
    { _id: "logout", account: "owner", session: "revoked-session", token: "old-token", bindingId: "expired" },
    { _id: "rebound", account: "owner", session: "live-session", token: "rebound-token", bindingId: "superseded" },
  ];
  t.mock.method(firebase, "isCustomerFirebaseConfigured", () => true);
  const sender = t.mock.method(firebase, "sendCustomerFirebaseMessage", async () => ({}));
  const update = t.mock.method(Event, "updateOne", async () => {});
  t.mock.method(Event, "findOneAndUpdate", () => ({ lean: async () => event }));
  t.mock.method(Installation, "find", (filter) => {
    assert.equal(filter.account, "owner");
    return { lean: async () => devices };
  });
  t.mock.method(Session, "exists", async (filter) => filter._id === "live-session");
  t.mock.method(Installation, "exists", async (filter) => filter._id === "live");
  await push.drainCustomerPush();
  assert.equal(sender.mock.callCount(), 1);
  assert.equal(sender.mock.calls[0].arguments[0].token, "valid-token");
  assert.equal(update.mock.calls.at(-1).arguments[1].$unset.nextAttemptAt, "");
});

test("legacy marked service fragments rejoin while new lines retain their punctuation", () => {
  assert.deepEqual(displayServicePoints([
    "1. Inspect brushes", "blades", "and jars", "2. Test the motor",
  ]), ["Inspect brushes, blades, and jars", "Test the motor"]);
  assert.deepEqual(serviceDetailInput({ steps: "Inspect the motor, wiring, and fan\nThen test the speed" }).steps,
    ["Inspect the motor, wiring, and fan", "Then test the speed"]);
});

test("repair notification destination returns only owner fields", async (t) => {
  const router = require("../routes/customerAppRoutes");
  const app = express();
  app.use(express.json(), router);
  app.use((error, _req, res, _next) => res.sendStatus(error.statusCode || 500));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const id = "507f1f77bcf86cd799439011";
  const date = new Date("2026-12-13T12:00:00Z");
  let owner = "one";
  t.mock.method(Session, "findOne", () => ({ lean: async () => ({ account: owner }) }));
  t.mock.method(Booking, "findById", () => ({ select: () => ({ lean: async () => ({
    _id: id, customerAppAccount: "one", status: "repaired", repairType: "AC repair",
    createdAt: date, updatedAt: date, address: "must not be returned",
  }) }) }));
  const url = `http://127.0.0.1:${server.address().port}/repair-bookings/${id}`;
  const headers = { Authorization: `Bearer ${"t".repeat(43)}` };
  assert.equal((await fetch(url)).status, 401);
  const response = await fetch(url, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual((await response.json()).data, {
    bookingId: id, status: "repaired", repairType: "AC repair",
    createdAt: date.toISOString(), updatedAt: date.toISOString(),
  });
  owner = "other";
  assert.equal((await fetch(url, { headers })).status, 404);
});
