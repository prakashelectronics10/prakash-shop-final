import { apiRequest } from "../api/client";

const RECOVERY_KEY = "prakash:checkout-payment";
export const PAYMENT_RECOVERY_URL = "/checkout?payment=resume";
let checkoutScript;

export function loadRazorpayCheckout() {
  if (window.Razorpay) return Promise.resolve();
  if (!checkoutScript) {
    checkoutScript = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => window.Razorpay ? resolve() : reject(new Error("Secure payment window could not be loaded"));
      script.onerror = () => {
        script.remove();
        reject(new Error("Secure payment window could not be loaded"));
      };
      document.body.appendChild(script);
    }).catch((error) => {
      checkoutScript = null;
      throw error;
    });
  }
  return checkoutScript;
}

export function savePaymentRecovery(payment, options = {}) {
  const recovery = {
    orderId: payment.orderId, razorpayOrderId: payment.razorpayOrderId, keyId: payment.keyId,
    ...(payment.paymentLinkId && { paymentLinkId: payment.paymentLinkId }),
    amount: payment.amount, currency: payment.currency, checkoutExpiresAt: payment.checkoutExpiresAt, ...options,
  };
  try { window.sessionStorage.setItem(RECOVERY_KEY, JSON.stringify(recovery)); } catch (_error) { /* Live verification still works. */ }
  return recovery;
}

export function readPaymentRecovery() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("payment") !== "resume") return null;
  let stored;
  try {
    stored = JSON.parse(window.sessionStorage.getItem(RECOVERY_KEY));
  } catch (_error) { /* A gateway return can be recovered without session storage. */ }
  const paymentLinkId = params.get("razorpay_payment_link_id") || "";
  const orderId = params.get("razorpay_payment_link_reference_id") || "";
  if (/^plink_[A-Za-z0-9]+$/.test(paymentLinkId) && /^PE[A-Z0-9]{10}$/.test(orderId)) {
    if (stored?.orderId === orderId && stored.paymentLinkId === paymentLinkId) {
      return { ...stored, awaitingConfirmation: true };
    }
    return { orderId, paymentLinkId, awaitingConfirmation: true };
  }
  return stored?.orderId && (stored.razorpayOrderId || stored.paymentLinkId) ? stored : null;
}

function paymentRequest(path, payment, fields = {}) {
  return apiRequest(`/orders/payment/${path}`, {
    method: "POST",
    timeout: 26000,
    cache: "no-store",
    body: JSON.stringify({ orderId: payment.orderId, razorpayOrderId: payment.razorpayOrderId,
      paymentLinkId: payment.paymentLinkId, ...fields }),
  }).then((response) => response.data);
}

export const getPaymentStatus = (payment, resume = false, reportIncomplete = false) => paymentRequest("status", payment, {
  resume, ...(reportIncomplete && { reportIncomplete }),
});
export const reportFailedPayment = (payment) => paymentRequest("failed", payment);
export function verifyCheckoutPayment(payment, response) {
  return paymentRequest("verify", payment, {
    razorpayPaymentId: response.razorpay_payment_id,
    razorpaySignature: response.razorpay_signature,
  });
}

export function openRazorpayCheckout(payment, { onCaptured, onDismiss, onFailed }) {
  const remainingSeconds = payment.checkoutExpiresAt && Math.ceil((new Date(payment.checkoutExpiresAt).getTime() - Date.now()) / 1000);
  if (Number.isFinite(remainingSeconds) && remainingSeconds <= 0) throw new Error("This checkout session has ended. We’re checking your order status.");
  const razorpay = new window.Razorpay({
    key: payment.keyId,
    amount: payment.amount,
    currency: payment.currency,
    name: "Prakash Electronics",
    description: `Order ${payment.orderId}`,
    image: `${window.location.origin}/logo192.png`,
    order_id: payment.razorpayOrderId,
    prefill: { name: payment.customer?.name, contact: payment.customer?.phone },
    notes: { orderId: payment.orderId },
    theme: { color: "#2563eb", backdrop_color: "rgba(15, 23, 42, 0.58)" },
    modal: { ondismiss: onDismiss, escape: true, confirm_close: true },
    retry: { enabled: false },
    ...(Number.isFinite(remainingSeconds) && { timeout: remainingSeconds }),
    handler: onCaptured,
  });
  razorpay.on("payment.failed", onFailed);
  razorpay.open();
}
