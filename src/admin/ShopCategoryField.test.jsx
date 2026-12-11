import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { getShopCategoryOptions, ShopCategoryField } from "./ShopCategoryField";

test("category options include unloaded catalog categories, dedupe casing and preserve custom names", () => {
  expect(getShopCategoryOptions(["Fans", "Electronics", " fans ", "", null], [{ category: "LED Lights" }, { category: "electronics" }]))
    .toEqual(["Electronics", "Fans", "LED Lights"]);
});

test("selecting an existing category changes the input without preventing new categories", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const oldAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  function Form() {
    const [value, setValue] = useState("Electronics");
    return <ShopCategoryField value={value} suggestions={["Electronics", "Fans", "LED Lights"]} onChange={setValue} />;
  }
  try {
    act(() => root.render(<Form />));
    const input = container.querySelector("input"), select = container.querySelector("select");
    expect(select.value).toBe("Electronics");
    act(() => { select.value = "Fans"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(input.value).toBe("Fans");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "New appliances");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // React's input change tracking is simulated with a real input event.
    expect(input.value).toBe("New appliances");
    expect(select.value).toBe("");
    act(() => { select.value = "LED Lights"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(input.value).toBe("LED Lights");
  } finally {
    act(() => root.unmount());
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldAct;
  }
});
