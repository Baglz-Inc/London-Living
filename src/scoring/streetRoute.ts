import { haversineKm } from "./geo";
import { straight, type Coord } from "./shapes";

export type StreetMode = "walk" | "cycle";

export interface StreetRoute {
  coordinates: Coord[];
  minutes: number;
  source: "valhalla" | "brouter" | "straight";
  approximate: boolean;
}

const memory = new Map<string, StreetRoute>();

function keyOf(
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  mode: StreetMode,
): string {
  return `${mode}:${from.lat.toFixed(5)},${from.lon.toFixed(5)}:${to.lat.toFixed(5)},${to.lon.toFixed(5)}`;
}

function readCache(key: string): StreetRoute | null {
  const hit = memory.get(key);
  if (hit) return hit;
  try {
    const raw = localStorage.getItem(`route:${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StreetRoute;
    memory.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(key: string, route: StreetRoute) {
  memory.set(key, route);
  try {
    localStorage.setItem(`route:${key}`, JSON.stringify(route));
  } catch {
    // The cache is optional. A full store must not stop the route draw.
  }
}

function decodePolyline(encoded: string, precision = 6): Coord[] {
  const coordinates: Coord[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const factor = 10 ** precision;
  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;
    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const deltaLon = result & 1 ? ~(result >> 1) : result >> 1;
    lon += deltaLon;
    coordinates.push([lon / factor, lat / factor]);
  }
  return coordinates;
}

function straightRoute(
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  mode: StreetMode,
): StreetRoute {
  const km = haversineKm(from.lon, from.lat, to.lon, to.lat);
  const speed = mode === "cycle" ? 15.5 : 4.8;
  return {
    coordinates: straight(from, to),
    minutes: ((km * 1.25) / speed) * 60,
    source: "straight",
    approximate: true,
  };
}

async function fromValhalla(
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  mode: StreetMode,
): Promise<StreetRoute | null> {
  const response = await fetch("https://valhalla1.openstreetmap.de/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      locations: [
        { lat: from.lat, lon: from.lon },
        { lat: to.lat, lon: to.lon },
      ],
      costing: mode === "cycle" ? "bicycle" : "pedestrian",
      directions_options: { units: "kilometers" },
    }),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    trip?: { legs?: Array<{ shape?: string }>; summary?: { time?: number } };
  };
  const shape = payload.trip?.legs?.[0]?.shape;
  const seconds = payload.trip?.summary?.time;
  if (!shape || seconds == null) return null;
  const coordinates = decodePolyline(shape, 6);
  if (coordinates.length < 2) return null;
  return {
    coordinates,
    minutes: seconds / 60,
    source: "valhalla",
    approximate: false,
  };
}

async function fromBrouter(
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  mode: StreetMode,
): Promise<StreetRoute | null> {
  const profile = mode === "cycle" ? "fastbike" : "hiking-mountain";
  const url =
    `https://brouter.de/brouter?lonlats=${from.lon},${from.lat}|${to.lon},${to.lat}` +
    `&profile=${profile}&alternativeidx=0&format=geojson`;
  const response = await fetch(url);
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    features?: Array<{
      geometry?: { coordinates?: Coord[] };
      properties?: { "total-time"?: number };
    }>;
  };
  const feature = payload.features?.[0];
  const coordinates = feature?.geometry?.coordinates;
  const seconds = feature?.properties?.["total-time"];
  if (!coordinates || coordinates.length < 2 || seconds == null) return null;
  return {
    coordinates,
    minutes: seconds / 60,
    source: "brouter",
    approximate: false,
  };
}

export function cachedStreetRoute(
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  mode: StreetMode,
): StreetRoute | null {
  return readCache(keyOf(from, to, mode));
}

export function fallbackStreetRoute(
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  mode: StreetMode,
): StreetRoute {
  return straightRoute(from, to, mode);
}

export async function fetchStreetRoute(
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  mode: StreetMode,
): Promise<StreetRoute> {
  const key = keyOf(from, to, mode);
  const cached = readCache(key);
  if (cached && !cached.approximate) return cached;
  try {
    const valhalla = await fromValhalla(from, to, mode);
    if (valhalla) {
      writeCache(key, valhalla);
      return valhalla;
    }
  } catch {
    // Try the second public router before the straight-line fallback.
  }
  try {
    const brouter = await fromBrouter(from, to, mode);
    if (brouter) {
      writeCache(key, brouter);
      return brouter;
    }
  } catch {
    // The fallback below labels the path as approximate.
  }
  return straightRoute(from, to, mode);
}

export function streetSourceLabel(route: StreetRoute, mode: StreetMode): string {
  const verb = mode === "cycle" ? "cycle" : "walk";
  if (route.source === "valhalla") {
    return `${Math.round(route.minutes)} min ${verb} · Valhalla street route`;
  }
  if (route.source === "brouter") {
    return `${Math.round(route.minutes)} min ${verb} · BRouter street route`;
  }
  return `${Math.round(route.minutes)} min ${verb} · approximate straight line`;
}
