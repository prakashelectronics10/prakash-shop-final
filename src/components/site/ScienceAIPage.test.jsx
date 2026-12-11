import { act } from "react";
import { createRoot } from "react-dom/client";
import { apiRequest } from "../../api/client";
import { cacheSentImages, restoreSentImages, removeCachedImages } from "../../utils/pulseImageHistory";
import { CartProvider } from "../../context/CartContext";
import { ScienceAIPage } from "./ScienceAIPage";

jest.mock("../../utils/pulseImageHistory", () => ({
  cacheSentImages: jest.fn().mockResolvedValue(undefined),
  restoreSentImages: jest.fn().mockResolvedValue(new Map()),
  removeCachedImages: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("./PulseOrbAnimation", () => ({ PulseOrbAnimation: () => null }));
jest.mock("../../api/client", () => ({
  ...jest.requireActual("../../api/client"),
  apiRequest: jest.fn(),
}));

beforeEach(() => {
  cacheSentImages.mockResolvedValue(undefined);
  restoreSentImages.mockResolvedValue(new Map());
  removeCachedImages.mockResolvedValue(undefined);
});

test("renders shop, product and service link chips without a SiteDataProvider", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const storageKey = "prakash:pulse-ai-sessions:v2";
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldScrollIntoView = HTMLElement.prototype.scrollIntoView;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLElement.prototype.scrollIntoView = jest.fn();
  apiRequest.mockResolvedValueOnce({ data: { products: [
    { slug: "ac_repair", iconImageUrl: "/ac-icon.webp", imageUrl: "/ac-cover.webp" },
  ] } });
  sessionStorage.setItem(storageKey, JSON.stringify({
    activeSessionId: "test-chat",
    sessions: [{
      id: "test-chat",
      messages: [
        { role: "user", text: "Show me the shop links." },
        {
          role: "ai",
          text: [
            "[Book Repair](/booking) · **[Service details](/learn-more?service=ac_repair)** · https://example.com/user_guide. Or go to /contact. [Invalid](javascript:alert(1))",
            "- **Instagram:** [Prakash Electronics Instagram](https://www.instagram.com/prakash_electronics1?ps",
            "",
            "  ln=example%2Bvalue&source=chat)",
            "- Keep this as a separate bullet.",
            "## Speaker prices",
            "1. **Speaker** (`Rs. 849`) or ₹1,249.50. Offer 40% Off, model `MZ M12VP`, battery at 80%.",
            "2. **Microphone** (`Rs. 799`) or INR 899/-. **12.5% discount** or `15% की छूट`.",
          ].join("\n"),
          linkCards: [
            { title: "Shop Products", url: "/products" },
            { title: "Home", url: "/", imageUrl: "https://example.com/shop-og.jpg" },
            { title: "AC Repair", url: "/learn-more?service=ac_repair", imageUrl: "/ac-cover.webp" },
            { title: "Speaker", url: "/product/mini-pocket-speaker", kind: "product", imageUrl: "/speaker.webp" },
          ],
        },
      ],
    }],
  }));

  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));

    const chips = [...container.querySelectorAll(".ai-website-link-chip")];
    expect(chips.map((chip) => [chip.querySelector("strong").textContent, chip.getAttribute("href")])).toEqual([
      ["Shop Products", "/products"],
      ["Home", "/"],
      ["AC Repair", "/learn-more?service=ac_repair"],
      ["Speaker", "/product/mini-pocket-speaker"],
    ]);
    expect(chips[0].querySelector("img").getAttribute("src")).toBe(
      `${window.location.origin}/og-image-shop-products.jpg?v=20260910-mobile`,
    );
    expect(chips[1].querySelector("img").getAttribute("src")).toBe("https://example.com/shop-og.jpg");
    expect(chips[2].querySelector("img.is-service-icon").getAttribute("src")).toBe(`${window.location.origin}/ac-icon.webp`);
    expect(chips[3].querySelector("img").getAttribute("src")).toBe(`${window.location.origin}/speaker.webp`);
    expect(container.querySelector(".ai-message.user .ai-avatar")).toBeNull();
    expect([...container.querySelectorAll(".ai-response-link")].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Book Repair", "/booking"],
      ["Service details", "/learn-more?service=ac_repair"],
      ["https://example.com/user_guide", "https://example.com/user_guide"],
      ["/contact", "/contact"],
      ["Prakash Electronics Instagram", "https://www.instagram.com/prakash_electronics1?psln=example%2Bvalue&source=chat"],
    ]);
    expect(container.querySelectorAll(".ai-md-list-item")).toHaveLength(4);
    expect(container.querySelector(".ai-md-heading[role=heading]").textContent).toBe("Speaker prices");
    expect([...container.querySelectorAll(".ai-md-price")].map((price) => price.textContent)).toEqual([
      "Rs. 849", "₹1,249.50", "Rs. 799", "INR 899/-",
    ]);
    expect([...container.querySelectorAll(".ai-md-discount")].map((chip) => chip.textContent)).toEqual([
      "40% Off", "12.5% discount", "15% की छूट",
    ]);
    expect(container.querySelector(".ai-formatted-text code").textContent).toBe("MZ M12VP");
    expect(container.textContent).not.toContain("ln=example");

    const thumbnail = chips[1].querySelector(".ai-website-link-thumbnail");
    act(() => thumbnail.querySelector("img").dispatchEvent(new Event("error")));
    expect(thumbnail.querySelector("img.is-favicon")).not.toBeNull();
    act(() => thumbnail.querySelector("img").dispatchEvent(new Event("error")));
    expect(thumbnail.querySelector("svg")).not.toBeNull();
  } finally {
    act(() => root.unmount());
    sessionStorage.removeItem(storageKey);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
    HTMLElement.prototype.scrollIntoView = oldScrollIntoView;
  }
});

