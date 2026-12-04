const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const env = require("../config/env");
const cloudinary = require("../services/cloudinaryService");
const Cleanup = require("../models/ContentImageCleanup");
const Product = require("../models/Product");
const ShopProduct = require("../models/ShopProduct");
const SiteContent = require("../models/SiteContent");
const Coupon = require("../models/Coupon");
const { withContentImageCleanup, processNextContentImageCleanup, clearReplacedImageId } = require("../services/contentImageCleanupService");

function mockRecords(t, records) {
  const previousCloud = env.cloudinary.cloudName;
  env.cloudinary.cloudName = "cleanup-fixture";
  t.after(() => { env.cloudinary.cloudName = previousCloud; });
  const modelFiles = fs.readdirSync(path.join(__dirname, "../models")).filter((filename) => filename !== "ContentImageCleanup.js");
  for (const filename of modelFiles) {
    const Model = require("../models/" + filename);
    const valuesAt = (value, fields) => {
      if (Array.isArray(value)) return value.flatMap((item) => valuesAt(item, fields));
      if (!fields.length) return [value];
      const [key, ...rest] = fields;
      return valuesAt(value?.[key], rest);
    };
    t.mock.method(Model, "find", (filter) => ({
      lean: () => ({
        maxTimeMS: async () => (records[Model.modelName] || []).filter((record) => filter.$or.some((part) => {
          const [[field, { $in: candidates }]] = Object.entries(part);
          return valuesAt(record, field.split(".")).some((value) => candidates.some((candidate) => (
            typeof value === "string" && (candidate instanceof RegExp ? candidate.test(value) : candidate === value)
          )));
        })),
      }),
    }));
  }
}

function mockQueue(t, events = []) {
  const jobs = [];
  t.mock.method(Cleanup, "create", async (data) => {
    const job = { ...data, _id: jobs.length + 1 };
    jobs.push(job);
    events.push("queued");
    return { ...job };
  });
  t.mock.method(Cleanup, "deleteOne", async ({ _id }) => jobs.splice(jobs.findIndex((job) => job._id === _id), 1));
  t.mock.method(Cleanup, "updateOne", async ({ _id }, { $set }) => Object.assign(jobs.find((job) => job._id === _id), $set));
  t.mock.method(Cleanup, "findOneAndUpdate", ({ nextAttemptAt }, { $set }) => ({
    lean: async () => {
      const job = jobs.find((item) => item.nextAttemptAt <= nextAttemptAt.$lte);
      return job ? { ...Object.assign(job, $set) } : null;
    },
  }));
  return jobs;
}

function cloudUrl(id, { cloud = "cleanup-fixture", transformation = "f_auto,q_auto/v123/" } = {}) {
  return "https://res.cloudinary.com/" + cloud + "/image/upload/" + transformation + id + ".webp";
}

test("deleting content removes its cover, service icon and variant images while preserving shared or foreign assets", async (t) => {
  const prefix = cloudinary.normalizeFolder("") + "/";
  const records = {
    Product: [{
      imageUrl: cloudUrl(prefix + "cover"),
      iconImageUrl: cloudUrl(prefix + "ac-icon"),
      gallery: [{ url: cloudUrl(prefix + "shared") }, { url: cloudUrl(prefix + "foreign", { cloud: "demo" }) }],
    }],
    ShopProduct: [{
      variantGroups: [{ options: [{ imageUrl: cloudUrl(prefix + "variant") }] }],
      variantCombinations: [{ imageUrl: cloudUrl(prefix + "shared", { transformation: "w_40/v42/" }) }],
    }],
  };
  mockRecords(t, records);
  const events = [];
  const jobs = mockQueue(t, events);
  const deleted = t.mock.method(cloudinary, "deleteImagesStrict", async () => { events.push("cloudinary"); });
  await withContentImageCleanup(Product, records.Product[0], null, async () => {
    events.push("database");
    records.Product = [];
  });
  assert.deepEqual(events, ["queued", "database", "cloudinary"]);
  assert.deepEqual(deleted.mock.calls[0].arguments[0], [prefix + "cover", prefix + "ac-icon"]);
  assert.equal(jobs.length, 0);

  await withContentImageCleanup(ShopProduct, records.ShopProduct[0], null, async () => { records.ShopProduct = []; });
  assert.deepEqual(deleted.mock.calls[1].arguments[0], [prefix + "variant", prefix + "shared"]);
});

