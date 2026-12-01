const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const Booking = require("../models/Booking");

test("public booking supports manual and catalogue service requests without customer email or WhatsApp OTP", async (t) => {
  t.mock.method(require("../services/siteService"), "incrementFormSubmission", async () => undefined);
  t.mock.method(require("../services/siteService"), "getSitePayload", async () => ({ products: [
    { slug: "ac repair", title: "AC Repair", categoryName: "Cooling & ventilation" },
    { slug: "retired repair", title: "Retired Repair", isActive: false },
  ] }));
  const bookingNotifications = require("../services/bookingNotificationService");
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
  assert.equal(result.data.service, undefined);
  await new Promise(setImmediate);
  assert.equal(result.data.emailNotification.status, "queued");
  assert.ok(create.mock.calls[0].arguments[0].adminNotificationNextAttemptAt instanceof Date);
  assert.equal(sendConfirmation.mock.callCount(), 1);

  form.delete("repairType");
  form.set("serviceSlug", "ac repair");
  form.set("productName", "Unrelated item");
  form.set("customerEmail", "ignored-legacy@example.com");
  const selectedResponse = await fetch(endpoint, { method: "POST", body: form });
  const selectedResult = await selectedResponse.json();
  assert.equal(selectedResponse.status, 201, selectedResult.message);
  const booking = new Booking(selectedResult.data);
  assert.deepEqual(booking.toObject().service, { slug: "ac repair", title: "AC Repair", category: "Cooling & ventilation" });
  assert.equal(booking.repairType, "AC Repair");
  assert.equal(booking.bookingSource, "service");
  assert.equal(booking.productName, "");
  assert.equal(selectedResult.data.customerEmail, undefined);
  assert.equal(create.mock.calls[1].arguments[0].customerEmail, undefined);
  assert.deepEqual(create.mock.calls[1].arguments[0].service, selectedResult.data.service);
  assert.ok(create.mock.calls[1].arguments[0].adminNotificationNextAttemptAt instanceof Date);

  const email = bookingNotifications.renderAdminBookingEmail({
    booking: { ...selectedResult.data, customerEmail: "ignored-legacy@example.com" },
  });
  assert.match(email.subject, /AC Repair/);
  assert.match(email.text, /Selected service: AC Repair/);
  assert.match(email.html, /Selected service<\/div>\s*<div[^>]*>AC Repair<\/div>/);
  assert.match(email.html, /Cooling &amp; ventilation/);
  assert.doesNotMatch(email.html, /Unrelated item/);
  assert.doesNotMatch(email.html, /Customer Email|ignored-legacy@example\.com/);
  assert.doesNotMatch(email.text, /ignored-legacy@example\.com/);

  form.set("serviceSlug", "retired repair");
  const retiredResponse = await fetch(endpoint, { method: "POST", body: form });
  assert.equal(retiredResponse.status, 400);

  form.delete("serviceSlug");
  form.set("repairType", "Fan repair");
  form.set("whatsappNumber", "1234567890");
  const invalidResponse = await fetch(endpoint, { method: "POST", body: form });
  assert.equal(invalidResponse.status, 400);
  assert.equal(create.mock.callCount(), 2);
});
