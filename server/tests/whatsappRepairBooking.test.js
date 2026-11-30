const test = require("node:test");
const assert = require("node:assert/strict");
const Booking = require("../models/Booking");

test("chat repair booking validates fields, collects photos and alerts admins after confirmation", async (t) => {
  const save = t.mock.method(Booking, "create", async (booking) => booking);
  const notify = t.mock.method(require("../services/bookingNotificationService"), "enqueueBookingNotification", () => {});
  t.mock.method(require("../utils/validateEmail"), "validateEmailDeliverability", async (email) => ({ valid: email.includes("@"), email }));
  t.mock.method(require("../services/whatsappMediaService"), "downloadInboundMedia", async () => ({ inlineData: { data: "aGk=" } }));
  t.mock.method(require("../services/cloudinaryService"), "uploadBuffer", async () => ({ secure_url: "https://img.test/photo", public_id: "photo" }));
  const { handleRepairBooking } = require("../services/whatsappRepairBookingService");
  const conversation = { customerWaId: "919876543210", markModified() {}, async save() {} };
  const customerMessage = "Book repair for my TV. It switches off after five minutes. My email is customer@shop.test. Chitarpur Main Road, 825101.";
  const details = {
    fullName: "Customer",
    customerEmail: "customer@shop.test",
    repairType: "TV",
    address: "Chitarpur Main Road",
    pincode: "825101",
    message: "The TV switches off after five minutes.",
  };
  const extractDetails = async ({ message, recoverHistory }) => {
    if (message === customerMessage) {
      assert.equal(recoverHistory, true);
      return details;
    }
    if (message === "Use test instead for email") return { customerEmail: "test" };
    if (message === "Email is customer@shop.test") return { customerEmail: details.customerEmail };
    if (message === "Use 123 as PIN") return { pincode: "123" };
    if (message === "Correct PIN is 825102") return { pincode: "825102" };
    throw new Error("Unexpected extraction");
  };
  const send = (message, media) => handleRepairBooking({
    account: {}, conversation, customerMessage: message, media, extractDetails,
  });
  assert.equal(await send("repair booking status"), null);
  const summary = await send(customerMessage);
  assert.match(summary, /Repair booking review/);
  assert.match(summary, /Name: Customer/);
  assert.match(summary, /The TV switches off after five minutes/);
  assert.match(summary, /Contact: 9876543210/);
  assert.equal(save.mock.callCount(), 0);
  assert.match(await send("Use test instead for email"), /Bas email address/);
  assert.match(await send("confirm booking"), /Bas email address/);
  assert.equal(save.mock.callCount(), 0);
  assert.match(await send("Email is customer@shop.test"), /review/);
  assert.match(await send("Use 123 as PIN"), /Bas 6-digit PIN code/);
  assert.match(await send("Correct PIN is 825102"), /PIN: 825102/);
  for (let i = 0; i < 8; i++) await send("", { type: "image", id: String(i + 1) });
  assert.match(await send("", { type: "image", id: "9" }), /8 photos/);
  assert.equal(save.mock.callCount(), 0);
  const confirmation = await send("confirm booking");
  assert.match(confirmation, /Booking ID/);
  assert.equal(await send("CONFIRM"), null);
  assert.equal(notify.mock.callCount(), 1);
  const booking = notify.mock.calls[0].arguments[0];
  assert.ok(confirmation.endsWith(booking._id));
  assert.equal(booking.images.length, 8);
  assert.equal(booking.whatsappNumber, "9876543210");
  assert.equal(booking.message, details.message);
  assert.equal(booking.pincode, "825102");
  assert.equal(booking.bookingSource, "whatsapp");
});

test("an existing step draft keeps its details and asks about the issue only once", async () => {
  const { handleRepairBooking } = require("../services/whatsappRepairBookingService");
  const conversation = {
    customerWaId: "919876543210",
    repairDraft: { id: "existing", step: 6, images: [], data: {
      whatsappNumber: "9876543210", phoneNumber: "9876543210", repairType: "TV",
      fullName: "Customer", customerEmail: "customer@shop.test", address: "Main Road", pincode: "825101",
    } },
    markModified() {}, async save() {},
  };
  const send = (customerMessage) => handleRepairBooking({
    account: {}, conversation, customerMessage, extractDetails: async () => ({}),
  });
  assert.match(await send("TV kharab hai"), /exactly kya dikkat/);
  assert.equal(conversation.repairDraft.reviewed, false);
  const reply = await send("Pata nahi");
  assert.match(reply, /Name: Customer/);
  assert.match(reply, /Repair booking review/);
  assert.doesNotMatch(reply, /exactly kya dikkat/);
  assert.equal(conversation.repairDraft.id, "existing");
  assert.equal(conversation.repairDraft.reviewed, true);
});