test("reveals the reply immediately in chunks, then shows its link chips", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldScrollIntoView = HTMLElement.prototype.scrollIntoView;
  const oldUrl = window.location.href;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLElement.prototype.scrollIntoView = jest.fn();
  jest.useFakeTimers();
  window.history.replaceState({}, "", "/pulse-ai#catalog-search");
  sessionStorage.setItem("prakash:pulse-ai-catalog-prompt", "Show products");
  const answer = "Here are some useful pages for browsing products and booking repairs.";
  apiRequest.mockResolvedValueOnce({ data: {
    response: answer,
    linkCards: [{ title: "Shop Products", url: "/products" }],
    suggestions: [
      { name: "Speaker", component: "Suggested", slug: "speaker", imageUrl: "/speaker.webp", available: true, price: 849, ratingSummary: { average: 4.5, total: 12 } },
      { name: "Cable", component: "Suggested", slug: "cable", imageUrl: "/cable.webp", available: true, price: 49, ratingSummary: { average: null, total: 0 } },
      { name: "Bulb", component: "Suggested", slug: "bulb", imageUrl: "/bulb.webp", available: true, price: 99 },
    ],
  } });

  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const reply = container.querySelector('[aria-label="Pulse AI response"]');
    expect(reply.querySelector(".ai-message-body").textContent.trim()).toBe("Here are some");
    expect(reply.getAttribute("aria-busy")).toBe("true");
    expect(reply.querySelector(".ai-website-link-chip")).toBeNull();
    expect(container.querySelector("textarea").disabled).toBe(false);

    act(() => jest.advanceTimersByTime(1200));
    expect(reply.querySelector(".ai-message-body").textContent).toBe(answer);
    expect(reply.querySelector(".ai-website-link-chip").getAttribute("href")).toBe("/products");
    const productImages = [...reply.querySelectorAll(".ai-suggestion-image")];
    expect(productImages.map((image) => image.querySelector(".product-rating-badge")?.getAttribute("aria-label"))).toEqual([
      "4.5 out of 5 from 12 ratings", undefined, undefined,
    ]);
  } finally {
    act(() => root.unmount());
    jest.useRealTimers();
    sessionStorage.removeItem("prakash:pulse-ai-sessions:v2");
    sessionStorage.removeItem("prakash:pulse-ai-catalog-prompt");
    window.history.replaceState({}, "", oldUrl);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
    HTMLElement.prototype.scrollIntoView = oldScrollIntoView;
  }
});

test("service detail chips use the service's own image or configured icon", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const key = "prakash:pulse-ai-sessions:v2";
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldScrollIntoView = HTMLElement.prototype.scrollIntoView;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLElement.prototype.scrollIntoView = jest.fn();
  sessionStorage.setItem(key, JSON.stringify({ activeSessionId: "repair-links", sessions: [{ id: "repair-links", messages: [
    { role: "user", text: "I need AC and TV repair" },
    { role: "ai", text: "Here are the service details.", linkCards: [
      { title: "AC Repair", url: "/learn-more?service=ac%20repair", kind: "service", imageUrl: "/ac-service.webp", iconName: "AirVent" },
      { title: "TV Repair", url: "/learn-more?service=tv-repair", kind: "service", iconName: "Tv" },
    ] },
  ] }] }));

  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const ac = container.querySelector('[aria-label="Learn more about AC Repair"]');
    expect(ac.getAttribute("href")).toBe("/learn-more?service=ac%20repair");
    expect(ac.querySelector(".ai-website-link-action").textContent).toBe("Learn More");
    expect(ac.querySelector("img.is-service-icon").getAttribute("src")).toBe(`${window.location.origin}/ac-service.webp`);
    act(() => ac.querySelector("img").dispatchEvent(new Event("error")));
    expect(ac.querySelector(".lucide-air-vent")).not.toBeNull();
    expect(container.querySelector('[aria-label="Learn more about TV Repair"] .lucide-tv')).not.toBeNull();
  } finally {
    act(() => root.unmount());
    sessionStorage.removeItem(key);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
    HTMLElement.prototype.scrollIntoView = oldScrollIntoView;
  }

});

