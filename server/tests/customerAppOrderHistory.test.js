const assert = require("node:assert/strict");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const env = require("../config/env");
const Session = require("../models/CustomerAppSession");
const Account = require("../models/CustomerAppAccount");
const { createAppOrderHistoryCredentials, verifiedOrderHistoryNumber } = require("../services/customerWhatsAppOtpService");

test("app order history uses the verified session's account and stops working after logout", async (t) => {
  const previousSecret = env.jwtSecret;
  env.jwtSecret = "synthetic-app-history-test-signing-secret";
  t.after(() => { env.jwtSecret = previousSecret; });
  const sessionId = "a".repeat(24);
  const accountId = "b".repeat(24);
  let signedIn = true;
  const result = (value) => ({ select: () => ({ lean: async () => value }) });
  t.mock.method(Session, "findById", (id) => {
    assert.equal(id, sessionId);
    return result(signedIn ? { account: accountId } : null);
  });
  t.mock.method(Account, "findById", (id) => {
    assert.equal(id, accountId);
    return result({ whatsappNumber: "9000000001" });
  });

  const credentials = createAppOrderHistoryCredentials(sessionId);
  assert.equal(await verifiedOrderHistoryNumber({ ...credentials, whatsappNumber: "9000000002" }), "9000000001");
  const unscoped = jwt.sign({}, env.jwtSecret, { subject: sessionId, expiresIn: 100 });
  await assert.rejects(verifiedOrderHistoryNumber({ appHistoryToken: unscoped }), { statusCode: 401 });
  signedIn = false;
  await assert.rejects(verifiedOrderHistoryNumber(credentials), { statusCode: 401 });
});
