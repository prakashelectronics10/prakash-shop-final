import { act } from "react";
import { createRoot } from "react-dom/client";
import AnalyticsModule, { compactAnalyticsNumber } from "./AnalyticsModule";

const metrics = {
  visitors: 1250, views: 4400, explored: 600, bought: 100, booked: 80, converted: 150, chatted: 250,
  chatMessages: 500, exploredBought: 80, exploredBooked: 50, exploredConverted: 110,
  explorationRate: 48, pulseRate: 20, conversionRate: 12, purchaseRate: 8, bookingRate: 6.4,
  exploredPurchaseRate: 13.33, exploredBookingRate: 8.33, exploredConversionRate: 18.33, viewsPerVisitor: 3.52,
};
const website = {
  coverageStart: "2026-12-10", metrics, commerce: { revenue: 25400, paidOrders: 120, repairBookings: 90, attributedOrders: 100, attributedBookings: 80 },
  trend: [{ key: "2026-12-10", visitors: 1250, views: 4400 }], sections: [{ key: "home", views: 2300 }, { key: "pulse_ai", views: 600 }],
};
const spend = {
  status: "partial", accounts: 2, reportedAccounts: 1, fetchedAt: "2026-12-10T10:00:00Z",
  range: { fromDay: "2026-12-01", toDay: "2026-12-10" },
  currencies: [{ currency: "INR", cost: 15.21, volume: 48, categories: [{ category: "MARKETING", cost: 15.21, volume: 20 }],
    trend: [{ key: "2026-12-09", cost: 15.21, volume: 48, reported: true }, { key: "2026-12-10", cost: 0, volume: 0, reported: false }] }],
};
const accounts = {
  total: 26, items: [{ id: "account-1", name: "Test customer", whatsappNumber: "9000000001", createdAt: "2026-12-14" }],
  nextCursor: "507f1f77bcf86cd799439011",
};
function setup() {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const root = createRoot(element);
  const old = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return { element, root, dispose: () => { act(() => root.unmount()); element.remove(); globalThis.IS_REACT_ACT_ENVIRONMENT = old; } };
}
test("compact labels scale to thousands, millions, billions and trillions without losing exact values", () => {
  expect(compactAnalyticsNumber(1250)).toBe("1.3K");
  expect(compactAnalyticsNumber(2000000)).toBe("2M");
  expect(compactAnalyticsNumber(7300000000)).toBe("7.3B");
  expect(compactAnalyticsNumber(1000000000000)).toBe("1T");
  expect(compactAnalyticsNumber(null)).toBe("—");
});
test("reports load separately, date selector updates the correct report, info and chart are interactive", async () => {
  const apiFetch = jest.fn(async (path) => ({
    data: path.includes("whatsapp") ? spend : path.includes("app-accounts") ? accounts : website,
  }));
  const fixture = setup();
  try {
    await act(async () => fixture.root.render(<AnalyticsModule apiFetch={apiFetch} />));
    expect(fixture.element.textContent).toContain("1.3K");
    expect(fixture.element.textContent).toContain("48%");
    expect(fixture.element.textContent).toContain("Partial totals only");
    expect(fixture.element.textContent).toContain("₹15.21");
    expect(fixture.element.textContent).toContain("Registered app users");
    expect(fixture.element.textContent).toContain("Test customer");
    await act(async () => [...fixture.element.querySelectorAll("button")].find((el) => el.textContent === "Next").click());
    expect(apiFetch).toHaveBeenCalledWith(`/admin/analytics/app-accounts?cursor=${accounts.nextCursor}`, expect.any(Object));
    const info = fixture.element.querySelector('[aria-label="About Exploration rate"]');
    await act(async () => info.click());
    expect(info.getAttribute("aria-expanded")).toBe("true");
    expect(fixture.element.querySelector('[role="note"]').textContent).toContain("three different");
    const period = fixture.element.querySelector('[aria-label="WhatsApp spend period"]');
    await act(async () => [...period.querySelectorAll("button")].find((el) => el.textContent === "This year").click());
    expect(apiFetch).toHaveBeenCalledWith("/admin/analytics/whatsapp-spend?period=year", expect.any(Object));
    expect(apiFetch.mock.calls.filter(([path]) => path.includes("website")).length).toBe(1);
    const chart = fixture.element.querySelector('[aria-label="Traffic over time metric"]');
    await act(async () => [...chart.querySelectorAll("button")].find((el) => el.textContent === "Views").click());
    expect(fixture.element.querySelector(".analytics-chart-focus").textContent).toContain("4,400");
  } finally { fixture.dispose(); }
});
test("unavailable provider data is never shown as zero spend", async () => {
  const apiFetch = jest.fn(async (path) => ({
    data: path.includes("whatsapp") ? { status: "unavailable", accounts: 1, reportedAccounts: 0, currencies: [] }
      : path.includes("app-accounts") ? accounts : website,
  }));
  const fixture = setup();
  try {
    await act(async () => fixture.root.render(<AnalyticsModule apiFetch={apiFetch} />));
    expect(fixture.element.textContent).toContain("WhatsApp billing data unavailable");
    expect(fixture.element.querySelector(".analytics-spend-total")).toBeNull();
  } finally { fixture.dispose(); }
});
