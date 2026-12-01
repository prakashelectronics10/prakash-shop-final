import { productAttributePayload, productAttributeRows } from "./ProductAttributesEditor";

test("pasted attributes add and update specifications while keeping manual attributes", () => {
  const rows = productAttributeRows([
    { label: "Model", value: "Megamite" },
    { label: "Installation available", value: "" },
  ]);

  const pasted = " model : meginite55\r\n\r\nRated power: 75 W\nAspect ratio: 16:9\nNote:  ";
  expect(productAttributePayload(rows, pasted)).toEqual([
    { label: "Model", value: "meginite55" },
    { label: "Installation available", value: "" },
    { label: "Rated power", value: "75 W" },
    { label: "Aspect ratio", value: "16:9" },
    { label: "Note", value: "" },
  ]);
  expect(rows[0].value).toBe("Megamite");
});

test("uses the last pasted value when a name occurs more than once", () => {
  expect(productAttributePayload([], "Rated power: 40 W\nrated power: 75 W")).toEqual([
    { label: "Rated power", value: "75 W" },
  ]);
});

test.each(["Rated power 75 W", ": 75 W"])("identifies the line with invalid attribute text %s", (line) => {
  expect(() => productAttributePayload([], `Model: meginite55\n\n${line}`)).toThrow("Extra attributes line 3");
});
