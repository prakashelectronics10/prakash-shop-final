import { ArrowUpRight, Sparkles } from "lucide-react";
import { productAskAIPath, serviceAskAIPath } from "../../utils/pulseAISearchPrompt";
import "./ProductAskAI.css";

function AskAIChip({ href, name, className }) {
  if (!href) return null;
  return (
    <a className={`ask-ai-chip ${className}`} href={href}
      aria-label={`Ask Pulse AI about ${name}`}>
      <Sparkles className="ask-ai-chip-sparkle" size={15} aria-hidden="true" />
      <span>Ask AI</span>
      <ArrowUpRight size={12} className="ask-ai-chip-arrow" aria-hidden="true" />
    </a>
  );
}

export function ProductAskAI({ product, collection }) {
  return <AskAIChip href={productAskAIPath(product, collection)} name={product?.name} className="product-ask-ai" />;
}

export function ServiceAskAI({ service }) {
  return <AskAIChip href={serviceAskAIPath(service)} name={service?.title} className="service-ask-ai" />;
}
