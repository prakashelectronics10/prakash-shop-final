import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { Lightbox } from "./Lightbox";

const items = [
  { id: "a", src: "data:image/png;base64,YQ==", label: "Fan" },
  { id: "b", src: "data:image/png;base64,Yg==", label: "Speakers" },
  { id: "c", src: "data:image/png;base64,Yw==", label: "Lights" },
];

function Viewer({ photos = items, showCounter = false, start = 1 }) {
  const [index, setIndex] = useState(null);
  return <>
    <button onClick={() => setIndex(start)}>Open photo</button>
    <Lightbox items={photos} index={index} showCounter={showCounter}
      onClose={() => setIndex(null)} onIndexChange={setIndex} />
  </>;
}

async function mount(props) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const oldAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => root.render(<Viewer {...props} />));
  const trigger = container.querySelector("button");
  trigger.focus();
  await act(async () => trigger.click());
  return {
    trigger,
    dialog: () => document.body.querySelector(".lightbox-dialog"),
    async key(key, shiftKey = false) {
      await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true })));
    },
    async swipe(from, to) {
      const stage = document.body.querySelector(".lightbox-image-stage");
      const pointer = (type, coordinates) => {
        const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: coordinates[0], clientY: coordinates[1], button: 0 });
        Object.defineProperty(ev, "pointerId", { value: 1 });
        Object.defineProperty(ev, "pointerType", { value: "touch" });
        stage.dispatchEvent(ev);
      };
      await act(async () => {
        pointer("pointerdown", from);
        pointer("pointermove", to);
        pointer("pointerup", to);
        stage.click();
      });
    },
    dispose() {
      act(() => root.unmount());
      container.remove();
      globalThis.IS_REACT_ACT_ENVIRONMENT = oldAct;
    },
  };
}

test("gallery shows compact position count only and keeps keyboard navigation", async () => {
  const fixture = await mount({ showCounter: true });
  try {
    const dialog = fixture.dialog();
    expect(dialog.getAttribute("aria-label")).toBe("Speakers");
    expect(dialog.querySelectorAll("button")).toHaveLength(1);
    expect(dialog.querySelector("button").getAttribute("aria-label")).toBe("Close");
    expect(dialog.querySelector(".lightbox-counter").textContent).toBe("Image 2 / 3");
    expect(dialog.querySelector(".lightbox-toolbar .lightbox-counter")).toBeNull();
    expect(dialog.querySelector(".lightbox-zoom-hint")).toBeNull();
    expect(dialog.querySelector(".lightbox-counter").textContent).not.toContain("%");
    expect(document.activeElement).toBe(dialog.querySelector("button"));
    await fixture.key("ArrowRight");
    expect(fixture.dialog().getAttribute("aria-label")).toBe("Lights");
    expect(fixture.dialog().querySelector(".lightbox-counter").textContent).toBe("Image 3 / 3");
    await fixture.key("ArrowRight");
    expect(fixture.dialog().getAttribute("aria-label")).toBe("Fan");
    await fixture.key("ArrowLeft");
    expect(fixture.dialog().getAttribute("aria-label")).toBe("Lights");
    await fixture.key("Tab", true);
    expect(document.activeElement).toBe(dialog.querySelector("button"));
    await fixture.key("Escape");
    expect(document.activeElement).toBe(fixture.trigger);
    expect(document.body.style.overflow).not.toBe("hidden");
  } finally { fixture.dispose(); }
});

test("product or single-image attachment viewer does not render a position counter", async () => {
  const product = await mount({});
  try {
    expect(product.dialog().querySelector(".lightbox-counter")).toBeNull();
    await product.key("ArrowRight");
    expect(product.dialog().getAttribute("aria-label")).toBe("Lights");
  } finally { product.dispose(); }

  const single = await mount({ photos: [items[0]], start: 0 });
  try {
    expect(single.dialog().querySelector(".lightbox-counter")).toBeNull();
    await single.swipe([250, 100], [30, 110]);
    expect(single.dialog().getAttribute("aria-label")).toBe("Fan");
    expect(single.dialog().querySelector(".lightbox-slide-track").style.transform).toContain("0px");
    expect(single.dialog().querySelector(".lightbox-image-stage").classList.contains("is-zoomed")).toBe(false);
  } finally { single.dispose(); }
});

test("horizontal swipe changes selected image without toggling zoom; vertical gesture does not navigate", async () => {
  const fixture = await mount({ showCounter: true });
  try {
    await fixture.swipe([260, 100], [25, 110]);
    expect(fixture.dialog().getAttribute("aria-label")).toBe("Lights");
    expect(fixture.dialog().querySelector(".lightbox-image-stage").classList.contains("is-zoomed")).toBe(false);
    await fixture.swipe([220, 60], [130, 280]);
    expect(fixture.dialog().getAttribute("aria-label")).toBe("Lights");
    await fixture.swipe([20, 100], [280, 105]);
    expect(fixture.dialog().getAttribute("aria-label")).toBe("Speakers");
    await fixture.key("+");
    expect(fixture.dialog().querySelector(".lightbox-image-stage").classList.contains("is-zoomed")).toBe(true);
    expect(fixture.dialog().querySelector(".lightbox-counter").textContent).toBe("Image 2 / 3");
    await fixture.key("0");
    expect(fixture.dialog().querySelector(".lightbox-image-stage").classList.contains("is-zoomed")).toBe(false);
  } finally { fixture.dispose(); }
});

test("single tap hides and restores the lightweight controls without zooming", async () => {
  const fixture = await mount({ showCounter: true });
  try {
    const dialog = fixture.dialog();
    const stage = dialog.querySelector(".lightbox-image-stage");
    expect(dialog.querySelector('[aria-label="Markup"]')).toBeNull();
    await act(async () => stage.click());
    expect(dialog.querySelector(".lightbox-toolbar").classList.contains("is-hidden")).toBe(true);
    expect(dialog.querySelector(".lightbox-counter").classList.contains("is-hidden")).toBe(true);
    expect(stage.classList.contains("is-zoomed")).toBe(false);
    await act(async () => stage.click());
    expect(dialog.querySelector(".lightbox-toolbar").classList.contains("is-hidden")).toBe(false);
  } finally { fixture.dispose(); }
});
