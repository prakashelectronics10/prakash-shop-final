import { act } from "react";
import { createRoot } from "react-dom/client";
import { ProductTagStrip } from "./ProductTagStrip";

test("the mouse wheel scrolls tags horizontally and releases the page at either edge", () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    act(() => root.render(<ProductTagStrip tags={["immersion rod", "water heating rod"]} />));
    const row = container.querySelector(".product-tag-scroll");
    Object.defineProperties(row, {
      clientWidth: { value: 120 },
      scrollWidth: { value: 240 },
    });
    const wheel = (options) => {
      const event = new WheelEvent("wheel", { cancelable: true, ...options });
      act(() => row.dispatchEvent(event));
      return event.defaultPrevented;
    };

    expect(wheel({ deltaY: -60 })).toBe(false);
    expect(wheel({ deltaY: 4, deltaMode: 1 })).toBe(true);
    expect(row.scrollLeft).toBe(64);
    expect(wheel({ deltaX: 30, deltaY: 10 })).toBe(false);
    expect(wheel({ deltaY: 80 })).toBe(true);
    expect(row.scrollLeft).toBe(120);
    expect(wheel({ deltaY: 60 })).toBe(false);
    expect(wheel({ deltaY: -60 })).toBe(true);
    expect(row.scrollLeft).toBe(60);
  } finally {
    act(() => root.unmount());
    container.remove();
    globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }
});
