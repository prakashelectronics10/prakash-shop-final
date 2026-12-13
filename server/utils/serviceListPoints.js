const listMarker = /^(?:[-*•]|\d{1,3}[.)])\s+/u;

function displayServicePoints(value, { legacy = true } = {}) {
  const entries = (Array.isArray(value) ? value : [value])
    .filter((item) => typeof item === "string")
    .flatMap((item) => item.split(/\r?\n/))
    .map((line) => line.trim())
    .filter(Boolean);
  if (!legacy || !entries.length || !listMarker.test(entries[0])) {
    return entries.map((line) => line.replace(listMarker, ""));
  }

  // Older admin builds stored every comma fragment as its own array item.
  // A numbered/bulleted line marks the beginning of a new point in those records.
  const points = [];
  for (const line of entries) {
    if (listMarker.test(line)) points.push(line.replace(listMarker, ""));
    else points[points.length - 1] += `, ${line}`;
  }
  return points;
}

function serviceDetailInput(input = {}, previous = {}) {
  const result = {};
  for (const field of ["eyebrow", "overview", "whatsappDraft"]) {
    const value = input?.[field] ?? previous?.[field];
    if (typeof value === "string") result[field] = value;
  }
  for (const field of ["idealFor", "steps", "features"]) {
    result[field] = input?.[field] === undefined
      ? displayServicePoints(previous?.[field])
      : displayServicePoints(input[field], { legacy: false });
  }
  return result;
}

function normalizeService(service) {
  return {
    ...service,
    ...(service.highlights && { highlights: displayServicePoints(service.highlights) }),
    ...(service.detail && { detail: { ...service.detail, ...serviceDetailInput({}, service.detail) } }),
  };
}

module.exports = { displayServicePoints, serviceDetailInput, normalizeService };
