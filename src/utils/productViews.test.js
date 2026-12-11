import { apiRequest } from "../api/client";
import { trackProductPageView } from "./productViews";
jest.mock("../api/client", () => ({apiRequest: jest.fn(() => Promise.resolve({}))}));
beforeEach(() => { sessionStorage.clear(); apiRequest.mockReset(); apiRequest.mockResolvedValue({}); });
test("uses stable source ID and scoped cooldown, not conflicting product slugs", () => {
  const product = { _id: "abc", slug: "speaker" };
  trackProductPageView(product, "shop-product");
  trackProductPageView(product, "shop-product");
  trackProductPageView(product, "project-part");
  expect(apiRequest).toHaveBeenCalledTimes(2);
  expect(apiRequest).toHaveBeenNthCalledWith(1, "/shop-products/public/products/abc/view", expect.objectContaining({body: JSON.stringify({sourceType:"shop-product"})}));
  expect(apiRequest).toHaveBeenNthCalledWith(2, "/shop-products/public/products/abc/view", expect.objectContaining({body: JSON.stringify({sourceType:"project-part"})}));
});
