const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const Booking = require("../models/Booking");

test("the public repair booking route accepts a valid multipart form without WhatsApp OTP", async (t) => {
  t.mock.method(require("../utils/validateEmail"), "validateEmailDeliverability", async (email) => ({ valid: true, email }));
  t.mock.method(require("../services/siteService"), "incrementFormSubmission", async () => undefined);
  const notify = t.mock.method(require("../services/bookingNotificationService"), "enqueueBookingNotification", () => {});
  const sendConfirmation = t.mock.method(require("../services/whatsappTransactionalService"), "sendBookingConfirmationWhatsApp", async () => ({ ok: true }));
  const create = t.mock.method(Booking, "create", async (fields) => ({ ...fields, _id: "test-booking" }));
  const { publicRouter } = require("../routes/publicRoutes");
  const app = express();
  app.use("/api/public", publicRouter);
  app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const form = new FormData();
  for (const [name, value] of Object.entries({
    fullName: "Test customer",
    customerEmail: "customer@example.com",
    phoneNumber: "9876543210",
    whatsappNumber: "9876543210",
    address: "Test address",
    pincode: "825101",
    repairType: "Fan repair",
  })) {
    form.set(name, value);
  }

  const endpoint = `http://127.0.0.1:${server.address().port}/api/public/bookings`;
  const response = await fetch(endpoint, { method: "POST", body: form });
  const result = await response.json();
  assert.equal(response.status, 201, result.message);
  assert.equal(result.data.whatsappNumber, "9876543210");
  assert.equal(result.data.repairType, "Fan repair");
  await new Promise(setImmediate);
  assert.equal(notify.mock.callCount(), 1);
  assert.equal(sendConfirmation.mock.callCount(), 1);

  form.set("whatsappNumber", "1234567890");
  const invalidResponse = await fetch(endpoint, { method: "POST", body: form });
  assert.equal(invalidResponse.status, 400);
  assert.equal(create.mock.callCount(), 1);
});
