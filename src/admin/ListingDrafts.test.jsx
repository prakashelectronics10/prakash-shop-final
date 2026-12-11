import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { DraftLabel, ListingDrafts } from "./ListingDrafts";

test("field drafts target only the requested input and preserve newer edits and other listings", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const previous = window.IS_REACT_ACT_ENVIRONMENT;
  window.IS_REACT_ACT_ENVIRONMENT = true;
  let setForm;
  let complete;
  const apiFetch = jest.fn(() => new Promise((resolve) => { complete = (draft) => resolve({ data: { draft } }); }));
  const photo = "/seed-assets/mixer.png";
  function Editor({ initial }) {
    const [form, update] = useState(initial);
    setForm = update;
    return <ListingDrafts kind="shop-product" form={form} setForm={update} apiFetch={apiFetch}>
      <DraftLabel field="seoTitle" htmlFor="title">SEO title</DraftLabel>
      <input id="title" readOnly value={form.seoTitle || ""} />
      <output>{form.tags}</output>
    </ListingDrafts>;
  }
  const button = () => container.querySelector("button");
  try {
    act(() => root.render(<Editor key="one" initial={{ tags: "fan" }} />));
    expect(button().disabled).toBe(true);
    act(() => setForm((prev) => ({ ...prev, images: [{ url: photo }] })));
    act(() => button().click());
    expect(JSON.parse(apiFetch.mock.calls[0][1].body)).toMatchObject({ field: "seoTitle", name: "", imageUrl: photo });
    expect(button().disabled).toBe(true);
    await act(async () => complete("Mixer for home kitchens"));
    expect(container.querySelector("input").value).toBe("Mixer for home kitchens");
    expect(container.querySelector("output").textContent).toBe("fan");
    act(() => button().click());
    act(() => setForm((prev) => ({ ...prev, seoTitle: "My own title" })));
    await act(async () => complete("Late response"));
    expect(container.querySelector("input").value).toBe("My own title");
    act(() => button().click());
    act(() => root.render(<Editor key="two" initial={{ name: "Lamp" }} />));
    await act(async () => complete("Old listing"));
    expect(container.querySelector("input").value).toBe("");
  } finally {
    act(() => root.unmount());
    window.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});
