const test = require("node:test");
const assert = require("node:assert/strict");

const { adminCreateSchema, adminUpdateSchema, productSchema } = require("../validations/adminSchemas");

test("admin permissions accept every section exposed by the access editor", () => {
  const permissions = ["orders", "pulseAI", "autoSliderBanners"];

  const createResult = adminCreateSchema.safeParse({
    name: "Store Editor",
    email: "editor@example.com",
    password: "secure-password",
    permissions,
  });
  const updateResult = adminUpdateSchema.safeParse({ permissions });

  assert.equal(createResult.success, true);
  assert.equal(updateResult.success, true);
});

test("service draft validation preserves custom text and supports clearing or omitting the field", () => {
  const withDraft = (whatsappDraft) => ({ title: "TV Repair", detail: { whatsappDraft } });
  assert.equal(productSchema.parse(withDraft("  Hello!\nCan you check my TV?  ")).detail.whatsappDraft, "Hello!\nCan you check my TV?");
  assert.equal(productSchema.parse(withDraft(" ")).detail.whatsappDraft, "");
  assert.equal(productSchema.parse({ title: "TV Repair" }).detail.whatsappDraft, undefined);
  assert.equal(productSchema.safeParse(withDraft("x".repeat(801))).success, false);
});