test("the suggestion link sends its greeting once in a new chat", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const oldUrl = window.location.href;
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldScrollIntoView = HTMLElement.prototype.scrollIntoView;
  const storageKey = "prakash:pulse-ai-sessions:v2";
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLElement.prototype.scrollIntoView = jest.fn();
  jest.useFakeTimers();
  window.history.replaceState({}, "", "/pulse-ai#say-hello");
  sessionStorage.setItem(storageKey, JSON.stringify({
    activeSessionId: "existing-chat",
    sessions: [{ id: "existing-chat", messages: [{ role: "user", text: "My existing chat" }] }],
  }));
  apiRequest.mockClear();
  apiRequest.mockResolvedValueOnce({ data: { response: "I can help with products and repair bookings." } });

  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest.mock.calls[0][0]).toBe("/science-ai/chat");
    const request = JSON.parse(apiRequest.mock.calls[0][1].body);
    expect(request.message).toBe("Hi Pulse AI! What can you help me with?");
    expect(request.sessionId).not.toBe("existing-chat");
    expect(window.location.hash).toBe("");
  } finally {
    act(() => root.unmount());
    jest.useRealTimers();
    sessionStorage.removeItem(storageKey);
    window.history.replaceState({}, "", oldUrl);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
    HTMLElement.prototype.scrollIntoView = oldScrollIntoView;
  }
});

test("numbered product results use their own main image without changing other numbered text", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const storageKey = "prakash:pulse-ai-sessions:v2";
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldScrollIntoView = HTMLElement.prototype.scrollIntoView;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLElement.prototype.scrollIntoView = jest.fn();
  sessionStorage.setItem(storageKey, JSON.stringify({
    activeSessionId: "product-thumbnails",
    sessions: [{
      id: "product-thumbnails",
      messages: [
        { role: "user", text: "1. Speaker" },
        {
          role: "ai",
          text: [
            "1. **Speaker** – ₹849",
            "2. Polar Ceiling Fan: ₹1,500",
            "3. [Compact speaker](/product/mz-mini) – ₹700",
            "4. Check your budget first.",
            "5. Speaker Stand – ₹200",
            "6. **No Photo**",
            "7. **Shared Name**",
            "8. **USB Cable**",
            "- Keep this as a regular bullet.",
          ].join("\n"),
          suggestions: [
            { name: "Polar Ceiling Fan", slug: "polar-fan", imageUrl: "/fan.webp", available: true },
            { name: "MZ Mini Speaker", slug: "mz-mini", imageUrl: "/mini.webp", available: true },
            { name: "Speaker", slug: "speaker", imageUrl: "/speaker.webp", available: true },
            { name: "No Photo", slug: "no-photo", available: true },
            { name: "Shared Name", slug: "shared-one", component: "First", imageUrl: "/one.webp", available: true },
            { name: "Shared Name", slug: "shared-two", component: "Second", imageUrl: "/two.webp", available: true },
          ],
          linkCards: [
            { title: "Speaker", url: "/product/speaker", kind: "product", imageUrl: "/speaker.webp" },
            { title: "USB Cable", url: "/product/usb-cable", kind: "product", imageUrl: "/cable.webp" },
          ],
        },
      ],
    }],
  }));

  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const reply = container.querySelector('[aria-label="Pulse AI response"]');
    const rows = [...reply.querySelectorAll(".ai-formatted-text .numbered")];
    expect(rows.map((row) => row.querySelector(".ai-md-product-thumbnail img")?.getAttribute("src") || row.firstElementChild.textContent)).toEqual([
      "/speaker.webp", "/fan.webp", "/mini.webp", "4.", "5.", "6.", "7.", "/cable.webp",
    ]);
    expect(rows[0].querySelector("strong").textContent).toBe("Speaker");
    expect(rows[0].querySelector(".ai-md-price").textContent).toBe("₹849");
    expect(rows[2].querySelector("a").getAttribute("href")).toBe("/product/mz-mini");
    expect(container.querySelector(".ai-message.user .numbered").firstElementChild.textContent).toBe("1.");
    expect(reply.querySelector(".ai-md-list-item:not(.numbered)").firstElementChild.textContent).toBe("•");
    expect(reply.querySelectorAll(".ai-suggestion-card")).toHaveLength(6);
    expect(reply.querySelectorAll(".ai-website-link-chip")).toHaveLength(2);
    const image = rows[0].querySelector("img");
    expect(image.getAttribute("width")).toBe("72");
    expect(image.getAttribute("height")).toBe("54");
    act(() => image.dispatchEvent(new Event("error")));
    expect(rows[0].querySelector(".ai-md-product-thumbnail").textContent).toBe("1.");
    expect(rows[0].querySelector("img")).toBeNull();
  } finally {
    act(() => root.unmount());
    sessionStorage.removeItem(storageKey);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
    HTMLElement.prototype.scrollIntoView = oldScrollIntoView;
  }
});

