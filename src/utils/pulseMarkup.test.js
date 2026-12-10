import { drawMarkup, exportMarkup } from "./pulseMarkup";

function context() {
  return Object.fromEntries(["clearRect", "save", "restore", "beginPath", "arc", "fill", "stroke", "moveTo", "lineTo", "rect", "ellipse", "closePath", "bezierCurveTo", "drawImage"].map((name) => [name, jest.fn()]));
}
const points = [{ x: .1, y: .2 }, { x: .8, y: .9 }];
const op = (tool) => ({ tool, points, width: .02, color: "#ef4444" });

test("all shape tools use the scaled original photo coordinates", () => {
  for (const tool of ["line", "arrow", "rectangle", "circle", "triangle", "diamond", "star", "heart"]) {
    const ctx = context();
    drawMarkup(ctx, [op(tool)], 1000, 500);
    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(ctx.lineWidth).toBe(20);
    expect(ctx.globalCompositeOperation).toBe("source-over");
  }
  const ctx = context();
  drawMarkup(ctx, [op("pen"), op("eraser")], 1000, 500);
  expect(ctx.stroke).toHaveBeenCalledTimes(2);
  expect(ctx.globalCompositeOperation).toBe("destination-out");
  expect(ctx.save).toHaveBeenCalledTimes(2);
  expect(ctx.restore).toHaveBeenCalledTimes(2);
});

test("save draws the original and transparent markup separately, preserving original dimensions and image bytes", () => {
  const original = { naturalWidth: 1280, naturalHeight: 720 };
  const contexts = [context(), context()];
  const ctx = jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => contexts.shift() || context());
  const data = jest.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,YQ==");
  const base = contexts[0], marks = contexts[1];
  try {
    expect(exportMarkup(original, [op("pen"), op("eraser")])).toEqual({ preview: "data:image/png;base64,YQ==", base64: "YQ==", mimeType: "image/png" });
    expect(base.drawImage.mock.calls[0]).toEqual([original, 0, 0, 1280, 720]);
    expect(base.drawImage.mock.calls[1][0]).toBeInstanceOf(HTMLCanvasElement);
    expect(marks.globalCompositeOperation).toBe("destination-out");
  } finally { ctx.mockRestore(); data.mockRestore(); }
});
