import { act } from "react";
import { createRoot } from "react-dom/client";
import SpacesModule, { ChooseSpaceImage, SpacesProvider } from "./SpacesModule";

const image = {
  id: "fan", publicId: "spaces/fan", name: "Ceiling fan", alt: "White ceiling fan", format: "webp",
  thumbnailUrl: "/images/fan-thumb.webp", previewUrl: "/images/fan.webp", url: "/images/fan.webp",
  selectable: true, canEdit: true, canReplace: true, version: "1",
};
let root;
let container;
let previousAct;
let showModal;
let close;

beforeEach(() => {
  previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  showModal = HTMLDialogElement.prototype.showModal;
  close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function show() { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function dismiss() { this.removeAttribute("open"); };
  container = document.createElement("div");
  container.className = "admin-shell";
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem("admin-spaces-view");
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = close;
  globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct;
});

const click = (selector) => act(async () => container.querySelector(selector).click());

test("library switches layout, loads the next cursor, and opens an image preview", async () => {
  const apiFetch = jest.fn().mockResolvedValueOnce({ data: { items: [image], nextCursor: "page+2", total: 2 } })
    .mockResolvedValueOnce({ data: { items: [{ ...image, id: "tv", name: "TV" }], nextCursor: "", total: 2 } });
  await act(async () => root.render(<SpacesProvider apiFetch={apiFetch} enabled><SpacesModule /></SpacesProvider>));
  expect(container.querySelector(".spaces-grid")).toBeTruthy();
  await click('[aria-label="List view"]');
  expect(container.querySelector(".spaces-list")).toBeTruthy();
  await click(".spaces-actions button");
  expect(apiFetch.mock.calls[1][0]).toBe("/admin/spaces/images?cursor=page%2B2");
  expect(container.querySelectorAll(".spaces-asset")).toHaveLength(2);
  await click('[aria-label="Preview Ceiling fan"]');
  expect(container.querySelector("dialog[open] img").getAttribute("alt")).toBe(image.alt);
});

test("picker reuses the selected Cloudinary ID and URL without submitting the parent form", async () => {
  const apiFetch = jest.fn().mockResolvedValueOnce({ data: { items: [image], total: 1 } }).mockResolvedValueOnce({ data: image });
  const onSelect = jest.fn();
  const onSubmit = jest.fn((event) => event.preventDefault());
  await act(async () => root.render(<SpacesProvider apiFetch={apiFetch} enabled>
    <form onSubmit={onSubmit}><ChooseSpaceImage onSelect={onSelect} /></form>
  </SpacesProvider>));
  await click(".spaces-picker-field button");
  expect(container.querySelector("form dialog")).toBeNull();
  await click(".spaces-asset-actions button");
  await click(".spaces-actions .spaces-primary");
  expect(apiFetch).toHaveBeenLastCalledWith("/admin/spaces/images/fan/select", { method: "POST" });
  expect(onSelect).toHaveBeenCalledWith(image);
  expect(onSubmit).not.toHaveBeenCalled();
  expect(container.querySelector("dialog")).toBeNull();
});

test("picker keeps its action footer outside the scrollable image body during pagination", async () => {
  const images = Array.from({ length: 24 }, (_, i) => ({ ...image, id: `image-${i}`, name: `Image ${i}` }));
  const apiFetch = jest.fn().mockResolvedValueOnce({ data: { items: images, nextCursor: "more", total: 25 } })
    .mockResolvedValueOnce({ data: { items: [{ ...image, id: "extra" }], nextCursor: "", total: 25 } })
    .mockResolvedValueOnce({ data: images[0] });
  const onSelect = jest.fn();
  await act(async () => root.render(<SpacesProvider apiFetch={apiFetch} enabled><ChooseSpaceImage multiple onSelect={onSelect} /></SpacesProvider>));
  await click(".spaces-picker-field button");
  const dialog = container.querySelector(".spaces-dialog-wide[open]");
  const body = dialog.querySelector(".spaces-browser-body");
  const footer = dialog.querySelector(".spaces-picker > .spaces-actions");
  expect(body.nextElementSibling).toBe(footer);
  expect(body.contains(footer)).toBe(false);
  expect(footer.querySelector(".spaces-primary").disabled).toBe(true);
  await click(".spaces-asset-actions button");
  expect(footer.querySelector(".spaces-primary").textContent).toBe("Use selected (1)");
  await click(".spaces-picker > .spaces-actions button");
  expect(body.querySelectorAll(".spaces-asset")).toHaveLength(25);
  expect(footer.querySelector(".spaces-primary").textContent).toBe("Use selected (1)");
  await click(".spaces-picker > .spaces-actions .spaces-primary");
  expect(onSelect).toHaveBeenCalledWith([images[0]]);
});
