import { act, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { useSnapTrack } from "./useSnapTrack";

function mountTrack({ count = 5, loop = false, centered = false, initialIndex, width = 650, scrollWidth = 1400 } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  let nav;
  let track;
  let viewportWidth = width;
  const scrollTo = jest.fn(({ left, behavior }) => {
    if (behavior === "instant") track.scrollLeft = left;
  });

  function Fixture() {
    nav = useSnapTrack({ count, loop, activeIndex: initialIndex });
    const ref = useCallback((node) => {
      if (!node) return;
      track = node;
      nav.trackRef.current = node;
      Object.defineProperties(node, {
        clientWidth: { get: () => viewportWidth },
        scrollWidth: { value: scrollWidth },
      });
      node.scrollTo = scrollTo;
      node.getBoundingClientRect = () => ({ left: 0 });
      [...node.children].forEach((slide, index) => {
        if (centered) slide.style.scrollSnapAlign = "center";
        slide.getBoundingClientRect = () => ({
          left: index * 280 - node.scrollLeft + (centered ? (viewportWidth - 264) / 2 : 0),
          width: 264,
        });
      });
    }, []);
    return <div ref={ref}>{Array.from({ length: loop ? count * 3 : count }, (_, index) => <div key={index} />)}</div>;
  }

  act(() => root.render(<Fixture />));

  return {
    get state() { return nav; },
    scrollTo,
    next: () => nav.go(1),
    previous: () => nav.go(-1),
    setOffset(left) { track.scrollLeft = left; },
    resize(nextWidth) {
      viewportWidth = nextWidth;
      act(() => window.dispatchEvent(new Event("resize")));
    },
    finish(left) {
      act(() => {
        track.scrollLeft = left;
        track.dispatchEvent(new Event("scrollend"));
      });
    },
    cleanup() {
      act(() => root.unmount());
      container.remove();
      jest.useRealTimers();
      globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    },
  };
}

test("rapid arrow clicks advance from the pending target and stop at the actual scroll edge", () => {
  const fixture = mountTrack();
  try {
    act(() => { fixture.next(); fixture.next(); fixture.next(); fixture.next(); });
    expect(fixture.scrollTo.mock.calls.map(([options]) => options.left)).toEqual([280, 560, 750]);
    expect(fixture.state.next).toBe(false);
    fixture.finish(750);
    act(() => fixture.previous());
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({ left: 560, behavior: "smooth" });
  } finally {
    fixture.cleanup();
  }
});

test("finite tracks disable both directions when every card fits", () => {
  const fixture = mountTrack({ count: 2, width: 650, scrollWidth: 650 });
  try {
    expect(fixture.state.previous).toBe(false);
    expect(fixture.state.next).toBe(false);
    act(() => { fixture.next(); fixture.previous(); });
    expect(fixture.scrollTo).not.toHaveBeenCalled();
  } finally {
    fixture.cleanup();
  }
});

test("centered arrows advance one card from the active slide during a scroll", () => {
  const fixture = mountTrack({ centered: true, initialIndex: 1, width: 397, scrollWidth: 1517 });
  try {
    fixture.setOffset(566);
    act(() => fixture.next());
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({ left: 560, behavior: "smooth" });
    expect(fixture.state.index).toBe(2);
    fixture.finish(560);
    fixture.setOffset(280);
    act(() => fixture.previous());
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({ left: 280, behavior: "instant" });
    expect(fixture.state.index).toBe(1);
  } finally {
    fixture.cleanup();
  }
});

test("centered tracks settle on the requested card when native scrolling overshoots", () => {
  const fixture = mountTrack({ centered: true, width: 397, scrollWidth: 1517 });
  try {
    act(() => fixture.next());
    fixture.finish(560);
    act(() => jest.advanceTimersByTime(450));
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({ left: 280, behavior: "instant" });
    expect(fixture.state.index).toBe(1);
  } finally {
    fixture.cleanup();
  }
});

test("reversing before the first animation frame cancels the pending movement", () => {
  const fixture = mountTrack();
  try {
    act(() => { fixture.next(); fixture.previous(); });
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: "instant" });
    expect(fixture.state.previous).toBe(false);
    expect(fixture.state.next).toBe(true);
  } finally {
    fixture.cleanup();
  }
});

test("looping tracks land on the equivalent card in the middle copy", () => {
  const fixture = mountTrack({ count: 3, loop: true, width: 280, scrollWidth: 2520 });
  try {
    expect(fixture.scrollTo).toHaveBeenCalledWith({ left: 840, behavior: "instant" });
    act(() => fixture.previous());
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({ left: 560, behavior: "smooth" });
    fixture.finish(560);
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({ left: 1400, behavior: "instant" });
    expect(fixture.state.index).toBe(2);
  } finally {
    fixture.cleanup();
  }
});

test("a viewport resize preserves the selected card and clamps its target to the new edge", () => {
  const fixture = mountTrack({ initialIndex: 2 });
  try {
    expect(fixture.state.index).toBe(2);
    fixture.resize(1000);
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({ left: 400, behavior: "instant" });
    expect(fixture.state.index).toBe(2);
    expect(fixture.state.next).toBe(false);
  } finally {
    fixture.cleanup();
  }
});
