import { ArrowUpRight, Sparkles } from "lucide-react";
import { productAskAIPath } from "../../utils/pulseAISearchPrompt";
import "./ProductAskAI.css";

export function ProductAskAI({ product, collection }) {
  const href = productAskAIPath(product, collection);
  if (!href) return null;
  return (
    <a className="product-ask-ai" href={href}
      aria-label={`Ask Pulse AI about ${product.name}`}>
      <Sparkles className="product-ask-ai-sparkle" size={17} aria-hidden="true" />
      <span>Ask AI</span>
      <ArrowUpRight size={14} className="product-ask-ai-arrow" aria-hidden="true" />
    </a>
  );
}
