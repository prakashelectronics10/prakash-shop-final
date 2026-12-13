const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const express = require("express");
const Session = require("../models/CustomerAppSession");
const Account = require("../models/CustomerAppAccount");
const routes = require("../routes/customerAppRoutes");

test("saved addresses belong to the signed-in account and survive profile changes", async (t) => {
  const app = express();
  app.use(express.json(), routes);
  app.use((err, _req, res, _next) => res.sendStatus(err.statusCode || 500));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const account = new Account({ name: "Test", whatsappNumber: "9000000001" });
  const address = { name: "Guest", phone: "9000000002", address: "12 Test Road", pincode: "012345", landmark: "" };
  t.mock.method(Session, "findOne", () => ({ lean: async () => ({ account: account.id }) }));
  t.mock.method(Account, "findById", (id) => {
    assert.equal(id, account.id);
    return { select: async () => account };
  });
  const update = t.mock.method(Account, "findByIdAndUpdate", (id, change, options) => {
    assert.equal(id, account.id);
    assert.equal(options.runValidators, true);
    account.set(change.$set || change);
    assert.equal(account.validateSync(), undefined);
    return { select: async () => account };
  });
  const request = (body, auth = true, path = "/profile/address", method = "PUT") =>
    fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(auth && { Authorization: "Bearer " + "t".repeat(43) }) },
      body: JSON.stringify(body),
    });
  const profile = async () => (await (await request(undefined, true, "/profile", "GET")).json()).data;
  assert.equal((await profile()).savedAddress, null);
  assert.equal((await request(address, false)).status, 401);
  for (const invalid of [{ phone: "123" }, { pincode: "12345" }, { address: "  " }, { name: 1 },
    { landmark: "x".repeat(161) }, { account: "other" }, { whatsappNumber: address.phone }]) {
    assert.equal((await request({ ...address, ...invalid })).status, 400);
  }
  assert.equal(update.mock.callCount(), 0);
  const response = await request({ ...address, address: " 12 Test Road  " });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual((await response.json()).data.savedAddress, address);
  assert.equal((await request({ name: "New name" }, true, "/profile", "PATCH")).status, 200);
  assert.deepEqual((await profile()).savedAddress, address);
  const edited = { ...address, landmark: "Town hall" };
  assert.equal((await request(edited)).status, 200);
  assert.deepEqual(await profile(), { name: "New name", phone: "9000000001", avatar: "", savedAddress: edited });
});
