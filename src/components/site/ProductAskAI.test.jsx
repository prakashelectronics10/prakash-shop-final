import { renderToStaticMarkup } from "react-dom/server";
import { ProductAskAI, ServiceAskAI } from "./ProductAskAI";
import { productAskAIPath, serviceAskAIPath, readStartupProduct, readStartupService, consumePulseAIStartupPrompt } from "../../utils/pulseAISearchPrompt";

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


test("service chip shares the product styling and uses the exact service slug in the startup prompt", () => {
  const old = window.location.href;
  const service = { slug: "ac repair & cooling", title: "AC Repair." };
  try {
    const url = serviceAskAIPath(service);
    const result = renderToStaticMarkup(<ServiceAskAI service={service} />);
    expect(result).toContain("ask-ai-chip service-ask-ai");
    expect(result).toContain("Ask AI");
    window.history.replaceState({}, "", url);
    expect(readStartupService()).toEqual({ slug: service.slug, name: service.title });
    expect(readStartupProduct()).toBeNull();
    expect(consumePulseAIStartupPrompt()).toBe("Tell me about AC Repair. What does this service cover and how can I book it?");
    expect(consumePulseAIStartupPrompt()).toBe("");
    expect(serviceAskAIPath({ ...service, isActive: false })).toBe("");
    expect(serviceAskAIPath({ title: "No slug" })).toBe("");
  } finally {
    window.history.replaceState({}, "", old);
  }
});
