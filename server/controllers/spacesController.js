const { z } = require("zod");
const spaces = require("../services/spacesService");
const asyncHandler = require("../utils/asyncHandler");
const AppError = require("../utils/AppError");

const assetId = z.string().regex(/^[a-z0-9_-]{1,80}$/i);
const title = z.string().trim().min(1).max(120);
const altText = z.string().trim().max(240).default("");

function input(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError("Check the image name, alt text, or selection and try again.", 400);
  return result.data;
}

function send(res, data, status = 200) {
  return res.set("Cache-Control", "private, no-store").status(status).json({ success: true, data });
}

function imageBuffer(req) {
  if (!req.file) throw new AppError("Choose an image file.", 400);
  return req.file.buffer;
}

const list = asyncHandler(async (req, res) => {
  const filters = input(z.object({ query: z.string().trim().max(100).optional(), cursor: z.string().max(2048).optional() }), req.query);
  return send(res, await spaces.listImages(filters));
});

const add = asyncHandler(async (req, res) => {
  const { name, alt } = input(z.object({ name: title.optional(), alt: altText }), req.body);
  const defaultName = req.file?.originalname?.replace(/\.[^.]+$/, "").trim().slice(0, 120) || "Untitled image";
  return send(res, await spaces.addImage({ buffer: imageBuffer(req), name: name || defaultName, alt }), 201);
});

const edit = asyncHandler(async (req, res) => {
  const fields = input(z.object({ name: title, alt: altText }), req.body);
  return send(res, await spaces.editImage(input(assetId, req.params.id), fields));
});

const replace = asyncHandler(async (req, res) => {
  const { version } = input(z.object({ version: z.string().regex(/^\d{1,20}$/) }), req.body);
  return send(res, await spaces.replaceImage(input(assetId, req.params.id), { buffer: imageBuffer(req), version }));
});

const select = asyncHandler(async (req, res) => send(res, await spaces.selectImage(input(assetId, req.params.id))));

module.exports = { list, add, edit, replace, select };
