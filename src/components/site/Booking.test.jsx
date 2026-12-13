import { act } from "react";
import { createRoot } from "react-dom/client";
import { apiRequest } from "../../api/client";
import { Booking } from "./Booking";

jest.mock("../../api/client", () => ({ apiRequest: jest.fn() }));
jest.mock("../../context/SiteDataContext", () => ({
  useSiteData: () => ({
    contact: { whatsappNumber: "919111111111" },
    products: [{ slug: "ac repair", title: "AC Repair" }],
  }),
}));
jest.mock("../../context/CartContext", () => ({ useCart: () => ({ items: [] }) }));
jest.mock("./Navbar", () => ({ Navbar: () => null }));
jest.mock("./Footer", () => ({ Footer: () => null }));
jest.mock("./PulseOrbAnimation", () => ({ PulseOrbAnimation: () => null }));
jest.mock("./BookingSuccessOverlay", () => ({
  BookingSuccessOverlay: ({ open }) => open ? <div>Booking success overlay</div> : null,
}));
jest.mock("react-hot-toast", () => ({ success: jest.fn(), error: jest.fn() }));

function setup(path = "/booking") {
  const originalLocation = window.location.href;
  window.history.replaceState(null, "", path);
  const rootElement = document.createElement("div");
  document.body.append(rootElement);
  const root = createRoot(rootElement);
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  apiRequest.mockReset();
  act(() => root.render(<Booking />));

  function fill(placeholder, value) {
    const input = [...rootElement.querySelectorAll("input")].find((field) => field.placeholder === placeholder);
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function cleanup() {
    act(() => root.unmount());
    rootElement.remove();
    window.history.replaceState(null, "", originalLocation);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    jest.useRealTimers();
  }

  return { rootElement, fill, cleanup };
}

test("the repair chat link opens the dedicated repair number with the booking keyword", () => {
  const { rootElement, cleanup } = setup();
  try {
    const link = [...rootElement.querySelectorAll("a")].find((item) => item.textContent.trim() === "Book a repair on WhatsApp");
    expect(link.getAttribute("href")).toBe("https://wa.me/916203526614?text=REPAIR");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(apiRequest).not.toHaveBeenCalled();
  } finally {
    cleanup();
  }
});

test("prefills and submits the selected service separately from a leftover product selection", async () => {
  sessionStorage.setItem("selectedProjectPartBooking", JSON.stringify({ productName: "Spare part" }));
  const { rootElement, fill, cleanup } = setup("/booking?service=ac%20repair");
  apiRequest.mockResolvedValueOnce({ success: true });
  try {
    expect(rootElement.querySelector("form").textContent).toContain("Selected serviceAC Repair");
    expect(rootElement.querySelector('input[placeholder="Fan, induction, torch..."]').value).toBe("AC Repair");
    expect(rootElement.textContent).not.toContain("Spare part");

    act(() => {
      fill("e.g. Rahul kumar", "Test customer");
      fill("10 digit mobile number", "9876543210");
      fill("10 digit WhatsApp number", "9876543210");
      fill("Area, city or delivery address", "Test address");
      fill("6 digit PIN code", "825101");
    });
    await act(async () => rootElement.querySelector('button[type="submit"]').click());

    const { body } = apiRequest.mock.calls[0][1];
    expect(body.get("serviceSlug")).toBe("ac repair");
    expect(body.get("repairType")).toBe("AC Repair");
    expect(body.has("products")).toBe(false);
    expect(sessionStorage.getItem("selectedProjectPartBooking")).toContain("Spare part");
  } finally {
    sessionStorage.removeItem("selectedProjectPartBooking");
    cleanup();
  }
});

test("submits a valid booking with a WhatsApp contact number and no email", async () => {
  const { rootElement, fill, cleanup } = setup();
  apiRequest.mockResolvedValueOnce({ success: true });
  try {
    expect(rootElement.querySelector('form input[type="email"]')).toBeNull();
    act(() => {
      fill("e.g. Rahul kumar", "Test customer");
      fill("10 digit mobile number", "9876543210");
      fill("10 digit WhatsApp number", "9876543210");
      fill("Fan, induction, torch...", "Fan repair");
      fill("Area, city or delivery address", "Test address");
      fill("6 digit PIN code", "825101");
    });
    const submitButton = rootElement.querySelector('button[type="submit"]');
    expect(submitButton.disabled).toBe(false);
    await act(async () => submitButton.click());

    expect(apiRequest.mock.calls.map(([path]) => path)).toEqual(["/public/bookings"]);
    const [, options] = apiRequest.mock.calls[0];
    expect(options.method).toBe("POST");
    expect(options.body.get("whatsappNumber")).toBe("9876543210");
    expect(options.body.has("customerEmail")).toBe(false);
    expect(options.body.has("whatsappOtpToken")).toBe(false);
    expect(options.body.has("whatsappOtpChallengeId")).toBe(false);
    expect(rootElement.textContent).toContain("Booking success overlay");
    expect(rootElement.querySelector('a[href*="wa.me"]')).toBeNull();
    expect([...rootElement.querySelectorAll("button:disabled")].some(
      (button) => button.textContent.trim() === "Book a repair on WhatsApp"
    )).toBe(true);
  } finally {
    cleanup();
  }
});
