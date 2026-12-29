const EARTH_KM = 6371;

export function haversineKm(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-15) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function polygonsOf(geometry: GeoJSON.Geometry): number[][][][] {
  if (geometry.type === "Polygon") return [geometry.coordinates as number[][][]];
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates as number[][][][];
  }
  return [];
}

export function pointInGeometry(
  lon: number,
  lat: number,
  geometry: GeoJSON.Geometry,
): boolean {
  for (const polygon of polygonsOf(geometry)) {
    if (!polygon.length) continue;
    if (
      pointInRing(lon, lat, polygon[0]) &&
      !polygon.slice(1).some((hole) => pointInRing(lon, lat, hole))
    ) {
      return true;
    }
  }
  return false;
}

function distToSegmentKm(
  lon: number,
  lat: number,
  a: number[],
  b: number[],
): number {
  const ax = a[0];
  const ay = a[1];
  const bx = b[0];
  const by = b[1];
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((lon - ax) * dx + (lat - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return haversineKm(lon, lat, ax + t * dx, ay + t * dy);
}

export function minDistanceToGeometryKm(
  lon: number,
  lat: number,
  geometry: GeoJSON.Geometry,
): number {
  if (pointInGeometry(lon, lat, geometry)) return 0;
  let best = Number.POSITIVE_INFINITY;
  for (const polygon of polygonsOf(geometry)) {
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        best = Math.min(best, distToSegmentKm(lon, lat, ring[i - 1], ring[i]));
      }
    }
  }
  return best;
}

export function travelHint(distanceKm: number): string {
  const walk = Math.round((distanceKm / 5) * 60);
  const cycle = Math.round((distanceKm / 15) * 60);
  const transit = Math.round(8 + (distanceKm / 22) * 60);
  return `About ${walk} min walk, ${cycle} min cycle, or ${transit} min by public transport. This is a straight-line estimate, not a journey plan.`;
}

export function formatKm(distanceKm: number): string {
  if (distanceKm < 10) return `${distanceKm.toFixed(1)} km`;
  return `${Math.round(distanceKm)} km`;
}
