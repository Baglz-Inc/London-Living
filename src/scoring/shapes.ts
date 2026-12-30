import { haversineKm } from "./geo";

export type Coord = [number, number];

interface Projection {
  km: number;
  along: number;
  point: Coord;
  index: number;
}

function projectOnShape(shape: Coord[], lon: number, lat: number): Projection {
  let best: Projection = {
    km: Infinity,
    along: 0,
    point: shape[0],
    index: 0,
  };
  let walked = 0;
  for (let i = 0; i < shape.length - 1; i += 1) {
    const start = shape[i];
    const end = shape[i + 1];
    const span = haversineKm(start[0], start[1], end[0], end[1]);
    const lat0 = ((start[1] + end[1]) / 2) * (Math.PI / 180);
    const x1 = start[0] * Math.cos(lat0);
    const y1 = start[1];
    const x2 = end[0] * Math.cos(lat0);
    const y2 = end[1];
    const x = lon * Math.cos(lat0);
    const y = lat;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const denom = dx * dx + dy * dy;
    const t = denom === 0 ? 0 : Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / denom));
    const point: Coord = [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
    const km = haversineKm(lon, lat, point[0], point[1]);
    if (km < best.km) {
      best = { km, along: walked + span * t, point, index: i };
    }
    walked += span;
  }
  return best;
}

function extract(shape: Coord[], start: Projection, end: Projection): Coord[] {
  const forward = start.along <= end.along;
  const from = forward ? start : end;
  const to = forward ? end : start;
  const coords: Coord[] = [from.point];
  for (let i = from.index + 1; i <= to.index; i += 1) {
    coords.push(shape[i]);
  }
  coords.push(to.point);
  const cleaned: Coord[] = [];
  for (const point of coords) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || prev[0] !== point[0] || prev[1] !== point[1]) cleaned.push(point);
  }
  return forward ? cleaned : cleaned.reverse();
}

function pathLength(coords: Coord[]): number {
  let total = 0;
  for (let i = 0; i < coords.length - 1; i += 1) {
    total += haversineKm(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]);
  }
  return total;
}

export function sliceAlongStations(
  shapes: Coord[][] | undefined,
  stations: Array<{ lon: number; lat: number }>,
  maxSnapKm = 0.35,
): Coord[] | null {
  if (!shapes?.length || stations.length < 2) return null;
  let best: { coords: Coord[]; score: number } | null = null;
  for (const shape of shapes) {
    if (shape.length < 2) continue;
    const projections = stations.map((station) => projectOnShape(shape, station.lon, station.lat));
    if (projections.some((item) => item.km > maxSnapKm)) continue;
    let increasing = true;
    let decreasing = true;
    for (let i = 1; i < projections.length; i += 1) {
      if (projections[i].along + 0.02 < projections[i - 1].along) increasing = false;
      if (projections[i].along - 0.02 > projections[i - 1].along) decreasing = false;
    }
    if (!increasing && !decreasing) continue;
    const coords = extract(shape, projections[0], projections[projections.length - 1]);
    if (coords.length < 2) continue;
    const direct = haversineKm(
      stations[0].lon,
      stations[0].lat,
      stations[stations.length - 1].lon,
      stations[stations.length - 1].lat,
    );
    const length = pathLength(coords);
    if (direct > 0.2 && length > direct * 3.2) continue;
    const snap = projections.reduce((sum, item) => sum + item.km, 0);
    const score = snap + length * 0.01;
    if (!best || score < best.score) best = { coords, score };
  }
  return best?.coords ?? null;
}

export function sliceLine(
  shapes: Coord[][] | undefined,
  from: { lon: number; lat: number },
  to: { lon: number; lat: number },
  maxSnapKm = 0.35,
): Coord[] | null {
  return sliceAlongStations(shapes, [from, to], maxSnapKm);
}

export function edgeGeometry(
  edges: Record<string, number[][]> | undefined,
  line: string,
  fromId: string,
  toId: string,
): Coord[] | null {
  if (!edges) return null;
  const direct = edges[`${line}|${fromId}|${toId}`];
  if (direct && direct.length >= 2) return direct as Coord[];
  const reverse = edges[`${line}|${toId}|${fromId}`];
  if (reverse && reverse.length >= 2) return [...(reverse as Coord[])].reverse();
  return null;
}

export function appendCoords(target: Coord[], piece: Coord[]): void {
  if (!piece.length) return;
  const start = target.length && piece.length && target[target.length - 1][0] === piece[0][0] && target[target.length - 1][1] === piece[0][1] ? 1 : 0;
  for (let i = start; i < piece.length; i += 1) target.push(piece[i]);
}

export function straight(from: { lon: number; lat: number }, to: { lon: number; lat: number }): Coord[] {
  return [
    [from.lon, from.lat],
    [to.lon, to.lat],
  ];
}
