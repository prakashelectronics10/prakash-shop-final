const assert = require("node:assert/strict");
const { once } = require("node:events");
const { test } = require("node:test");
const express = require("express");
const Account = require("../models/CustomerAppAccount");
const Booking = require("../models/Booking");
const Session = require("../models/CustomerAppSession");
const router = require("../routes/customerAppRoutes");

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
