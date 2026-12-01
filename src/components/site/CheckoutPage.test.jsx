import { act } from "react";
import { createRoot } from "react-dom/client";
import { apiRequest } from "../../api/client";
import { PAYMENT_RECOVERY_URL, savePaymentRecovery } from "../../utils/orderPayment";
import { CheckoutPage } from "./CheckoutPage";

const mockClearCart = jest.fn();
let mockCartItems = [];
let mockQuote = {};
jest.mock("../../api/client", () => ({ apiRequest: jest.fn(), apiUrl: (path) => path }));
jest.mock("../../context/CartContext", () => ({ useCart: () => ({ items: mockCartItems, totals: {}, clearCart: mockClearCart }) }));
jest.mock("../../hooks/useOrderQuote", () => ({ useOrderQuote: () => mockQuote }));
jest.mock("./Navbar", () => ({ Navbar: () => null }));
jest.mock("./Footer", () => ({ Footer: () => null }));

test("Pay opens Standard Checkout and reports a closed, unpaid checkout for the same order", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const previousUrl = window.location.href;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const previousRazorpay = window.Razorpay;
  const open = jest.fn();
  let options;
  window.Razorpay = function FakeRazorpay(settings) { options = settings; this.open = open; this.on = jest.fn(); };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, "", "/checkout");
  mockCartItems = [{ cartId: "speaker", productId: "speaker", productName: "Speaker", quantity: 1 }];
  mockQuote = { payload: { items: [{ sourceId: "speaker", quantity: 1 }] }, quote: { total: 849 } };
  apiRequest.mockReset().mockResolvedValueOnce({ data: {
    orderId: "PEABCD234567", razorpayOrderId: "order_checkout", keyId: "rzp_test_fixture", amount: 84900, currency: "INR", total: 849,
    checkoutExpiresAt: new Date(Date.now() + 600_000).toISOString(),
  } }).mockResolvedValueOnce({ data: { recoveryPending: true } });

  try {
    await act(async () => root.render(<CheckoutPage />));
    expect(container.querySelector("h1").textContent).toBe("Delivery and payment");
    expect(container.querySelector(".checkout-whatsapp-opt-in, .checkout-heading .order-kicker")).toBeNull();
    act(() => {
      for (const [placeholder, value] of Object.entries({
        "Your full name": "Customer Name", "10-digit mobile number": "9000000001", "10-digit WhatsApp number": "9000000002",
        "House / shop no., street, area and city": "Chitarpur Main Road", "6-digit pincode": "825101",
      })) {
        const field = container.querySelector(`[placeholder="${placeholder}"]`);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => container.querySelector(".checkout-pay-button").click());
    expect(open).toHaveBeenCalledTimes(1);
    expect(options).toMatchObject({ order_id: "order_checkout", amount: 84900, retry: { enabled: false } });
    expect(options.timeout).toBeGreaterThan(0);
    expect(apiRequest.mock.calls.map(([path]) => path)).toEqual(["/orders/payment"]);
    const request = JSON.parse(apiRequest.mock.calls[0][1].body);
    expect(request.customer.whatsappNumber).toBe("9000000002");
    expect(request).not.toHaveProperty("whatsappOrderGreetingOptIn");

    await act(async () => options.modal.ondismiss());
    expect(apiRequest.mock.calls[1][0]).toBe("/orders/payment/status");
    expect(JSON.parse(apiRequest.mock.calls[1][1].body)).toEqual({
      orderId: "PEABCD234567", razorpayOrderId: "order_checkout", resume: false, reportIncomplete: true,
    });
    expect(container.textContent).toContain("Awaiting payment");
    expect(container.textContent).toContain("PEABCD234567");
    expect(mockClearCart).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    container.remove();
    mockCartItems = [];
    mockQuote = {};
    window.Razorpay = previousRazorpay;
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    window.sessionStorage.clear();
    window.history.replaceState({}, "", previousUrl);
    apiRequest.mockReset();
  }
});

test("checkout reload recovers a captured payment even with an empty cart", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const previousUrl = window.location.href;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const scroll = jest.spyOn(window, "scrollTo").mockImplementation(() => {});
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, "", PAYMENT_RECOVERY_URL);
  savePaymentRecovery({ orderId: "PECAPTURED", razorpayOrderId: "order_captured", keyId: "test", amount: 15900, currency: "INR" }, {
    clearCart: true, awaitingConfirmation: true,
  });
  apiRequest.mockRejectedValue(new Error("Unexpected payment API route")).mockResolvedValueOnce({
    data: { order: { orderId: "PECAPTURED", customerName: "Customer", total: 159, itemCount: 1, paymentStatus: "paid" } },
  });

  try {
    await act(async () => root.render(<CheckoutPage />));
    expect(container.textContent).toContain("Your order is confirmed");
    expect(container.textContent).toContain("PECAPTURED");
    expect(mockClearCart).toHaveBeenCalledTimes(1);
    expect(apiRequest.mock.calls.map(([path]) => path)).toEqual(["/orders/payment/status"]);
    expect(container.querySelector(".order-success-actions a").getAttribute("href")).toBe("/orders?id=PECAPTURED");
  } finally {
    act(() => root.unmount());
    window.sessionStorage.clear();
    window.history.replaceState({}, "", previousUrl);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    scroll.mockRestore();
  }
});