test("shows thumbnails for real catalog names paraphrased like the mobile screenshots", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const storageKey = "prakash:pulse-ai-sessions:v2";
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldScrollIntoView = HTMLElement.prototype.scrollIntoView;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  HTMLElement.prototype.scrollIntoView = jest.fn();

  const fan = { name: "Polar Megamite Ceiling Fan – 400 RPM with 2 years of warranty.", slug: "polar-megamite-ceiling-fan-brown", imageUrl: "/fan-main.webp", available: true };
  const retro = { name: "MZ Pink Retro Wireless Bluetooth Speaker 5W with TWS & TF Card Support", slug: "mz-pink-retro-wireless-bluetooth-speaker-5w", imageUrl: "/retro-main.webp", available: true };
  const box = { name: "Bluetooth sound box", slug: "sound-box", imageUrl: "/sound-box-main.webp", available: true };
  const mic = { name: "Bluetooth speaker with Mic", slug: "speaker-mic", imageUrl: "/mic-main.webp", available: true };

  sessionStorage.setItem(storageKey, JSON.stringify({
    activeSessionId: "mobile-product-headings",
    sessions: [{
      id: "mobile-product-headings",
      messages: [
        { role: "user", text: "Show ceiling fans and speakers" },
        { role: "ai", text: [
          "1. **Polar Megamite Ceiling Fan – 400 RPM (Brown)** ⚡",
          "- **Price:** ₹1,499",
          "- **Warranty:** 2 Years Warranty",
          "1. **Bluetooth sound box (MZ A005) 📻**",
          "2. **MZ Pink Retro Wireless Bluetooth Speaker 5W** 📻💖",
          "3. **Bluetooth speaker with Mic (24 Energy Party Mic 124) 🎤✨**",
          "- [Product Detail](/product/speaker-mic)",
          "4. Check your budget first.",
          "5. **Bluetooth speaker stand**",
        ].join("\n"), suggestions: [mic, retro, box, fan] },
        { role: "ai", text: [
          "## Bluetooth sound box (MZ A005) 📻",
          "**Polar Megamite Ceiling Fan – 400 RPM (Brown)**",
          "- **MZ Pink Retro Wireless Bluetooth Speaker 5W**",
          "Bluetooth speaker with Mic (24 Energy Party Mic 124)",
          "1. **Bluetooth speaker stand**",
        ].join("\n"), inlineProducts: [fan, retro, box, mic] },
      ],
    }],
  }));

  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const replies = [...container.querySelectorAll('[aria-label="Pulse AI response"]')];
    const imageSources = (reply) => [...reply.querySelectorAll(".ai-md-product-thumbnail img")].map((img) => img.getAttribute("src"));
    expect(imageSources(replies[0])).toEqual(["/fan-main.webp", "/sound-box-main.webp", "/retro-main.webp", "/mic-main.webp"]);
    expect(imageSources(replies[1])).toEqual(["/sound-box-main.webp", "/fan-main.webp", "/retro-main.webp", "/mic-main.webp"]);
    expect(replies[0].querySelectorAll(".ai-formatted-text .numbered:not(.has-product-thumbnail)")).toHaveLength(2);
    expect(replies[0].querySelector(".ai-md-price").textContent).toBe("₹1,499");
    expect(replies[0].querySelector('a[href="/product/speaker-mic"]').textContent).toBe("Product Detail");
    expect(replies[1].querySelector('[role="heading"]').textContent).toBe("Bluetooth sound box (MZ A005) 📻");
    expect(replies[1].querySelectorAll(".ai-suggestion-card")).toHaveLength(0);
    expect(JSON.parse(sessionStorage.getItem(storageKey)).sessions[0].messages.at(-1).inlineProducts).toHaveLength(4);
  } finally {
    act(() => root.unmount());
    sessionStorage.removeItem(storageKey);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
    HTMLElement.prototype.scrollIntoView = oldScrollIntoView;
  }
});

function setChatScrollGeometry(element, { scrollHeight = 1800, clientHeight = 600, scrollTop = 1200 } = {}) {
  Object.defineProperties(element, {
    scrollHeight: { configurable: true, value: scrollHeight },
    clientHeight: { configurable: true, value: clientHeight },
    scrollTop: { configurable: true, writable: true, value: scrollTop },
  });
  element.scrollTo = jest.fn();
}

