import { act } from "react";
import { createRoot } from "react-dom/client";
import { ProductAnalyticsButton } from "./ProductAnalytics";

const item = { _id: "aaaaaaaaaaaaaaaaaaaaaaaa", name: "Bluetooth Speaker", category: "Electronics", imageUrl: "/speaker.jpg" };
const report = {
  lifetime: { views: 1234, units: 28, orders: 20, revenue: 19800, undatedOrders: 1 },
  selected: { trackedViews: 45, units: 2, orders: 2, revenue: 1398, averageUnitPrice: 699, discount: 20, ordersPer100Views: null },
  product: { isActive: true }, stock: { units: 3, availability: "In Stock" }, rating: { average: 4.5, total: 2 },
  completeViewCoverage: false, coverageStart: "2026-12-10", range: { fromDay: "2026-12-01", toDay: "2026-12-11" },
  trend: [{ key: "2026-12-09", views: null, units: 1, revenue: 699 }, { key: "2026-12-10", views: 45, units: 1, revenue: 699 }],
  channels: [{ channel: "whatsapp", orders: 2, units: 2, revenue: 1398 }], variants: [],
  insights: [{ type: "warning", text: "Stock is low." }],
};
function setup() {
  const element = document.createElement("div");
  element.className = "admin-shell";
  document.body.appendChild(element);
  const root = createRoot(element);
  const old = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  return { element, root, dispose: () => { act(() => root.unmount()); element.remove(); globalThis.IS_REACT_ACT_ENVIRONMENT = old; } };
}
test("product chip loads the selected product only, supports filtering and graph drilldown", async () => {
  const f = setup();
  const apiFetch = jest.fn(async () => ({ data: report }));
  try {
    await act(async () => f.root.render(<ProductAnalyticsButton product={item} sourceType="shop-product" apiFetch={apiFetch}/>));
    expect(apiFetch).not.toHaveBeenCalled();
    await act(async () => f.element.querySelector(".product-analytics-chip").click());
    expect(apiFetch).toHaveBeenCalledWith(`/shop-products/admin/products/${item._id}/analytics?period=month`, expect.any(Object));
    const dialog = f.element.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain("Bluetooth Speaker");
    expect(dialog.textContent).toContain("1.2K");
    expect(dialog.textContent).toContain("Stock is low.");
    expect(dialog.textContent).toContain("Earlier views are not reported as zero.");
    await act(async () => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "This year").click());
    expect(apiFetch).toHaveBeenLastCalledWith(`/shop-products/admin/products/${item._id}/analytics?period=year`, expect.any(Object));
    const missing = dialog.querySelector('[aria-label*="No reported data"]');
    await act(async () => missing.click());
    expect(dialog.querySelector(".analytics-chart-focus").textContent).toContain("—");
    await act(async () => [...dialog.querySelectorAll(".analytics-chart-switch button")].find(b => b.textContent === "Revenue").click());
    expect(dialog.querySelector(".analytics-chart-focus").textContent).toContain("₹699");
    await act(async () => dialog.querySelector('[aria-label="Close"]').click());
    expect(f.element.querySelector('[role="dialog"]')).toBeNull();
  } finally { f.dispose(); }
});
test("wiring product uses its own endpoint and a failed report can retry", async () => {
  const f = setup();
  const apiFetch = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ data: report });
  try {
    await act(async () => f.root.render(<ProductAnalyticsButton product={item} sourceType="project-part" apiFetch={apiFetch}/>));
    await act(async () => f.element.querySelector(".product-analytics-chip").click());
    expect(apiFetch).toHaveBeenCalledWith(`/project-parts/admin/project-parts/${item._id}/analytics?period=month`, expect.any(Object));
    expect(f.element.querySelector('[role="alert"]').textContent).toContain("Unable to load");
    await act(async () => [...f.element.querySelectorAll("button")].find(b => b.textContent === "Retry").click());
    expect(f.element.textContent).toContain("Lifetime performance");
  } finally { f.dispose(); }
});
