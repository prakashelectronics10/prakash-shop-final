import { act } from "react";
import { createRoot } from "react-dom/client";
import { LearnMore } from "./LearnMore";

const mockServices = [
  { slug: "ac repair", title: "AC Repair" },
  {
    slug: "tv-repair",
    title: "TV Repair",
    detail: { whatsappDraft: "Hello, can you check my 43-inch TV? The screen is black & sound works.\nThanks!" },
  },
  { slug: "water-purifier", title: "Water Purifier Service", detail: { idealFor: ["* Slow water flow."] } },
];

jest.mock("../../context/SiteDataContext", () => ({
  useSiteData: () => ({ products: mockServices, contact: { whatsappNumber: "919111111111" } }),
}));
jest.mock("./PulseOrbAnimation", () => ({ PulseOrbAnimation: () => null }));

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
    act(() => root.render(<LearnMore />));
    const chips = container.querySelectorAll('ul[aria-label="Service benefits"] li');
    expect([...chips].map((chip) => chip.textContent)).toEqual(["Quick Check", "Fair Price", "Tested Work"]);
    expect(container.querySelector('a[href^="/booking"]').getAttribute("href")).toBe(`/booking?service=${encodeURIComponent(slug)}`);
    expect(document.querySelector("dialog[open]")).toBeNull();

    await act(async () => container.querySelector('button[aria-haspopup="dialog"]').click());
    const dialog = document.querySelector("dialog[open]");
    expect(dialog.querySelector("h2").textContent).toBe("Connect with us on WhatsApp");
    const href = new URL(dialog.querySelector("a").href);
    expect(href.origin + href.pathname).toBe("https://wa.me/919111111111");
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
