const express = require("express");
const rateLimit = require("express-rate-limit");
const { publicInvoicePdf } = require("../controllers/invoiceController");

const router = express.Router();

const invoiceLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });
router.get("/:token/pdf", invoiceLimiter, publicInvoicePdf);

module.exports = router;
