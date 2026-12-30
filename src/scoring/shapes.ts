import { haversineKm } from "./geo";

export type Coord = [number, number];

function nearestIndex(shape: Coord[], lon: number, lat: number): { index: number; km: number } {
  let index = 0;
  let km = Infinity;
  for (let i = 0; i < shape.length; i += 1) {
    const dist = haversineKm(lon, lat, shape[i][0], shape[i][1]);
    if (dist < km) {
      km = dist;
      index = i;
    }
  }
  return { index, km };
}

export function sliceLine(
  shapes: Coord[][] | undefined,
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  maxSnapKm = 0.55,
): Coord[] | null {
  if (!shapes?.length) return null;
  let best: { coords: Coord[]; score: number } | null = null;
  for (const shape of shapes) {
    if (shape.length < 2) continue;
    const start = nearestIndex(shape, from.lon, from.lat);
    const end = nearestIndex(shape, to.lon, to.lat);
    if (start.km > maxSnapKm || end.km > maxSnapKm) continue;
    if (start.index === end.index) continue;
    const slice =
      start.index < end.index
        ? shape.slice(start.index, end.index + 1)
        : shape.slice(end.index, start.index + 1).reverse();
    if (slice.length < 2) continue;
    const score = start.km + end.km + Math.abs(start.index - end.index) * 0.0001;
    if (!best || score < best.score) {
      best = {
        coords: [[from.lon, from.lat], ...slice, [to.lon, to.lat]],
        score,
      };
    }
  }
  return best?.coords ?? null;
}

export function straight(from: { lon: number; lat: number }, to: { lon: number; lat: number }): Coord[] {
  return [
    [from.lon, from.lat],
    [to.lon, to.lat],
  ];
}
