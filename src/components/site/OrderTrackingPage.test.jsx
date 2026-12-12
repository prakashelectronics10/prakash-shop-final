import { act } from "react";
import { createRoot } from "react-dom/client";
import { apiRequest } from "../../api/client";
import { OrderTrackingPage } from "./OrderTrackingPage";

jest.mock("../../api/client", () => ({ apiRequest: jest.fn() }));
jest.mock("./Navbar", () => ({ Navbar: () => null }));
jest.mock("./Footer", () => ({ Footer: () => null }));

test("a successful Track order submission focuses the details and only paid orders show the verification chip", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const previousUrl = window.location.href;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const previousScrollIntoView = HTMLElement.prototype.scrollIntoView;
  const previousMatchMedia = window.matchMedia;
  const scrollIntoView = jest.fn();
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  window.matchMedia = jest.fn(() => ({ matches: false }));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, "", "/orders");

  const order = { orderId: "PEVALID", orderStatus: "confirmed", paymentStatus: "paid", itemCount: 1, subtotal: 100, total: 100, items: [] };
  apiRequest.mockReset().mockResolvedValueOnce({ data: order })
    .mockResolvedValueOnce({ data: { ...order, orderStatus: "awaiting_payment", paymentStatus: "pending" } })
    .mockRejectedValueOnce(new Error("Order not found"));

  const track = async (value) => {
    const input = container.querySelector("#order-id");
    act(() => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector(".tracking-hero form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    return input;
  };

  try {
    await act(async () => root.render(<OrderTrackingPage />));
    await track("pevalid");
    expect(document.activeElement).toBe(container.querySelector(".tracking-result"));
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "start", behavior: "smooth" });
    expect(container.querySelector(".tracking-payment-chip").textContent.trim()).toBe("Payment verified");

    window.matchMedia.mockReturnValue({ matches: true });
    await track("pevalid");
    expect(document.activeElement).toBe(container.querySelector(".tracking-result"));
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "start", behavior: "instant" });
    expect(container.querySelector(".tracking-payment-chip")).toBeNull();

    const input = await track("peinvalid");
    expect(document.activeElement).toBe(input);
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="alert"]').textContent).toBe("Order not found");
    expect(container.querySelector(".tracking-result")).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
    apiRequest.mockReset();
    window.history.replaceState({}, "", previousUrl);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    window.matchMedia = previousMatchMedia;
    HTMLElement.prototype.scrollIntoView = previousScrollIntoView;
  }
});

test("public tracking displays only progress and directs customers to verified history", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const previousUrl = window.location.href;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, "", "/orders?id=PE-THUMBNAIL-TEST");
  apiRequest.mockResolvedValueOnce({
    data: {
      orderId: "PE-THUMBNAIL-TEST",
      orderStatus: "confirmed",
      customer: { name: "Test Customer", address: "Fixture address" },
      invoiceDownloadUrl: "/synthetic-invoice.pdf",
      itemCount: 2,
      items: [
        { productId: "first", productSlug: "tube-light", variantCombinationId: "colour", productName: "Tube light", productImageUrl: "/seed-assets/gallery-1.jpg" },
        { productId: "second", productName: "Adapter" },
      ],
    },
  });

  try {
    await act(async () => root.render(<OrderTrackingPage />));
    expect(container.querySelector(".order-progress-card").textContent).toContain("Order confirmed");
    expect(container.querySelector(".tracking-products")).toBeNull();
    expect(container.querySelector(".tracking-customer-card")).toBeNull();
    expect(container.querySelector(".tracking-invoice-actions")).toBeNull();
    expect(container.querySelector(".tracking-summary-card").textContent).toContain("verify your WhatsApp number");
  } finally {
    act(() => root.unmount());
    window.history.replaceState({}, "", previousUrl);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
});
