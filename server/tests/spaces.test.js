const test = require("node:test");
const assert = require("node:assert/strict");
const env = require("../config/env");
env.cloudinary.cloudName = "spaces-test";
env.cloudinary.apiKey = "test-key";
env.cloudinary.apiSecret = "test-secret";
const { cloudinary } = require("../config/cloudinary");
const spaces = require("../services/spacesService");
const SpaceImage = require("../models/SpaceImage");

const asset = {
  asset_id: "fixture",
  public_id: "existing/media/fan",
  resource_type: "image",
  type: "upload",
  format: "png",
  version: 101,
  secure_url: "https://res.cloudinary.com/spaces-test/image/upload/v101/existing/media/fan.png",
  context: { custom: { spaces_name: "Ceiling fan", alt: "White ceiling fan" } },
  tags: ["fan"],
};

test("reusing an image preserves the existing asset identity and adds a cleanup reference", async (t) => {
  t.mock.method(cloudinary.api, "resource_by_asset_id", async () => asset);
  const update = t.mock.method(SpaceImage, "updateOne", async () => {});
  const selected = await spaces.selectImage(asset.asset_id);
  assert.equal(selected.publicId, asset.public_id);
  assert.equal(selected.alt, "White ceiling fan");
  assert.doesNotMatch(selected.url, /\/v101\//);
  assert.deepEqual(update.mock.calls[0].arguments, [
    { _id: asset.asset_id }, { $set: { publicId: asset.public_id, url: selected.url } }, { upsert: true },
  ]);
});

test("replacement uploads to the exact public ID, keeps its format, and invalidates the CDN", async (t) => {
  t.mock.method(cloudinary.api, "resource_by_asset_id", async () => asset);
  const upload = t.mock.method(cloudinary.uploader, "upload_stream", (options, callback) => ({
    end: () => callback(null, { ...asset, version: 102, secure_url: asset.secure_url.replace("v101", "v102") }),
  }));
  await assert.rejects(spaces.replaceImage(asset.asset_id, { buffer: Buffer.from("new"), version: "100" }), { statusCode: 409 });
  assert.equal(upload.mock.callCount(), 0);
  const selected = await spaces.replaceImage(asset.asset_id, { buffer: Buffer.from("new"), version: "101" });
  const options = upload.mock.calls[0].arguments[0];
  assert.equal(options.public_id, asset.public_id);
  assert.equal(options.folder, undefined);
  assert.equal(options.overwrite, true);
  assert.equal(options.invalidate, true);
  assert.equal(options.format, "png");
  assert.equal(selected.id, asset.asset_id);
  assert.match(selected.previewUrl, /\/v102\//);
});

test("restricted Cloudinary images cannot be reused in public fields", async (t) => {
  t.mock.method(cloudinary.api, "resource_by_asset_id", async () => ({ ...asset, access_control: [{ access_type: "token" }] }));
  const update = t.mock.method(SpaceImage, "updateOne", async () => {});
  await assert.rejects(spaces.selectImage(asset.asset_id), { statusCode: 422 });
  assert.equal(update.mock.callCount(), 0);
});
