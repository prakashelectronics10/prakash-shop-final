const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const app = require("../app");

async function withServer(run) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address();
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("catalogues do not advertise AMP URLs when the database is disconnected", async () => {
  await withServer(async (baseUrl) => {
    const products = await fetch(`${baseUrl}/products`).then((response) => response.text());
    const wiring = await fetch(`${baseUrl}/wiring-parts`).then((response) => response.text());
    assert.doesNotMatch(products, /rel="amphtml"/);
    assert.doesNotMatch(wiring, /rel="amphtml"/);
  });
});

test("AMP catalogue route is retryable when the database is disconnected", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/amp/products`);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("retry-after"), "60");
    assert.equal(response.headers.get("cache-control"), "no-store");
  });
});

test("Pulse AI server metadata uses the requested optimized title and description", async () => {
  await withServer(async (baseUrl) => {
    const html = await fetch(`${baseUrl}/pulse-ai`).then((response) => response.text());
    assert.match(html, /<title>Pulse AI by Prakash Electronics \| Prakash Electronics and Electricals<\/title>/);
    assert.match(html, /<meta name="description" content="Pulse AI helps you find suitable electronics products, wiring accessories, repair guidance, offers, and service-booking options from Prakash Electronics\." \/>/);
  });
});