test("retains a Spaces image after its last content reference is removed", async (t) => {
  const id = cloudinary.normalizeFolder("") + "/shared-space";
  const url = cloudUrl(id);
  const records = { Product: [{ imageUrl: url }], SpaceImage: [{ publicId: id, url }] };
  mockRecords(t, records);
  mockQueue(t);
  const deleted = t.mock.method(cloudinary, "deleteImagesStrict", async () => {});
  await withContentImageCleanup(Product, records.Product[0], null, async () => { records.Product = []; });
  assert.deepEqual(deleted.mock.calls[0].arguments[0], []);
});

test("deleted gallery items and URL-only coupon images are cleaned, with failed deletion retried from the saved job", async (t) => {
  const prefix = cloudinary.normalizeFolder("") + "/";
  const records = {
    SiteContent: [{ key: "gallery", value: { items: [
      { imageUrl: cloudUrl(prefix + "remove") }, { imageUrl: cloudUrl(prefix + "keep") },
    ] } }],
    Coupon: [{ bannerImageUrl: cloudUrl(prefix + "coupon") }],
  };
  mockRecords(t, records);
  const jobs = mockQueue(t);
  let fail = true;
  const deleted = t.mock.method(cloudinary, "deleteImagesStrict", async () => {
    if (fail) throw new Error("temporary provider outage");
  });
  const gallery = records.SiteContent[0];
  const updated = { value: { items: gallery.value.items.slice(1) } };
  await withContentImageCleanup(SiteContent, gallery, updated, async () => {
    records.SiteContent[0] = { ...gallery, ...updated };
  });
  assert.deepEqual(jobs.map(({ publicIds }) => publicIds), [[prefix + "remove"]]);

  fail = false;
  await processNextContentImageCleanup(new Date(Date.now() + 10 * 60_000));
  assert.equal(jobs.length, 0);
  assert.deepEqual(deleted.mock.calls.map(({ arguments }) => arguments[0]), [[prefix + "remove"], [prefix + "remove"]]);

  await withContentImageCleanup(Coupon, records.Coupon[0], null, async () => { records.Coupon = []; });
  assert.deepEqual(deleted.mock.calls[2].arguments[0], [prefix + "coupon"]);
});

test("a cleanup job from an interrupted mutation leaves images still present on the content alone", async (t) => {
  const imageUrl = cloudUrl("catalog-interrupted");
  const records = { Product: [{ imageUrl }] };
  mockRecords(t, records);
  const jobs = mockQueue(t);
  const deleted = t.mock.method(cloudinary, "deleteImagesStrict", async () => {});
  await assert.rejects(withContentImageCleanup(Product, records.Product[0], null, async () => {
    throw new Error("interrupted");
  }), /interrupted/);
  assert.equal(jobs.length, 1);
  await processNextContentImageCleanup(new Date(Date.now() + 10 * 60_000));
  assert.deepEqual(deleted.mock.calls[0].arguments[0], []);
  assert.equal(jobs.length, 0);
  assert.deepEqual(clearReplacedImageId({ imageUrl, imagePublicId: "old" }, { imageUrl: "" }), {
    imageUrl: "", imagePublicId: "",
  });
});

test("Cloudinary deletion invalidates cached copies and accepts an already-removed asset", async (t) => {
  const credentials = { ...env.cloudinary };
  Object.assign(env.cloudinary, { cloudName: "cleanup-fixture", apiKey: "fixture-key", apiSecret: "fixture-secret" });
  t.after(() => Object.assign(env.cloudinary, credentials));
  const { cloudinary: sdk } = require("../config/cloudinary");
  const destroy = t.mock.method(sdk.uploader, "destroy", (id, options, callback) => {
    assert.equal(id, "catalog-image");
    assert.equal(options.resource_type, "image");
    assert.equal(options.invalidate, true);
    callback(null, { result: "not found" });
  });
  await cloudinary.deleteImagesStrict(["catalog-image"]);
  assert.equal(destroy.mock.callCount(), 1);
});
