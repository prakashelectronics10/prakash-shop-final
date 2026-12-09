const test = require("node:test");
const assert = require("node:assert/strict");
const { inlineProductImages } = require("../services/pulseAIInlineProductImages");

test("inline presentation metadata includes screenshot product variants from the catalog without depending on ranking", () => {
  const products = [
    { _id: "a", slug: "polar-fan", name: "Polar Megamite Ceiling Fan – 400 RPM with 2 years of warranty.", imageUrl: "/fan.webp" },
    { _id: "b", slug: "sound-box", name: "Bluetooth sound box", imageUrl: "/box.webp" },
    { _id: "c", slug: "pink-retro", name: "MZ Pink Retro Wireless Bluetooth Speaker 5W with TWS & TF Card Support", images: [{ url: "/retro.webp" }] },
    { _id: "d", slug: "speaker-mic", name: "Bluetooth speaker with Mic", imageUrl: "/mic.webp" },
    { _id: "e", slug: "wireless-bluetooth-speaker", name: "Wireless bluetooth speaker", imageUrl: "/unrelated.webp" },
  ];
  const reply = [
    "1. **Polar Megamite Ceiling Fan – 400 RPM (Brown)** ⚡",
    "2. **Bluetooth sound box (MZ A005) 📻**",
    "3. **MZ Pink Retro Wireless Bluetooth Speaker 5W** 📻💖",
    "4. **Bluetooth speaker with Mic (24 Energy Party Mic 124)** 🎤✨",
    "- Price: ₹799",
  ].join("\n");
  assert.deepEqual(inlineProductImages(reply, products).map(({ slug, imageUrl }) => [slug, imageUrl]), [
    ["polar-fan", "/fan.webp"], ["sound-box", "/box.webp"], ["pink-retro", "/retro.webp"], ["speaker-mic", "/mic.webp"],
  ]);
  assert.deepEqual(inlineProductImages("1. Check your budget first.\n2. Book your AC repair.", products), []);
});

test("verified product links preserve identity and same-prefix candidates remain available for disambiguation", () => {
  const products = [
    { _id: "1", slug: "brand-cooler-20", name: "Brand Desert Air Cooler 20L", imageUrl: "/20.webp" },
    { _id: "2", slug: "brand-cooler-40", name: "Brand Desert Air Cooler 40L", imageUrl: "/40.webp" },
    { _id: "3", slug: "speaker", name: "Speaker", imageUrl: "/speaker.webp" },
  ];
  assert.deepEqual(inlineProductImages("1. **Brand Desert Air Cooler**\n2. [Compact sound](/product/speaker)", products).map((p) => p.slug), [
    "brand-cooler-20", "brand-cooler-40", "speaker",
  ]);
});
