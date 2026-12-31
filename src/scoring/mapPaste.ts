export interface ParsedPoint {
  lat: number;
  lon: number;
  name: string;
}

export interface PasteResult {
  point?: ParsedPoint;
  hint?: string;
  error?: string;
}

const LONDON = { west: -0.56, south: 51.24, east: 0.38, north: 51.74 };

export function nearLondon(lat: number, lon: number): boolean {
  return lon >= LONDON.west && lon <= LONDON.east && lat >= LONDON.south && lat <= LONDON.north;
}

function asPoint(lat: number, lon: number, name = "Dropped pin"): ParsedPoint | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  // A pasted pair can arrive as lon, lat. London latitude is near 51.
  if (Math.abs(lat) < 40 && Math.abs(lon) > 40) {
    const swap = lat;
    lat = lon;
    lon = swap;
  }
  return { lat, lon, name };
}

function parseCoordText(raw: string): ParsedPoint | null {
  const text = raw.trim();
  const dms = text.match(
    /^\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([NSns])?\s*[, ]\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([EWew])?\s*$/,
  );
  if (dms) {
    let lat = Number(dms[1]);
    let lon = Number(dms[3]);
    if (dms[2]?.toUpperCase() === "S") lat = -Math.abs(lat);
    if (dms[2]?.toUpperCase() === "N") lat = Math.abs(lat);
    if (dms[4]?.toUpperCase() === "W") lon = -Math.abs(lon);
    if (dms[4]?.toUpperCase() === "E") lon = Math.abs(lon);
    return asPoint(lat, lon);
  }
  const hemi = text.match(
    /^\s*([NSns])\s*([+-]?\d+(?:\.\d+)?)\s*[, ]\s*([EWew])\s*([+-]?\d+(?:\.\d+)?)\s*$/,
  );
  if (hemi) {
    const lat = (hemi[1].toUpperCase() === "S" ? -1 : 1) * Math.abs(Number(hemi[2]));
    const lon = (hemi[3].toUpperCase() === "W" ? -1 : 1) * Math.abs(Number(hemi[4]));
    return asPoint(lat, lon);
  }
  return null;
}

function decodePlaceName(url: string): string {
  const match = url.match(/\/place\/([^/@]+)/);
  if (!match) return "Dropped pin";
  try {
    return decodeURIComponent(match[1].replace(/\+/g, " ")).trim() || "Dropped pin";
  } catch {
    return "Dropped pin";
  }
}

function pointFromUrl(raw: string): ParsedPoint | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const name = decodePlaceName(raw);
  const bang = raw.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (bang) return asPoint(Number(bang[1]), Number(bang[2]), name);
  const at = raw.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (at) return asPoint(Number(at[1]), Number(at[2]), name);
  for (const key of ["q", "query", "ll", "sll", "destination", "daddr", "center"]) {
    const value = url.searchParams.get(key);
    if (!value) continue;
    const pair = value.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (pair) return asPoint(Number(pair[1]), Number(pair[2]), name);
  }
  return null;
}

export function parsePlacePaste(raw: string): PasteResult {
  const text = raw.trim();
  if (!text) return {};
  if (/^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\b/i.test(text)) {
    return {
      hint: "This short map link cannot open offline. Paste the full Google Maps URL or the coordinates.",
    };
  }
  const point = parseCoordText(text) ?? (/^https?:\/\//i.test(text) ? pointFromUrl(text) : null);
  if (!point) {
    if (/^https?:\/\//i.test(text) && /google\.[^/]+\/maps|maps\.apple\.com/i.test(text)) {
      return { error: "The map link has no coordinates. Paste the full URL or the latitude and longitude." };
    }
    return {};
  }
  if (!nearLondon(point.lat, point.lon)) {
    return { error: "That point is outside London. Paste a London coordinate or map link." };
  }
  return { point };
}
