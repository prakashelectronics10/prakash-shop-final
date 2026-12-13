const DEFAULT_STAGE_COLOR = "#F0F6FF";
const STAGE_HEX = /^#[0-9a-f]{6}$/i;

function normalizeStageColor(value) {
  if (typeof value !== "string") return null;
  const color = value.trim();
  return STAGE_HEX.test(color) ? color.toUpperCase() : null;
}

function stageColorOrDefault(value) {
  return normalizeStageColor(value) ?? DEFAULT_STAGE_COLOR;
}

module.exports = { DEFAULT_STAGE_COLOR, STAGE_HEX, normalizeStageColor, stageColorOrDefault };
