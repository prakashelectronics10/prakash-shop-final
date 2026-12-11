const test = require("node:test");
const assert = require("node:assert/strict");
const ShopProduct = require("../models/ShopProduct");
const { listAdminShopProductCategories } = require("../controllers/shopProductController");

test("admin category list queries the entire shop collection, not a paginated or public-only subset", async (t) => {
  t.mock.method(ShopProduct, "distinct", async (...args) => {
    assert.deepEqual(args, ["category"]);
    return ["LED", "Electronics", " led ", null, "", " Fans "];
  });
  const result = await new Promise((resolve, reject) =>
    listAdminShopProductCategories({ query: { page: "21", limit: "1" } }, {
      set(header, value) { assert.equal(header, "Cache-Control"); assert.equal(value, "no-store"); },
      json: resolve,
    }, reject));
  assert.deepEqual(result, { success: true, data: ["Electronics", "Fans", "LED"] });
});
