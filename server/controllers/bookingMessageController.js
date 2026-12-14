const { z } = require("zod");
const Booking = require("../models/Booking");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { bookingCustomerMessages, customerCanViewMessages } = require("../utils/bookingCustomerMessages");

const validId = /^[a-f0-9]{24}$/i;
const messageInput = z.object({
  id: z.string().uuid(),
  body: z.string().trim().min(1, "Enter a message.").max(1000),
}).strict();
const detailFields = "customerAppAccount customerPushVerifiedWhatsApp +customerMessages";

function requestedBookingId(req) {
  if (!validId.test(req.params.id)) throw new AppError("Booking not found", 404);
  return req.params.id;
}

function messageResponse(res, booking) {
  if (!booking) throw new AppError("Booking not found", 404);
  res.set("Cache-Control", "no-store").json({
    success: true,
    data: { canSend: customerCanViewMessages(booking), messages: bookingCustomerMessages(booking) },
  });
}

const listBookingMessages = asyncHandler(async (req, res) => {
  const booking = await Booking.findById(requestedBookingId(req)).select(detailFields).lean();
  messageResponse(res, booking);
});

const sendBookingMessage = asyncHandler(async (req, res) => {
  const bookingId = requestedBookingId(req);
  const parsed = messageInput.safeParse(req.body);
  if (!parsed.success) throw new AppError(parsed.error.issues[0].message, 400);
  const { id, body } = parsed.data;
  const written = await Booking.findOneAndUpdate({
    _id: bookingId,
    $or: [{ customerAppAccount: { $ne: null } }, { customerPushVerifiedWhatsApp: true }],
    "customerMessages._id": { $ne: id },
  }, {
    $push: { customerMessages: { _id: id, body, createdAt: new Date() } },
  }, { new: true, runValidators: true }).select(detailFields).lean();
  if (written) return messageResponse(res, written);

  const existing = await Booking.findById(bookingId).select(detailFields).lean();
  if (!existing) throw new AppError("Booking not found", 404);
  if (!customerCanViewMessages(existing)) throw new AppError("This booking is not linked to an app customer.", 409);
  if (!existing.customerMessages?.some((message) => message._id === id && message.body === body)) {
    throw new AppError("This message could not be sent. Please try again.", 409);
  }
  return messageResponse(res, existing);
});

module.exports = { listBookingMessages, sendBookingMessage };
