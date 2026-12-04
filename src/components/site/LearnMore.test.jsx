import { act } from "react";
import { createRoot } from "react-dom/client";
import { CartProvider } from "../../context/CartContext";
import { LearnMore } from "./LearnMore";

const mockServices = [
  { slug: "ac repair", title: "AC Repair", iconImageUrl: "/ac-icon.webp", shortDescription: "Cooling and electrical checks." },
  {
    slug: "tv-repair",
    title: "TV Repair",
    iconName: "Tv",
    detail: { whatsappDraft: "Hello, can you check my 43-inch TV? The screen is black & sound works.\nThanks!" },
  },
  { slug: "water-purifier", title: "Water Purifier Service", detail: { idealFor: ["* Slow water flow."] } },
  { slug: "inactive", title: "Unpublished Repair", isActive: false },
];
const mockSiteData = { products: mockServices, content: {}, contact: { whatsappNumber: "919111111111" } };

jest.mock("../../context/SiteDataContext", () => ({
  useSiteData: () => mockSiteData,
}));
jest.mock("./PulseOrbAnimation", () => ({ PulseOrbAnimation: () => null }));

test.each([
  ["/learn-more", "Browse repair services"],
  ["/learn-more?service=inactive", "Service unavailable"],
])("shows the service directory and site navigation on %s", (path, title) => {
  const originalLocation = window.location.href;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", path);
  const container = document.createElement("div");
  const root = createRoot(container);

  try {
    act(() => root.render(<CartProvider><LearnMore /></CartProvider>));
    expect(container.querySelector(".site-navbar-shell")).not.toBeNull();
    expect(container.querySelector("footer")).not.toBeNull();
    const main = container.querySelector("main");
    expect(main.querySelector("h1").textContent).toBe(title);
    const actions = main.querySelector(".repair-directory-actions");
    expect(actions.querySelector("a[href='/booking']").textContent).toBe("Book a repair");
    const whatsapp = actions.querySelector(".whatsapp-suggestion-trigger");
    expect(whatsapp.textContent).toBe("WhatsApp");
    expect(whatsapp.querySelector("img")).not.toBeNull();
    const cards = [...main.querySelectorAll(".repair-directory-card")];
    expect(cards.map((card) => [card.querySelector("strong").textContent, card.getAttribute("href")])).toEqual([
      ["AC Repair", "/learn-more?service=ac%20repair"],
      ["TV Repair", "/learn-more?service=tv-repair"],
      ["Water Purifier Service", "/learn-more?service=water-purifier"],
    ]);
    expect(cards[0].querySelector("img").getAttribute("src")).toBe("/ac-icon.webp");
    expect(cards[0].textContent).toContain("Cooling and electrical checks.");
    expect(cards[1].querySelector(".lucide-tv")).not.toBeNull();
  } finally {
    act(() => root.unmount());
    window.history.replaceState(null, "", originalLocation);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
});

test("keeps a published repair visible when the site API fails and uses the catalogue when it recovers", () => {
  const originalLocation = window.location.href;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/learn-more?service=ac%20repair");
  const initial = document.createElement("script");
  initial.type = "application/json";
  initial.id = "initial-repair-services";
  initial.textContent = JSON.stringify([mockServices[0]]);
  document.head.append(initial);
  const container = document.createElement("div");
  const root = createRoot(container);
  function render() {
    act(() => root.render(<CartProvider><LearnMore /></CartProvider>));
    return container.querySelector("main h1").textContent;
  }

  try {
    mockSiteData.products = [];
    mockSiteData.loading = true;
    expect(render()).toContain("AC Repair");
    mockSiteData.loading = false;
    mockSiteData.error = "Failed to load site data";
    expect(render()).toContain("AC Repair");
    mockSiteData.error = "";
    mockSiteData.data = { products: [] };
    expect(render()).toBe("Service unavailable");
  } finally {
    mockSiteData.products = mockServices;
    delete mockSiteData.loading;
    delete mockSiteData.error;
    delete mockSiteData.data;
    act(() => root.unmount());
    initial.remove();
    window.history.replaceState(null, "", originalLocation);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
});

test.each([
  ["ac repair", "split or window AC"],
  ["tv-repair", mockServices[1].detail.whatsappDraft],
  ["water-purifier", "Slow water flow."],
])("opens the shared WhatsApp card with the right draft for %s", async (slug, message) => {
  const originalLocation = window.location.href;
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", `/learn-more?service=${encodeURIComponent(slug)}`);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const dialogPrototype = window.HTMLDialogElement.prototype;
  const { showModal, close } = dialogPrototype;
  dialogPrototype.showModal = function show() { this.setAttribute("open", ""); };
  dialogPrototype.close = function hide() { this.removeAttribute("open"); };

  try {
    act(() => root.render(<CartProvider><LearnMore /></CartProvider>));
    expect(container.querySelector("main a[href='/learn-more']").textContent).toBe("Back to services");
    const chips = container.querySelectorAll('ul[aria-label="Service benefits"] li');
    expect([...chips].map((chip) => chip.textContent)).toEqual(["Quick Check", "Fair Price", "Tested Work"]);
    expect(container.querySelector('main a[href^="/booking"]').getAttribute("href")).toBe(`/booking?service=${encodeURIComponent(slug)}`);
    expect(document.querySelector("dialog[open]")).toBeNull();

    await act(async () => container.querySelector('main button[aria-haspopup="dialog"]').click());
    const dialog = document.querySelector("dialog[open]");
    expect(dialog.querySelector("h2").textContent).toBe("Connect with us on WhatsApp");
    const href = new URL(dialog.querySelector("a").href);
    expect(href.origin + href.pathname).toBe("https://wa.me/916203526614");
    const draft = href.searchParams.get("text");
    if (slug === "tv-repair") expect(draft).toBe(message);
    else expect(draft).toContain(message);
  } finally {
    act(() => root.unmount());
    container.remove();
    dialogPrototype.showModal = showModal;
    dialogPrototype.close = close;
    window.history.replaceState(null, "", originalLocation);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
});
