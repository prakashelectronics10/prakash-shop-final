const { createHash } = require("node:crypto");
const Session = require("../models/CustomerAppSession");
const AppError = require("../utils/AppError");

const hashCustomerSecret = (value) => createHash("sha256").update(value).digest("hex");

async function resolveCustomerSession(req, { optional = false } = {}) {
  const authorization = req.get?.("authorization") || req.headers?.authorization || "";
  if (!authorization && optional) return null;
  const token = /^Bearer ([\w-]{43})$/.exec(authorization)?.[1];
  const session = token && await Session.findOne({ tokenHash: hashCustomerSecret(token) }).lean();
  if (!session) throw new AppError("Sign in to access your account.", 401);
  return session;
}

module.exports = { hashCustomerSecret, resolveCustomerSession };
