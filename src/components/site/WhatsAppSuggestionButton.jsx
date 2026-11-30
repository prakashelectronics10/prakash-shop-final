import { useState } from "react";
import whatsappImage from "../../assets/whatsapp.webp";
import { SuggestionSheet } from "./FirstVisitSuggestions";
import "./WhatsAppSuggestionButton.css";

export function WhatsAppSuggestionButton({ href }) {
  const [open, setOpen] = useState(false);
  if (!href) return null;

  return (
    <>
      <button
        type="button"
        className="whatsapp-suggestion-trigger"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <img src={whatsappImage} alt="" width={28} height={28} />
        WhatsApp
      </button>
      {open && <SuggestionSheet suggestion="whatsapp" whatsappHref={href} onDismiss={() => setOpen(false)} />}
    </>
  );
}
