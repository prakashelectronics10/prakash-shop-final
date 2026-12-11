import { Sparkles } from "lucide-react";
import "./ProductAskAI.css";

export function ProductAskAI({ product, collection }) {
  const params = new URLSearchParams({ id: product.sourceId || product._id, collection, name: product.name });
  return (
    <a className="product-ask-ai" href={`/pulse-ai#product?${params}`}
      aria-label={`Ask Pulse AI about ${product.name}`}>
      <Sparkles size={16} aria-hidden="true" /> Ask AI
    </a>
  );
}
