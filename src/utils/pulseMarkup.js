// Draw normalized vector gestures into a transparent layer. Erasing affects
// annotations only, never the original photo. All sizes are relative to width.
export function drawMarkup(ctx, operations, width, height) {
  ctx.clearRect(0, 0, width, height);
  for (const operation of operations) {
    if (!operation?.points?.length) continue;
    const points = operation.points.map(({ x, y }) => ({ x: x * width, y: y * height }));
    const start = points[0], end = points[points.length - 1];
    const lineWidth = Math.max(1, operation.width * width);
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = operation.color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.globalCompositeOperation = operation.tool === "eraser" ? "destination-out" : "source-over";
    if (operation.tool === "pen" || operation.tool === "eraser") {
      ctx.beginPath();
      if (points.length === 1) {
        ctx.arc(start.x, start.y, lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.moveTo(start.x, start.y);
        for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }
    const left = Math.min(start.x, end.x), top = Math.min(start.y, end.y);
    const w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
    const cx = left + w / 2, cy = top + h / 2;
    ctx.beginPath();
    const polygon = (vertices) => {
      vertices.forEach(([x, y], index) => index === 0 ? ctx.moveTo(left + x * w, top + y * h) : ctx.lineTo(left + x * w, top + y * h));
      ctx.closePath();
    };
    switch (operation.tool) {
      case "arrow": {
        const angle = Math.atan2(end.y - start.y, end.x - start.x);
        const head = Math.min(Math.hypot(w, h) * .45, Math.max(lineWidth * 3.8, width * .018));
        ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y);
        for (const side of [-1, 1]) {
          ctx.moveTo(end.x - head * Math.cos(angle + side * Math.PI / 6), end.y - head * Math.sin(angle + side * Math.PI / 6));
          ctx.lineTo(end.x, end.y);
        }
        break;
      }
      case "rectangle": ctx.rect(left, top, w, h); break;
      case "circle": ctx.ellipse(cx, cy, Math.max(.1, w / 2), Math.max(.1, h / 2), 0, 0, Math.PI * 2); break;
      case "triangle": polygon([[.5, 0], [1, 1], [0, 1]]); break;
      case "diamond": polygon([[.5, 0], [1, .5], [.5, 1], [0, .5]]); break;
      case "star": polygon(Array.from({ length: 10 }, (_, i) => {
        const angle = i * Math.PI / 5 - Math.PI / 2;
        const radius = i % 2 ? .22 : .5;
        return [.5 + Math.cos(angle) * radius, .5 + Math.sin(angle) * radius];
      })); break;
      case "heart":
        ctx.moveTo(cx, top + h * .24);
        ctx.bezierCurveTo(left - w * .1, top - h * .25, left - w * .16, top + h * .45, cx, top + h);
        ctx.bezierCurveTo(left + w * 1.16, top + h * .45, left + w * 1.1, top - h * .25, cx, top + h * .24);
        ctx.closePath(); break;
      default: ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y);
    }
    ctx.stroke();
    ctx.restore();
  }
}

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_EDGE = 4096;

function canvasData(canvas, mimeType, quality) {
  const result = canvas.toDataURL(mimeType, quality);
  const base64 = result.split(",")[1];
  if (!base64) return null;
  const bytes = Math.floor(base64.length * .75) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
  return bytes <= MAX_BYTES ? { preview: result, base64, mimeType: result.slice(5, result.indexOf(";")) } : null;
}

// Flatten the original plus annotations at image resolution (not screenshot
// resolution). Preserve PNG transparency where possible and respect the
// composer's existing 4 MB image limit.
export function exportMarkup(image, operations) {
  const canvas = document.createElement("canvas");
  const overlay = document.createElement("canvas");
  const originalWidth = image.naturalWidth, originalHeight = image.naturalHeight;
  if (!originalWidth || !originalHeight) throw new Error("Image is not ready.");
  let ratio = Math.min(1, MAX_EDGE / Math.max(originalWidth, originalHeight));
  for (let attempt = 0; attempt < 7; attempt++) {
    const width = Math.max(1, Math.round(originalWidth * ratio)), height = Math.max(1, Math.round(originalHeight * ratio));
    canvas.width = overlay.width = width;
    canvas.height = overlay.height = height;
    const ctx = canvas.getContext("2d");
    const marks = overlay.getContext("2d");
    if (!ctx || !marks) throw new Error("Image editing is unavailable.");
    ctx.drawImage(image, 0, 0, width, height);
    drawMarkup(marks, operations, width, height);
    ctx.drawImage(overlay, 0, 0);
    const png = canvasData(canvas, "image/png");
    if (png) return png;
    // WebP preserves transparency and is accepted by the existing image API.
    for (const quality of [.9, .75, .6]) {
      const webp = canvasData(canvas, "image/webp", quality);
      if (webp) return webp;
    }
    ratio *= .72;
  }
  throw new Error("Edited image is too large. Try a smaller photo.");
}
