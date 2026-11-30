import { act } from "react";
import { createRoot } from "react-dom/client";
import { OptimizedImage } from "./OptimizedImage";

let container;
let root;
let previousActEnvironment;

beforeEach(() => {
  previousActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
});

test("shows a skeleton for a new source and clears it when the image loads", () => {
  act(() => root.render(<OptimizedImage src="/first.jpg" width={264} height={480} />));
  const first = container.querySelector("img");
  expect(first.classList.contains("optimized-image--loading")).toBe(true);

  act(() => first.dispatchEvent(new Event("load")));
  expect(first.classList.contains("optimized-image--loading")).toBe(false);

  act(() => root.render(<OptimizedImage src="/latest.jpg" width={264} height={480} />));
  expect(container.querySelector("img.optimized-image--loading").getAttribute("src")).toBe("/latest.jpg");
});

test("uses the original image after a CDN failure, then tries the local fallback once", () => {
  const url = "https://res.cloudinary.com/demo/image/upload/v123/services/repair.jpg";
  act(() => root.render(<OptimizedImage src={url} width={264} height={480} maxWidth={960} aspectRatio="11:20" quality="best" sizes="264px" />));

  const sources = container.querySelector('source[type="image/avif"]').getAttribute("srcset");
  expect(sources).toContain("q_auto:best,c_lfill,ar_11:20,w_960/");
  expect(sources).not.toContain("dpr_auto");

  act(() => container.querySelector("img").dispatchEvent(new Event("error")));
  const original = container.querySelector("img");
  expect(container.querySelector("source")).toBeNull();
  expect(original.getAttribute("src")).toBe(url);

  act(() => original.dispatchEvent(new Event("error")));
  const fallback = container.querySelector("img");
  expect(fallback.getAttribute("src")).toBe("/seed-assets/optimized/gallery-10-480.webp");
  act(() => fallback.dispatchEvent(new Event("error")));
  expect(fallback.classList.contains("optimized-image--failed")).toBe(true);
});

test("uses layout sizing for lazy responsive images and the declared sizes for eager images", () => {
  const src = "/seed-assets/gallery-2.jpg";
  act(() => root.render(<OptimizedImage src={src} width={480} height={360} sizes="240px" autoSizes />));
  expect(container.querySelector("source").getAttribute("sizes")).toBe("auto, 240px");
  act(() => root.render(<OptimizedImage src={src} width={480} height={360} sizes="240px" autoSizes fetchPriority="high" />));
  expect(container.querySelector("source").getAttribute("sizes")).toBe("240px");
});
