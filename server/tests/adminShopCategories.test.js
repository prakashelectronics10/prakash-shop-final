const test = require("node:test");
const assert = require("node:assert/strict");
const ShopProduct = require("../models/ShopProduct");
const ProjectPart = require("../models/ProjectPart");
const ShopCategoryCard = require("../models/ShopCategoryCard");
const { listAdminShopProductCategories } = require("../controllers/shopProductController");
const { listPublicCategoryCards, listAdminCategoryCards, saveAdminCategoryCard } = require("../controllers/shopCategoryCardController");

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

function invoke(handler, request) {
  return new Promise((resolve, reject) => handler(request, {
    set() { return this; },
    json: resolve,
  }, reject));
}

test("public cards combine new admin categories, existing product categories and Wiring Accessories", async (t) => {
  const artwork = { _id: "electronics", name: "Electronics", imageUrl: "https://example.com/electronics.webp", imagePublicId: "private-ref" };
  t.mock.method(ShopProduct, "distinct", async (_, filter) => filter.isActive
    ? ["electronics", "Fans"] : ["electronics", "Fans", "Hidden stock"]);
  t.mock.method(ProjectPart, "exists", async () => true);
  t.mock.method(ShopCategoryCard, "find", () => ({
    lean: async () => [artwork, { _id: "new category", name: "New Category" }],
  }));
  const { data: publicCards } = await invoke(listPublicCategoryCards, {});
  assert.deepEqual(publicCards, [
    { name: "Electronics", imageUrl: artwork.imageUrl },
    { name: "Fans", imageUrl: "" },
    { name: "New Category", imageUrl: "" },
    { name: "Wiring Accessories", imageUrl: "" },
  ]);
  const { data: adminCards } = await invoke(listAdminCategoryCards, {});
  assert.ok(adminCards.some(({ name }) => name === "Hidden stock"));
  assert.equal(adminCards[0].imagePublicId, "private-ref");
});

test("category artwork upserts a stable name and rejects unsafe images", async (t) => {
  t.mock.method(ShopCategoryCard, "findById", () => ({ lean: async () => ({ name: "Fans" }) }));
  const update = t.mock.method(ShopCategoryCard, "findByIdAndUpdate", (id, values, options) => {
    assert.equal(id, "fans");
    assert.equal(values.$set.name, "Fans");
    assert.equal(options.upsert, true);
    return { lean: async () => values.$set };
  });
  const { data } = await invoke(saveAdminCategoryCard, {
    body: { name: "  FANS ", imageUrl: "https://example.com/fans.webp" },
  });
  assert.equal(data.imageUrl, "https://example.com/fans.webp");
  await assert.rejects(invoke(saveAdminCategoryCard, { body: { name: "Fans", imageUrl: "javascript:alert(1)" } }), {
    statusCode: 400,
  });
  assert.equal(update.mock.callCount(), 1);
});
