import { renderToStaticMarkup } from "react-dom/server";
import { ProductAskAI } from "./ProductAskAI";
import { productAskAIPath, readStartupProduct, consumePulseAIStartupPrompt } from "../../utils/pulseAISearchPrompt";

test("Ask AI links preserve the precise listing ID, catalogue and escaped name", () => {
  const id = "64ac00000000000000000001";
  const product = { sourceId: id, _id: "64ac00000000000000000002", name: "Fan & Light #1" };
  const old = window.location.href;
  try {
    const url = productAskAIPath(product, "project-parts");
    expect(renderToStaticMarkup(<ProductAskAI product={product} collection="project-parts" />)).toContain("Ask AI");
    expect(url).toContain("collection=project-parts");
    window.history.replaceState({}, "", url);
    expect(readStartupProduct()).toEqual({ id, collection: "project-parts", name: "Fan & Light #1" });
    expect(consumePulseAIStartupPrompt()).toContain("Fan & Light #1");
    expect(consumePulseAIStartupPrompt()).toBe("");
    window.history.replaceState({}, "", productAskAIPath({ ...product, name: "Polar Fan." }, "shop-products"));
    expect(consumePulseAIStartupPrompt()).toBe("Tell me about Polar Fan. What are its key features, price and availability?");
    expect(productAskAIPath(product, "bad-catalog")).toBe("");
    expect(renderToStaticMarkup(<ProductAskAI product={{ name: "Fan" }} collection="shop-products" />)).toBe("");
  } finally {
    window.history.replaceState({}, "", old);
  }
});
