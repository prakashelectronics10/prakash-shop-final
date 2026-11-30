const assert = require("node:assert/strict");
const test = require("node:test");
const { Types } = require("mongoose");
const catalog = require("../controllers/shopProductController");
const siteService = require("../services/siteService");
const ProductReview = require("../models/ProductReview");
const { getWebsiteSection, getWebsiteArtwork, getVoiceProductDetail, searchVoiceProducts } = require("../services/voiceWebsiteKnowledgeService");

test("voice lookup reaches each requested live homepage section and hides unpublished or expired entries", async (t) => {
  t.mock.method(siteService, "getSitePayload", async () => ({
    products: [{ title: "AC Repair", slug: "ac repair", isFeatured: true, detail: { overview: "Split and window ACs", steps: ["Diagnose"] } },
      { title: "Hidden Repair", slug: "hidden", isActive: false }],
    offers: [{ title: "This week's update", description: "New lamps" }, { title: "Expired offer", endsAt: "2020-01-01" }],
    content: {
      shopHighlights: { items: [{ title: "New fan display", imageUrl: "/fans.webp", alt: "Ceiling fan showroom" }] },
      testimonials: { items: [{ name: "Public customer", text: "Helpful repair", rating: 5 }, { name: "Hidden testimonial", isActive: false }] },
    },
  }));
  t.mock.method(catalog, "listTopProducts", async () => [{ name: "Featured Fan", slug: "featured-fan" }]);
  t.mock.method(catalog, "listTrendingProducts", async () => [{ name: "Most Viewed Switch", slug: "most-viewed-switch", ratingSummary: { average: 4.5, total: 6 } }]);
  const lookup = (section, query) => getWebsiteSection({ section, page: 1, query });
  assert.equal((await lookup("shop_highlights")).items[0].altText, "Ceiling fan showroom");
  assert.deepEqual((await lookup("recent_updates")).items.map((item) => item.title), ["This week's update"]);
  const service = (await lookup("services", "AC Repair")).items[0];
  assert.equal(service.url, "/learn-more?service=ac%20repair");
  assert.deepEqual(service.process, ["Diagnose"]);
  assert.equal((await lookup("featured_repairs")).total, 1);
  assert.deepEqual((await lookup("testimonials")).items.map((item) => item.quote), ["Helpful repair"]);
  assert.equal((await lookup("top_products")).items[0].name, "Featured Fan");
  const trending = (await lookup("trending_products")).items[0];
  assert.deepEqual([trending.name, trending.averageRating, trending.reviewCount], ["Most Viewed Switch", 4.5, 6]);
});

test("voice product details fetch specifications, rating totals and approved review excerpts", async (t) => {
  const id = new Types.ObjectId();
  const product = { _id: id, sourceId: String(id), sourceType: "project-part", name: "Switch", slug: "switch", price: 159,
    stockQuantity: 3, warranty: "12 months", specifications: [{ label: "Current", value: "6 A" }] };
  t.mock.method(catalog, "getPublicProductDetail", async (sourceId, sourceType) => {
    assert.equal(sourceType, "project-part");
    return sourceId === String(id) ? product : null;
  });
  t.mock.method(ProductReview, "aggregate", (pipeline) => {
    assert.equal(pipeline[0].$match.status, undefined);
    if (pipeline[2]) assert.equal(pipeline[2].$lookup.pipeline[0].$match.status, "approved");
    assert.equal(pipeline[0].$match.$or[0].sourceType, "project-part");
    return { option: async () => [{ _id: { sourceType: "project-part", productId: id }, average: 4.75, total: 4,
      reviewExcerpts: [{ text: "Works well", rating: 5 }] }] };
  });
  const detailed = await getVoiceProductDetail({ sourceType: "project-part", sourceId: String(id), page: 1 });
  assert.equal(detailed.warranty, "12 months");
  assert.deepEqual(detailed.specifications.items, [{ label: "Current", value: "6 A" }]);
  assert.deepEqual([detailed.averageRating, detailed.reviewCount, detailed.stock, detailed.priceINR], [4.8, 4, 3, 159]);
  assert.deepEqual(detailed.publicReviewExcerpts, [{ text: "Works well", rating: 5 }]);
  const search = await searchVoiceProducts({ search: "switch", page: 1 }, async (filters) => {
    assert.equal(filters.limit, 5);
    return { items: [product], total: 8, pages: 2 };
  });
  assert.equal(search.hasMore, true);
  assert.equal(search.items[0].reviewCount, 4);
});

test("only current website artwork on approved media hosts is fetched and its image description is reused", async (t) => {
  const env = require("../config/env");
  const formerCloudName = env.cloudinary.cloudName;
  const formerKey = env.geminiApiKey;
  env.cloudinary.cloudName = "shop-fixture";
  env.geminiApiKey = "image-fixture";
  t.after(() => { env.cloudinary.cloudName = formerCloudName; env.geminiApiKey = formerKey; });
  const allowed = "https://res.cloudinary.com/shop-fixture/image/upload/v1/highlight.webp";
  t.mock.method(siteService, "getSitePayload", async () => ({ content: { shopHighlights: { items: [
    { alt: "Shop highlight 1", imageUrl: allowed },
    { alt: "Offsite image", imageUrl: "https://other.example/secret.webp" },
    { alt: "Unpublished", imageUrl: allowed, isActive: false },
  ] } } }));
  const image = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, allowed);
    assert.equal(options.redirect, "error");
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/webp" } });
  });
  const describe = t.mock.method(require("../services/geminiClient"), "requestGeminiWithRetry", async ({ requestBody }) => {
    assert.equal(JSON.parse(requestBody).contents[0].parts[0].inlineData.mimeType, "image/webp");
    return { data: { candidates: [{ content: { parts: [{ text: "The poster shows three ceiling fans." }] } }] } };
  });
  await Promise.all([1, 1].map(async (artworkNumber) => {
    const result = await getWebsiteArtwork({ section: "shop_highlights", artworkNumber });
    assert.equal(result.imageDescription, "The poster shows three ceiling fans.");
  }));
  assert.equal((await getWebsiteArtwork({ section: "shop_highlights", artworkNumber: 2 })).status, "image_description_unavailable");
  assert.equal((await getWebsiteArtwork({ section: "shop_highlights", artworkNumber: 3 })).status, "artwork_not_found");
  assert.equal(image.mock.callCount(), 1);
  assert.equal(describe.mock.callCount(), 1);
});
