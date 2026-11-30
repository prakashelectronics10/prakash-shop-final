import { useId, useRef } from "react";
import { Plus, Trash2 } from "lucide-react";

let nextRowId = 0;

function createRow({ label, value } = {}) {
  return { id: nextRowId++, label: String(label ?? ""), value: String(value ?? "") };
}

export function productAttributeRows(specifications) {
  return Array.isArray(specifications) ? specifications.filter(Boolean).map((item) => createRow(item)) : [];
}

export function productAttributePayload(rows) {
  return rows.map(({ label, value }) => ({ label: label.trim(), value: value.trim() }))
    .filter(({ label, value }) => label || value);
}

export function ProductAttributesEditor({ rows, onChange }) {
  const id = useId();
  const focusNext = useRef(null);
  const addButtonRef = useRef(null);

  function addRow() {
    const row = createRow();
    focusNext.current = row.id;
    onChange([...rows, row]);
  }

  function updateRow(id, field, value) {
    onChange(rows.map((row) => row.id === id ? { ...row, [field]: value } : row));
  }

  function removeRow(index) {
    const neighbor = rows[index + 1] || rows[index - 1];
    if (neighbor) focusNext.current = neighbor.id;
    else addButtonRef.current?.focus();
    onChange(rows.filter((_, rowIndex) => rowIndex !== index));
  }

  return (
    <section className="admin-form-section" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>Extra attributes</h3>
      <p className="muted">Shown under Complete information. Leave the value blank to show a note.</p>
      {rows.length > 0 && <div className="admin-product-attributes-list">
        {rows.map((row, index) => (
          <div className="admin-product-attribute-row" key={row.id}>
            <div className="field admin-product-attribute-label">
              <label htmlFor={`${id}-${row.id}-label`}>Attribute name</label>
              <input id={`${id}-${row.id}-label`} value={row.label} placeholder="e.g. Rated power"
                onChange={(event) => updateRow(row.id, "label", event.target.value)}
                ref={(input) => {
                  if (input && focusNext.current === row.id) {
                    focusNext.current = null;
                    input.focus();
                  }
                }} />
            </div>
            <div className="field admin-product-attribute-value">
              <label htmlFor={`${id}-${row.id}-value`}>Value</label>
              <textarea id={`${id}-${row.id}-value`} rows={1} value={row.value} placeholder="e.g. 1500 W"
                onChange={(event) => updateRow(row.id, "value", event.target.value)} />
            </div>
            <button type="button" className="ghost-button admin-product-attribute-remove" title="Remove attribute"
              aria-label={`Remove attribute ${index + 1}`}
              onClick={() => removeRow(index)}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>}
      <button ref={addButtonRef} type="button" className="ghost-button admin-product-attribute-add" onClick={addRow}>
        <Plus size={16} aria-hidden="true" /> Add attribute
      </button>
    </section>
  );
}