test("return-to-latest arrow stays hidden while scrolling, appears briefly after idle, and disappears at bottom", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const storageKey = "prakash:pulse-ai-sessions:v2";
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  sessionStorage.setItem(storageKey, JSON.stringify({ activeSessionId: "scroll-chat", sessions: [{
    id: "scroll-chat", messages: [{ role: "user", text: "Show products" }, { role: "ai", text: "Here are your products." }],
  }] }));

  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const messages = container.querySelector(".ai-messages");
    const arrow = container.querySelector(".ai-scroll-bottom");
    setChatScrollGeometry(messages);
    const scroll = (top) => act(() => {
      messages.scrollTop = top;
      messages.dispatchEvent(new Event("scroll"));
    });
    expect(arrow.getAttribute("aria-hidden")).toBe("true");
    scroll(900);
    act(() => jest.advanceTimersByTime(130));
    expect(arrow.disabled).toBe(true);
    scroll(730);
    act(() => jest.advanceTimersByTime(130));
    expect(arrow.classList.contains("is-visible")).toBe(false);
    act(() => jest.advanceTimersByTime(50));
    expect(arrow.classList.contains("is-visible")).toBe(true);
    expect(arrow.disabled).toBe(false);
    expect(arrow.tabIndex).toBe(0);

    // Resume scrolling: hide immediately, then re-show once it stops.
    scroll(610);
    expect(arrow.classList.contains("is-visible")).toBe(false);
    act(() => jest.advanceTimersByTime(180));
    expect(arrow.disabled).toBe(false);
    act(() => jest.advanceTimersByTime(2800));
    expect(arrow.disabled).toBe(true);
    expect(arrow.tabIndex).toBe(-1);

    scroll(420);
    act(() => jest.advanceTimersByTime(180));
    act(() => arrow.click());
    expect(messages.scrollTo).toHaveBeenCalledWith({ top: 1800, behavior: "smooth" });
    expect(arrow.disabled).toBe(true);
    scroll(1000);
    expect(arrow.disabled).toBe(true);
    scroll(1200);
    act(() => jest.advanceTimersByTime(4000));
    expect(arrow.classList.contains("is-visible")).toBe(false);
  } finally {
    act(() => root.unmount());
    jest.useRealTimers();
    sessionStorage.removeItem(storageKey);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

test("progressive typing preserves product markup and does not pull a reader away from an older message", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldUrl = window.location.href;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  window.history.replaceState({}, "", "/pulse-ai#catalog-search");
  sessionStorage.setItem("prakash:pulse-ai-catalog-prompt", "Show products");
  const product = { name: "Polar Megamite Ceiling Fan – 400 RPM with 2 years of warranty.", slug: "polar-fan", imageUrl: "/fan.webp" };
  const answer = [
    "1. **Polar Megamite Ceiling Fan – 400 RPM (Brown)**",
    "- Price: Rs. 1499",
    "- [See product details](/product/polar-fan)",
    "This product is useful for daily home cooling. Please check the details for more information and specifications.",
  ].join("\n");
  apiRequest.mockClear();
  apiRequest.mockResolvedValueOnce({ data: { response: answer, inlineProducts: [product], linkCards: [{ title: "See product", url: "/products" }] } });

  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const reply = container.querySelector('[aria-label="Pulse AI response"]');
    const messages = container.querySelector(".ai-messages");
    setChatScrollGeometry(messages);
    const row = reply.querySelector(".has-product-thumbnail");
    const initialImg = row.querySelector("img");
    expect(reply.getAttribute("aria-busy")).toBe("true");
    expect(row.querySelector("strong").textContent.trim()).toBe("Polar Megamite");
    expect(reply.querySelector(".ai-message-body").textContent).not.toContain("**");
    expect(initialImg.getAttribute("src")).toBe("/fan.webp");

    act(() => {
      messages.scrollTop = 200;
      messages.dispatchEvent(new Event("scroll"));
    });
    act(() => jest.advanceTimersByTime(340));
    expect(reply.getAttribute("aria-busy")).toBe("true");
    expect(messages.scrollTop).toBe(200);
    expect(reply.querySelector(".has-product-thumbnail img")).toBe(initialImg);
    expect(reply.querySelector(".ai-message-body").textContent).not.toContain("**");

    act(() => jest.advanceTimersByTime(4000));
    expect(reply.getAttribute("aria-busy")).toBeNull();
    expect(messages.scrollTop).toBe(200);
    expect(reply.querySelector(".ai-md-price").textContent).toBe("Rs. 1499");
    expect(reply.querySelector(".ai-response-link").getAttribute("href")).toBe("/product/polar-fan");
    expect(reply.querySelector(".ai-website-link-chip")).not.toBeNull();
    expect(reply.querySelector(".has-product-thumbnail img")).toBe(initialImg);
  } finally {
    act(() => root.unmount());
    jest.useRealTimers();
    sessionStorage.removeItem("prakash:pulse-ai-sessions:v2");
    sessionStorage.removeItem("prakash:pulse-ai-catalog-prompt");
    window.history.replaceState({}, "", oldUrl);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

test("reduced motion displays a reply immediately and jumps to bottom without animation", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldMatchMedia = window.matchMedia;
  const oldUrl = window.location.href;
  window.matchMedia = jest.fn(() => ({ matches: true }));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  window.history.replaceState({}, "", "/pulse-ai#catalog-search");
  sessionStorage.setItem("prakash:pulse-ai-catalog-prompt", "Show products");
  const answer = "Here is a complete response for the customer without animation.";
  apiRequest.mockClear();
  apiRequest.mockResolvedValueOnce({ data: { response: answer } });
  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const reply = container.querySelector('[aria-label="Pulse AI response"]');
    expect(reply.getAttribute("aria-busy")).toBeNull();
    expect(reply.querySelector(".ai-message-body").textContent).toBe(answer);
    const messages = container.querySelector(".ai-messages");
    setChatScrollGeometry(messages, { scrollTop: 300 });
    act(() => messages.dispatchEvent(new Event("scroll")));
    act(() => jest.advanceTimersByTime(180));
    act(() => container.querySelector(".ai-scroll-bottom").click());
    expect(messages.scrollTo).not.toHaveBeenCalled();
    expect(messages.scrollTop).toBe(1200);
  } finally {
    act(() => root.unmount());
    jest.useRealTimers();
    sessionStorage.removeItem("prakash:pulse-ai-sessions:v2");
    sessionStorage.removeItem("prakash:pulse-ai-catalog-prompt");
    window.history.replaceState({}, "", oldUrl);
    window.matchMedia = oldMatchMedia;
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

test("changing composer height reserves space without pulling an older chat position down", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const storageKey = "prakash:pulse-ai-sessions:v2";
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldResizeObserver = globalThis.ResizeObserver;
  const observers = [];
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.nodes = []; observers.push(this); }
    observe(node) { this.nodes.push(node); }
    disconnect() {}
  };
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  sessionStorage.setItem(storageKey, JSON.stringify({ activeSessionId: "composer-size", sessions: [{
    id: "composer-size", messages: [{ role: "user", text: "Show products" }, { role: "ai", text: "Here are your products." }],
  }] }));
  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const pane = container.querySelector(".ai-messages");
    const composer = container.querySelector(".science-ai-composer");
    const observer = observers.find(({ nodes }) => nodes.includes(composer));
    expect(observer).toBeDefined();
    setChatScrollGeometry(pane);
    composer.getBoundingClientRect = () => ({ height: 70 });
    act(() => observer.callback());
    expect(pane.style.getPropertyValue("--pulse-composer-reserve")).toBe("88px");
    expect(pane.scrollTop).toBe(1200);

    act(() => {
      pane.scrollTop = 300;
      pane.dispatchEvent(new Event("scroll"));
    });
    composer.getBoundingClientRect = () => ({ height: 126 });
    act(() => observer.callback());
    expect(pane.style.getPropertyValue("--pulse-composer-reserve")).toBe("144px");
    expect(pane.scrollTop).toBe(300);
  } finally {
    act(() => root.unmount());
    jest.useRealTimers();
    sessionStorage.removeItem(storageKey);
    globalThis.ResizeObserver = oldResizeObserver;
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

test("sent attachments stay outside the user bubble, open separately, and send all original image data", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const storageKey = "prakash:pulse-ai-sessions:v2";
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const oldFileReader = window.FileReader;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.FileReader = class {
    readAsDataURL(file) {
      this.result = `data:${file.type};base64,${file.name === "fan.png" ? "ZmFu" : "bGlnaHQ="}`;
      queueMicrotask(() => this.onload());
    }
  };
  sessionStorage.removeItem(storageKey);
  apiRequest.mockClear();
  apiRequest.mockResolvedValue({ data: { response: "Received images." } });

  const addImages = async (names) => {
    const picker = container.querySelector('input[type="file"][multiple]');
    Object.defineProperty(picker, "files", { configurable: true, value: names.map((name) => new File(["sample"], name, { type: "image/png" })) });
    await act(async () => picker.dispatchEvent(new Event("change", { bubbles: true })));
  };
  const writeText = async (text) => {
    const textarea = container.querySelector("textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(textarea, text);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const send = async () => {
    const button = container.querySelector(".pulse-ai-send");
    expect(button.disabled).toBe(false);
    await act(async () => button.click());
  };

  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    await addImages(["fan.png", "lights.png"]);
    expect(container.querySelectorAll(".pulse-attachment-tile")).toHaveLength(2);
    await writeText("Inspect these photos");
    await send();

    const message = container.querySelector(".ai-message.user");
    const stack = message.querySelector(".ai-user-content");
    const photos = stack.querySelector(".ai-sent-images");
    const bubble = stack.querySelector(".ai-bubble-user");
    expect(photos.classList.contains("is-pair")).toBe(true);
    expect(photos.nextElementSibling).toBe(bubble);
    expect(bubble.textContent.trim()).toBe("Inspect these photos");
    expect(bubble.querySelector("img")).toBeNull();
    expect([...photos.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
      "data:image/png;base64,ZmFu", "data:image/png;base64,bGlnaHQ=",
    ]);
    const body = JSON.parse(apiRequest.mock.calls.find(([path]) => path === "/science-ai/chat")[1].body);
    expect(body.message).toBe("Inspect these photos");
    expect(body.images).toEqual([
      { name: "fan.png", mimeType: "image/png", base64: "ZmFu" },
      { name: "lights.png", mimeType: "image/png", base64: "bGlnaHQ=" },
    ]);

    const tile = photos.querySelector('[aria-label="Preview lights.png"]');
    tile.focus();
    await act(async () => tile.click());
    expect(document.body.querySelector('[role="dialog"][aria-label="lights.png"] .lightbox-counter').textContent).toContain("2 / 2");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" })));
    expect(document.body.querySelector('[role="dialog"][aria-label="fan.png"]')).not.toBeNull();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.activeElement).toBe(tile);

    // Sending only an image must not create a blank text bubble.
    await addImages(["fan.png"]);
    await send();
    let latest = [...container.querySelectorAll(".ai-message.user")].at(-1);
    expect(latest.querySelector(".ai-sent-images.is-single")).not.toBeNull();
    expect(latest.querySelector(".ai-bubble-user")).toBeNull();
    await act(async () => latest.querySelector(".ai-sent-image-tile").click());
    expect([...document.body.querySelectorAll('[role="dialog"][aria-label="fan.png"]')].at(-1).querySelector(".lightbox-counter")).toBeNull();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));

    await writeText("Text only");
    await send();
    latest = [...container.querySelectorAll(".ai-message.user")].at(-1);
    expect(latest.querySelector(".ai-sent-images")).toBeNull();
    expect(latest.querySelector(".ai-bubble-user").textContent.trim()).toBe("Text only");
  } finally {
    act(() => root.unmount());
    container.remove();
    window.FileReader = oldFileReader;
    apiRequest.mockReset();
    sessionStorage.removeItem(storageKey);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

test("restored image-only messages display attachment metadata instead of an empty bubble", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const storageKey = "prakash:pulse-ai-sessions:v2";
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.setItem(storageKey, JSON.stringify({ activeSessionId: "image-history", sessions: [{
    id: "image-history", messages: [{ role: "user", text: "", images: [{ id: "image-1", name: "fan.png", mimeType: "image/png" }] }],
  }] }));
  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const message = container.querySelector(".ai-message.user");
    expect(message.querySelector(".ai-sent-image-unavailable").textContent).toContain("1 image");
    expect(message.querySelector(".ai-sent-images")).toBeNull();
    expect(message.querySelector(".ai-bubble-user")).toBeNull();
  } finally {
    act(() => root.unmount());
    sessionStorage.removeItem(storageKey);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

test("product descriptions outside the title are not bold even in a wholly emphasized model response", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const storageKey = "prakash:pulse-ai-sessions:v2";
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.setItem(storageKey, JSON.stringify({ activeSessionId: "product-weight", sessions: [{
    id: "product-weight", messages: [{ role: "user", text: "Speakers" }, {
      role: "ai",
      text: [
        "1. **Bluetooth speaker with Mic (Party Mic 124) – Black cylindrical speaker, priced at ₹799 (MRP ₹999).**",
        "2. **Bluetooth sound box (MZ A005)** – **Rugged portable speaker**, priced at ₹274.",
        "3. **Polar Megamite Ceiling Fan – 400 RPM (Brown)** – High speed motor.",
        "- **Warranty:** 2 years.",
      ].join("\n"),
      inlineProducts: [
        { name: "Bluetooth speaker with Mic", slug: "mic", imageUrl: "/mic.webp" },
        { name: "Bluetooth sound box", slug: "box", imageUrl: "/box.webp" },
        { name: "Polar Megamite Ceiling Fan – 400 RPM with 2 years of warranty.", slug: "fan", imageUrl: "/fan.webp" },
      ],
    }],
  }] }));
  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const [mic, box, fan, warranty] = container.querySelectorAll(".ai-message.ai .ai-md-list-item");
    expect(mic.querySelector("img").src).toContain("/mic.webp");
    expect([...mic.querySelectorAll("strong")].map((el) => el.textContent).join("")).toBe("Bluetooth speaker with Mic (Party Mic 124)");
    expect(mic.querySelector(".ai-md-price").closest("strong")).toBeNull();
    expect(mic.textContent).toContain("Black cylindrical speaker");
    expect(box.querySelector("strong").textContent).toBe("Bluetooth sound box (MZ A005)");
    expect([...box.querySelectorAll("strong")].map((el) => el.textContent).join("")).not.toContain("Rugged");
    expect(fan.querySelector("strong").textContent).toBe("Polar Megamite Ceiling Fan – 400 RPM (Brown)");
    expect(warranty.querySelector("strong").textContent).toBe("Warranty:");
  } finally {
    act(() => root.unmount());
    sessionStorage.removeItem(storageKey);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

test("sent image bytes restore after remount, remain read-only, and are removed with the chat", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root = createRoot(container);
  const oldAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const key = "prakash:pulse-ai-sessions:v2";
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const cache = new Map();
  cacheSentImages.mockImplementation(async (images) => images.forEach((image) => cache.set(image.cacheKey, image.preview)));
  restoreSentImages.mockImplementation(async (keys) => new Map(keys.filter((id) => cache.has(id)).map((id) => [id, cache.get(id)])));
  removeCachedImages.mockImplementation(async (keys) => keys.forEach((id) => cache.delete(id)));
  sessionStorage.removeItem(key);
  apiRequest.mockResolvedValue({ data: { response: "Photo checked." } });
  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const picker = container.querySelector('input[type="file"][multiple]');
    Object.defineProperty(picker, "files", { configurable: true, value: [new File(["test-photo"], "test.png", { type: "image/png" })] });
    await act(async () => {
      picker.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await act(async () => container.querySelector(".pulse-ai-send").click());
    expect(cache.size).toBe(1);
    const saved = JSON.parse(sessionStorage.getItem(key)).sessions[0].messages.find((message) => message.role === "user");
    expect(saved.images[0].cacheKey).toBe([...cache.keys()][0]);
    expect(saved.images[0].base64).toBeUndefined();
    expect(saved.images[0].preview).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    const sent = container.querySelector(".ai-sent-image");
    expect(sent.getAttribute("src")).toBe("data:image/png;base64,dGVzdC1waG90bw==");
    expect(container.querySelector(".ai-sent-image-unavailable")).toBeNull();
    await act(async () => container.querySelector(".ai-sent-image-tile").click());
    const viewer = document.body.querySelector(".lightbox-dialog");
    expect(viewer.querySelector('[aria-label="Markup"]')).toBeNull();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    await act(async () => container.querySelector(".ai-delete-chat").click());
    expect(cache.size).toBe(0);
  } finally {
    act(() => root.unmount());
    container.remove();
    sessionStorage.removeItem(key);
    apiRequest.mockReset();
    cacheSentImages.mockReset().mockResolvedValue(undefined);
    restoreSentImages.mockReset().mockResolvedValue(new Map());
    removeCachedImages.mockReset().mockResolvedValue(undefined);
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldAct;
  }
});

test("a product detail link sends one grounded question and keeps its product in the chat after refresh", async () => {
  const id = "64ac00000000000000000001";
  const container = document.createElement("div");
  let root = createRoot(container);
  const originalUrl = window.location.href;
  const key = "prakash:pulse-ai-sessions:v2";
  const originalAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.removeItem(key);
  apiRequest.mockReset();
  apiRequest.mockResolvedValue({ data: { response: "The product is a ceiling fan." } });
  window.history.replaceState({}, "", `/pulse-ai#product?id=${id}&collection=shop-products&name=Polar+Fan`);
  const questions = () => apiRequest.mock.calls.filter(([path]) => path === "/science-ai/chat")
    .map(([, options]) => JSON.parse(options.body));
  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    expect(questions()).toHaveLength(1);
    expect(questions()[0]).toMatchObject({ message: expect.stringContaining("Polar Fan"), productContext: { id, collection: "shop-products" } });
    expect(window.location.hash).toBe("");
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    expect(questions()).toHaveLength(1);
    const saved = JSON.parse(sessionStorage.getItem(key));
    expect(saved.sessions.find(item => item.id === saved.activeSessionId).productContext.id).toBe(id);
  } finally {
    act(() => root.unmount());
    sessionStorage.removeItem(key);
    window.history.replaceState({}, "", originalUrl);
    globalThis.IS_REACT_ACT_ENVIRONMENT = originalAct;
    apiRequest.mockReset();
  }
});

test("a service Ask AI link autosends once, saves its exact slug and keeps it through refresh", async () => {
  const slug = "ac repair";
  const container = document.createElement("div");
  let root = createRoot(container);
  const old = window.location.href;
  const key = "prakash:pulse-ai-sessions:v2";
  const originalAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.removeItem(key);
  apiRequest.mockReset();
  apiRequest.mockResolvedValue({ data: { response: "AC repair includes a diagnosis." } });
  window.history.replaceState({}, "", "/pulse-ai#service?slug=ac+repair&name=AC+Repair");
  const questions = () => apiRequest.mock.calls.filter(([path]) => path === "/science-ai/chat")
    .map(([, options]) => JSON.parse(options.body));
  try {
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    expect(questions()).toHaveLength(1);
    expect(questions()[0]).toMatchObject({
      message: "Tell me about AC Repair. What does this service cover and how can I book it?",
      serviceContext: { slug },
    });
    expect(questions()[0].productContext).toBeFalsy();
    expect(window.location.hash).toBe("");
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<CartProvider><ScienceAIPage /></CartProvider>));
    expect(questions()).toHaveLength(1);
    const saved = JSON.parse(sessionStorage.getItem(key));
    expect(saved.sessions.find(item => item.id === saved.activeSessionId).serviceContext.slug).toBe(slug);
  } finally {
    act(() => root.unmount());
    sessionStorage.removeItem(key);
    window.history.replaceState({}, "", old);
    globalThis.IS_REACT_ACT_ENVIRONMENT = originalAct;
    apiRequest.mockReset();
  }
});
