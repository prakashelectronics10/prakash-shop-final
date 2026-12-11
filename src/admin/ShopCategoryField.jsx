import { useId } from "react";
import { DraftLabel } from "./ListingDrafts";

export function getShopCategoryOptions(categories = [], products = []) {
  const names = new Map();
  for (const value of [...categories, ...products.map((product) => product.category)]) {
    const name = typeof value === "string" ? value.trim() : "";
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

export function ShopCategoryField({ value, onChange, suggestions = [] }) {
  const id = useId();
  const existing = suggestions.find((name) => name.toLowerCase() === String(value || "").trim().toLowerCase());
  return (
    <div className="field shop-category-field">
      <DraftLabel field="category" htmlFor={id}>Category</DraftLabel>
      <input id={id} value={value ?? ""} placeholder="Type a new category"
        onChange={(event) => onChange(event.target.value)} autoComplete="off" />
      <select aria-label="Select existing category" value={existing || ""}
        disabled={!suggestions.length}
        onChange={(event) => { if (event.target.value) onChange(event.target.value); }}>
        <option value="">{suggestions.length ? "Choose an existing category" : "No existing categories yet"}</option>
        {suggestions.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
      <small className="shop-category-hint">Select a saved category or type a new one.</small>
    </div>
  );
}