test("returning from a hosted Razorpay payment uses verified status even without the original tab", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const previousUrl = window.location.href;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const scroll = jest.spyOn(window, "scrollTo").mockImplementation(() => {});
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.sessionStorage.clear();
  mockClearCart.mockClear();
  apiRequest.mockClear();
  window.history.replaceState({}, "", `${PAYMENT_RECOVERY_URL}&razorpay_payment_link_id=plink_fixture&razorpay_payment_link_reference_id=PEABCD234567&razorpay_payment_id=pay_fixture`);
  apiRequest.mockResolvedValueOnce({ data: { order: { orderId: "PEABCD234567", total: 849, itemCount: 1, paymentStatus: "paid" } } });

  try {
    await act(async () => root.render(<CheckoutPage />));
    expect(apiRequest.mock.calls[0][0]).toBe("/orders/payment/status");
    expect(JSON.parse(apiRequest.mock.calls[0][1].body)).toEqual({ orderId: "PEABCD234567", paymentLinkId: "plink_fixture", resume: false });
    expect(window.location.search).toBe("?payment=resume");
    expect(container.textContent).toContain("Your order is confirmed");
    expect(mockClearCart).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    window.sessionStorage.clear();
    window.history.replaceState({}, "", previousUrl);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    scroll.mockRestore();
  }
});

test("paid checkout opens one product review at a time without an Order ID prompt", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const previousUrl = window.location.href;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const dialog = window.HTMLDialogElement.prototype;
  const previousShowModal = dialog.showModal;
  const previousClose = dialog.close;
  const scroll = jest.spyOn(window, "scrollTo").mockImplementation(() => {});
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  dialog.showModal = function showModal() { this.setAttribute("open", ""); };
  dialog.close = function close() { this.removeAttribute("open"); };
  window.history.replaceState({}, "", PAYMENT_RECOVERY_URL);
  savePaymentRecovery({ orderId: "PEMULTIPRODUCT", razorpayOrderId: "order_multiple" }, { awaitingConfirmation: true });
  const reviewItems = [
    { sourceType: "shop-product", productId: "first", productName: "Bluetooth speaker", productImageUrl: "/speaker.png" },
    { sourceType: "project-part", productId: "second", productName: "Copper cable", productImageUrl: "/cable.png" },
  ];
  apiRequest.mockReset().mockResolvedValue({ success: true }).mockResolvedValueOnce({ data: { order: {
    orderId: "PEMULTIPRODUCT", customerName: "Customer", total: 300, itemCount: 2, paymentStatus: "paid", reviewItems,
  } } });

  try {
    await act(async () => root.render(<CheckoutPage />));
    const readSheet = () => document.querySelector(".product-review-dialog");
    expect(readSheet().textContent).toContain("Product 1 of 2");
    expect(readSheet().textContent).toContain("Bluetooth speaker");
    expect(readSheet().querySelector("input[name=orderId]")).toBeNull();
    await act(async () => readSheet().querySelector('[data-rating="5"]').click());
    await act(async () => readSheet().querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(readSheet().textContent).toContain("Copper cable");
    expect(readSheet().textContent).toContain("Product 2 of 2");
    await act(async () => readSheet().querySelector('[data-rating="4"]').click());
    await act(async () => readSheet().querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(readSheet()).toBeNull();
    expect(apiRequest.mock.calls.map(([path]) => path)).toEqual([
      "/orders/payment/status", "/product-reviews/public/shop-product/first", "/product-reviews/public/project-part/second",
    ]);
    expect(apiRequest.mock.calls.slice(1).map(([, options]) => JSON.parse(options.body))).toEqual([
      { orderId: "PEMULTIPRODUCT", rating: 5, review: "" }, { orderId: "PEMULTIPRODUCT", rating: 4, review: "" },
    ]);
  } finally {
    act(() => root.unmount());
    dialog.showModal = previousShowModal;
    dialog.close = previousClose;
    window.sessionStorage.clear();
    window.history.replaceState({}, "", previousUrl);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    scroll.mockRestore();
  }
});
