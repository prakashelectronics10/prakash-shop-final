const assert = require("node:assert/strict");
const { once } = require("node:events");
const { test } = require("node:test");
const express = require("express");
const Account = require("../models/CustomerAppAccount");
const Booking = require("../models/Booking");
const Session = require("../models/CustomerAppSession");
const router = require("../routes/customerAppRoutes");
const { hashCustomerSecret } = require("../services/customerAppSessionService");
const { sendBookingMessage } = require("../controllers/bookingMessageController");

test("repair history requires a customer session and pages owned bookings without private fields", async (t) => {
  const app = express();
  app.use(router);
  app.use((error, _req, res, _next) => res.sendStatus(error.statusCode || 500));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");

  const account = "507f1f77bcf86cd799439011";
  const phone = "9000000001";
  const rows = Array.from({ length: 21 }, (_, index) => ({
    _id: (100 - index).toString(16).padStart(24, "0"),
    status: "pending",
    repairType: "Fan repair",
    address: "Private address",
  }));
  t.mock.method(Session, "findOne", () => ({ lean: async () => ({ account }) }));
  t.mock.method(Account, "findById", (id) => {
    assert.equal(id, account);
    return { select: () => ({ lean: async () => ({ whatsappNumber: phone }) }) };
  });
  const find = t.mock.method(Booking, "find", (filter) => {
    assert.deepEqual(filter.$or, [
      { customerAppAccount: account },
      {
        customerAppAccount: null,
        customerPushVerifiedWhatsApp: true,
        whatsappNumber: { $in: [phone, `91${phone}`, `+91${phone}`] },
      },
    ]);
    const query = {
      select(fields) {
        assert.equal(fields, "status repairType createdAt updatedAt");
        return this;
      },
      sort(sort) {
        assert.deepEqual(sort, { _id: -1 });
        return this;
      },
      limit(count) {
        assert.equal(count, 21);
        return this;
      },
      async lean() {
        return rows.filter((booking) => !filter._id || booking._id < filter._id.$lt);
      },
    };
    return query;
  });
  const headers = { Authorization: `Bearer ${"t".repeat(43)}` };
  const url = `http://127.0.0.1:${server.address().port}/repair-bookings`;

  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(`${url}?cursor=invalid`, { headers })).status, 400);
  assert.equal(find.mock.callCount(), 0);

  const response = await fetch(url, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const first = (await response.json()).data;
  assert.equal(first.bookings.length, 20);
  assert.deepEqual(first.bookings[0], {
    bookingId: rows[0]._id, status: "pending", repairType: "Fan repair",
  });
  assert.equal(first.nextCursor, rows[19]._id);

  const last = (await (await fetch(`${url}?cursor=${first.nextCursor}`, { headers })).json()).data;
  assert.deepEqual(last.bookings.map(({ bookingId }) => bookingId), [rows[20]._id]);
  assert.equal(last.nextCursor, "");
});

test("only the signed-in owner can read the booking's admin messages", async (t) => {
  const owner = "507f1f77bcf86cd799439011";
  const other = "507f1f77bcf86cd799439012";
  const bookingId = "507f1f77bcf86cd799439013";
  t.mock.method(Session, "findOne", ({ tokenHash }) => ({
    lean: async () => ({ account: tokenHash === hashCustomerSecret("t".repeat(43)) ? owner : other }),
  }));
  t.mock.method(Booking, "findById", (id) => {
    assert.equal(id, bookingId);
    return {
      select(fields) {
        assert.match(fields, /\+customerMessages/);
        return { lean: async () => ({
          _id: bookingId, customerAppAccount: owner, status: "pending", repairType: "AC repair",
          customerMessages: [{ _id: "message-id", body: "A technician will call tomorrow.", createdAt: "2026-12-14", admin: "private" }],
        }) };
      },
    };
  });
  const app = express();
  app.use(router);
  app.use((error, _req, res, _next) => res.sendStatus(error.statusCode || 500));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/repair-bookings/${bookingId}`;
  assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${"u".repeat(43)}` } })).status, 404);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${"t".repeat(43)}` } });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data.messages, [
    { id: "message-id", body: "A technician will call tomorrow.", createdAt: "2026-12-14" },
  ]);
});

test("admin retries do not duplicate a customer message on the same booking", async (t) => {
  const booking = { _id: "507f1f77bcf86cd799439013", customerAppAccount: "account", customerMessages: [] };
  const id = "70789d90-f373-4e94-b10e-d45705a68732";
  t.mock.method(Booking, "findOneAndUpdate", (query, operation) => ({
    select: () => ({ lean: async () => {
      assert.equal(query._id, booking._id);
      assert.equal(query["customerMessages._id"].$ne, id);
      if (booking.customerMessages.length) return null;
      booking.customerMessages.push(operation.$push.customerMessages);
      return booking;
    } }),
  }));
  t.mock.method(Booking, "findById", () => ({ select: () => ({ lean: async () => booking }) }));
  const request = { params: { id: booking._id }, body: { id, body: " Your unit is ready for collection. " } };
  const send = () => new Promise((resolve, reject) => sendBookingMessage(request, {
    set() { return this; },
    json: resolve,
  }, reject));
  const first = await send();
  const retry = await send();
  assert.equal(first.data.messages[0].body, "Your unit is ready for collection.");
  assert.deepEqual(retry, first);
  assert.equal(booking.customerMessages.length, 1);
});
