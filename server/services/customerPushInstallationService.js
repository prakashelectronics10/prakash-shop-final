const AppError = require("../utils/AppError");
const Installation = require("../models/CustomerPushInstallation");
const { hashCustomerSecret } = require("./customerAppSessionService");

const opaqueId = /^[\w-]{20,128}$/;
const installationSecret = /^[\w-]{32,256}$/;
const registrationToken = /^[\w:-]{20,4096}$/;
let installationIndexes;

function ensureInstallationIndexes() {
  // Production disables Mongoose autoIndex. Every bind waits for the unique token index.
  installationIndexes ||= Installation.createIndexes().catch((error) => {
    installationIndexes = null;
    throw error;
  });
  return installationIndexes;
}

function installationKey(id, secret) {
  if (typeof id !== "string" || !opaqueId.test(id) ||
      typeof secret !== "string" || !installationSecret.test(secret)) {
    throw new AppError("Invalid push installation.", 400);
  }
  return { _id: id, secretHash: hashCustomerSecret(secret) };
}

async function unbindInstallation(id, secret) {
  const key = installationKey(id, secret);
  await Installation.updateOne(key, { $unset: { account: "", session: "", bindingId: "" } });
}

async function bindInstallation(id, payload, session) {
  if (!session) return unbindInstallation(id, payload?.secret);
  const { token, secret, bindingId } = payload || {};
  const key = installationKey(id, secret);
  if (typeof token !== "string" || !registrationToken.test(token) ||
      typeof bindingId !== "string" || !opaqueId.test(bindingId)) {
    throw new AppError("Invalid push installation.", 400);
  }
  await ensureInstallationIndexes();
  try {
    await Installation.updateOne(key, {
      $set: { token, account: session.account, session: session._id, bindingId },
    }, { upsert: true, runValidators: true });
  } catch (error) {
    // A token cannot move to another installation, and a secret is required to change an existing installation.
    if (error.code === 11000) throw new AppError("This push installation is already registered.", 409);
    throw error;
  }
}

async function revokeSessionInstallations(session) {
  await Installation.updateMany({ session }, { $unset: { account: "", session: "", bindingId: "" } });
}

module.exports = { bindInstallation, ensureInstallationIndexes, unbindInstallation, revokeSessionInstallations };
