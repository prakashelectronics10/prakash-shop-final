const Order = require("../models/Order");
const AppError = require("../utils/AppError");
const { logger } = require("../utils/logger");
const razorpay = require("./razorpayService");
const orderNotifications = require("./orderNotificationService");
const orderInvoices = require("./orderInvoiceService");
const { notifyOrder } = require("./customerPushService");

const RETRYABLE_PAYMENT_STATES = ["pending", "failed"];

function paymentMatches(order, payment) {
  return Boolean(payment?.id && payment.order_id === order.razorpayOrderId
    && payment.currency === "INR" && Number(payment.amount) === Math.round(order.total * 100));
}

async function confirmCapturedOrder(order, payment) {
  const now = new Date();
  const confirmed = await Order.findOneAndUpdate({
    _id: order._id, razorpayOrderId: order.razorpayOrderId,
    paymentStatus: { $in: RETRYABLE_PAYMENT_STATES }, orderStatus: "awaiting_payment",
  }, { $set: {
    paymentStatus: "paid", orderStatus: "confirmed", razorpayPaymentId: payment.id, paidAt: now,
    invoiceWhatsAppNextAttemptAt: now, statusUpdatedAt: now,
    ...(order.source === "website" && { websiteWhatsAppNextAttemptAt: now }),
  } }, { new: true });
  if (confirmed) {
    await notifyOrder(confirmed, "confirmed");
    orderNotifications.enqueueOrderPaidNotification(confirmed);
    if (confirmed.source === "website") {
      require("./websiteCheckoutWhatsAppService").wakeWebsiteCheckoutWhatsApp();
      if (confirmed.websitePaymentRecoveryRequestedAt && confirmed.razorpayPaymentLinkId) {
        void razorpay.cancelPaymentLink(confirmed.razorpayPaymentLinkId).catch(() => {
          logger.warn("order.recovery_link_cancellation_failed", { orderId: confirmed.orderId });
        });
      }
    }
    void orderInvoices.createOrderInvoice(confirmed).catch((error) => {
      logger.error("order.invoice_create_failed", { orderId: confirmed.orderId, message: error.message });
    });
  }
  return confirmed || await Order.findById(order._id);
}

async function reconcileOrderPayment(order) {
  if (!RETRYABLE_PAYMENT_STATES.includes(order.paymentStatus) || !order.razorpayOrderId) {
    return { order, processing: false, failed: false };
  }
  const payments = await razorpay.getRazorpayOrderPayments(order.razorpayOrderId);
  if (!Array.isArray(payments.items)) throw new AppError("Payment status could not be verified.", 502);
  const attempts = payments.items.filter((payment) => payment?.order_id === order.razorpayOrderId);
  const matching = attempts.filter((payment) => paymentMatches(order, payment));
  const captured = matching.find((payment) => payment.status === "captured");
  if (captured) return { order: await confirmCapturedOrder(order, captured), processing: false, failed: false };
  return {
    order,
    processing: attempts.some((payment) => ["authorized", "created", "captured"].includes(payment.status)),
    failed: matching.some((payment) => payment.status === "failed"),
  };
}

module.exports = { confirmCapturedOrder, paymentMatches, reconcileOrderPayment, RETRYABLE_PAYMENT_STATES };
