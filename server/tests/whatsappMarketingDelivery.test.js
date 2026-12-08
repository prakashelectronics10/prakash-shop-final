const test = require("node:test");
const assert = require("node:assert/strict");
const cloud = require("../services/whatsappCloudApiService");

test("offer broadcasts use an approved template from the sending WhatsApp account", async (t) => {
  const previousTemplateId = process.env.WHATSAPP_MARKETING_TEMPLATE_ID;
  const previousPlainId = process.env.WHATSAPP_MARKETING_NO_CODE_TEMPLATE_ID;
  delete process.env.WHATSAPP_MARKETING_TEMPLATE_ID;
  delete process.env.WHATSAPP_MARKETING_NO_CODE_TEMPLATE_ID;
  t.after(() => {
    if (previousTemplateId === undefined) delete process.env.WHATSAPP_MARKETING_TEMPLATE_ID;
    else process.env.WHATSAPP_MARKETING_TEMPLATE_ID = previousTemplateId;
    if (previousPlainId === undefined) delete process.env.WHATSAPP_MARKETING_NO_CODE_TEMPLATE_ID;
    else process.env.WHATSAPP_MARKETING_NO_CODE_TEMPLATE_ID = previousPlainId;
  });

  const primaryId = "1629431965178624";
  const plainId = "1629431965178625";
  const account = { businessAccountId: "123", phoneNumberId: "456", accessToken: "test-token" };
  const offer = {
    title: "Speaker deals",
    description: "Latest speakers\non sale.",
    offerUrlSuffix: "64f456637c6ae3ab2e916140",
    imageUrl: "/seed-assets/offers/speakers.jpg",
    code: "AUDIO10",
  };
  const urlButton = { type: "URL", url: "https://prakashshop.in/updates/{{1}}" };
  const couponButton = { type: "COPY_CODE" };
  const makeTemplate = (id, buttons) => ({
    id, name: id === primaryId ? "offers_with_coupon" : "offers_plain", language: "en_US", category: "MARKETING",
    status: "APPROVED", components: [
      { type: "HEADER", format: "IMAGE" },
      { type: "BODY", text: "Offer — {{1}}\nDetails — {{2}}\nTap View Offer." },
      { type: "BUTTONS", buttons },
    ],
  });
  const liveUrlButton = { ...urlButton, url: "https://prakashshop.in/updates/%7B%7B1%7D%7D{{1}}" };
  const marketingTemplate = makeTemplate(primaryId, [liveUrlButton, couponButton]);
  const plainTemplate = makeTemplate(plainId, [urlButton]);
  const requested = [];
  t.mock.method(cloud, "graphRequest", async (request) => {
    requested.push(request);
    assert.equal(request.method, "GET");
    assert.equal(request.accessToken, "test-token");
    if (!request.path) {
      const identity = request.businessAccountId === plainId ? plainTemplate : marketingTemplate;
      return { id: identity.id, name: identity.name };
    }
    assert.equal(request.path, "message_templates");
    const resolved = request.query.name === plainTemplate.name ? plainTemplate : marketingTemplate;
    return { data: request.businessAccountId === account.businessAccountId ? [resolved] : [] };
  });
  const send = t.mock.method(cloud, "sendTemplateMessage", async () => ({ messages: [{ id: "wamid.test" }] }));
  const {
    buildMarketingComponents, loadMarketingTemplate, sendMarketingTemplate,
  } = require("../services/whatsappMarketingDeliveryService");

  const approved = await loadMarketingTemplate(account);
  assert.equal(approved.id, primaryId);
  assert.equal(approved.name, "offers_with_coupon");
  assert.equal(approved.language, "en_US");
  assert.equal(approved.canSend, true);
  assert.equal(approved.copyCode, true);
  assert.equal(requested.length, 2);
  assert.equal(await loadMarketingTemplate(account), approved);
  assert.equal(requested.length, 2);

  await sendMarketingTemplate({ account, template: approved, number: "919999999999", ...offer });
  assert.deepEqual(send.mock.calls[0].arguments[0], {
    accessToken: account.accessToken, phoneNumberId: account.phoneNumberId, to: "919999999999",
    templateName: marketingTemplate.name, languageCode: marketingTemplate.language, components: [
      { type: "header", parameters: [{ type: "image", image: { link: "https://prakashshop.in/seed-assets/offers/speakers.jpg" } }] },
      { type: "body", parameters: [{ type: "text", text: "Speaker deals" }, { type: "text", text: "Latest speakers on sale." }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: offer.offerUrlSuffix }] },
      { type: "button", sub_type: "copy_code", index: "1", parameters: [{ type: "coupon_code", coupon_code: "AUDIO10" }] },
    ],
  });
  assert.throws(() => buildMarketingComponents({ template: approved, ...offer, code: "" }), /coupon code/i);
  assert.throws(() => buildMarketingComponents({ template: approved, ...offer, offerUrlSuffix: "../contact" }), /published offer/i);
  assert.throws(() => buildMarketingComponents({ template: approved, ...offer, description: "X".repeat(1024) }), /shorten/i);

  const otherAccount = { ...account, businessAccountId: "321", phoneNumberId: "654" };
  assert.equal((await loadMarketingTemplate(otherAccount)).status, "NOT_IN_ACCOUNT");
  await assert.rejects(sendMarketingTemplate({ account: otherAccount, template: approved, number: "919999999999", ...offer }), /different business account/i);
  assert.equal(send.mock.callCount(), 1);

  assert.equal((await loadMarketingTemplate(account, { withoutCode: true })).status, "NOT_CONFIGURED");
  process.env.WHATSAPP_MARKETING_NO_CODE_TEMPLATE_ID = plainId;
  const plain = await loadMarketingTemplate(account, { withoutCode: true });
  assert.equal(plain.canSend, true);
  assert.equal(plain.copyCode, false);
  assert.equal(plain.id, plainId);
  assert.deepEqual(buildMarketingComponents({ template: plain, ...offer, code: "" }).map(({ sub_type }) => sub_type), [undefined, undefined, "url"]);

  marketingTemplate.status = "PENDING";
  const pending = await loadMarketingTemplate(account, { refresh: true });
  assert.equal(pending.canSend, false);
  assert.equal(pending.status, "PENDING");
  await assert.rejects(sendMarketingTemplate({ account, template: pending, number: "919999999999", ...offer }), /approved, compatible/i);
  assert.equal(send.mock.callCount(), 1);
});
