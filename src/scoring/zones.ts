import { contours } from "d3-contour";
import { Delaunay } from "d3-delaunay";
import polygonClipping from "polygon-clipping";
import type { BoroughGeometry, StationRecord } from "../city/schema";
import type { AreaScore } from "./score";
import { scoreColour, scoreHeight, type ScoreRange } from "./colour";

type Position = [number, number];
type Ring = Position[];
type Polygon = Ring[];
type MultiPolygon = Polygon[];

export interface ZoneCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: Record<string, string | number | boolean>;
    geometry: {
      type: "Polygon" | "MultiPolygon";
      coordinates: Polygon | MultiPolygon;
    };
  }>;
}

const CATCHMENT_KM = 1.35;
const KM_PER_DEG = 111.32;

function closeRing(ring: Ring): Ring {
  if (!ring.length) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return ring;
  return [...ring, [first[0], first[1]]];
}

function geometryToMultiPolygon(geometry: GeoJSON.Geometry): MultiPolygon {
  if (geometry.type === "Polygon") {
    return [geometry.coordinates.map((ring) => closeRing(ring as Ring))];
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.map((polygon) =>
      polygon.map((ring) => closeRing(ring as Ring)),
    );
  }
  return [];
}

function pointInRing(lon: number, lat: number, ring: Ring): boolean {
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

export function pointInLondon(
  lon: number,
  lat: number,
  geometry: BoroughGeometry,
): boolean {
  for (const feature of geometry.features) {
    const polygons = geometryToMultiPolygon(feature.geometry);
    for (const polygon of polygons) {
      if (!polygon.length) continue;
      if (
        pointInRing(lon, lat, polygon[0]) &&
        !polygon.slice(1).some((hole) => pointInRing(lon, lat, hole))
      ) {
        return true;
      }
    }
  }
  return false;
}

let londonCache: MultiPolygon | null = null;

export function londonBoundary(geometry: BoroughGeometry): MultiPolygon {
  if (londonCache) return londonCache;
  const polygons = geometry.features.flatMap((feature) =>
    geometryToMultiPolygon(feature.geometry),
  );
  if (!polygons.length) {
    londonCache = [];
    return londonCache;
  }
  londonCache = polygonClipping.union(polygons[0], ...polygons.slice(1));
  return londonCache;
}

function circlePolygon(lon: number, lat: number, radiusKm: number): Polygon {
  const ring: Ring = [];
  const latRadius = radiusKm / KM_PER_DEG;
  const lonRadius = radiusKm / (KM_PER_DEG * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= 36; i++) {
    const angle = (i / 36) * Math.PI * 2;
    ring.push([lon + Math.cos(angle) * lonRadius, lat + Math.sin(angle) * latRadius]);
  }
  return [closeRing(ring)];
}

function multiPolygonGeometry(multi: MultiPolygon): ZoneCollection["features"][number]["geometry"] | null {
  const cleaned = multi
    .map((polygon) => polygon.map((ring) => closeRing(ring)).filter((ring) => ring.length >= 4))
    .filter((polygon) => polygon.length > 0);
  if (!cleaned.length) return null;
  if (cleaned.length === 1) {
    return { type: "Polygon", coordinates: cleaned[0] };
  }
  return { type: "MultiPolygon", coordinates: cleaned };
}

export function buildVoronoiZones(
  stations: StationRecord[],
  geometry: BoroughGeometry,
): ZoneCollection {
  const london = londonBoundary(geometry);
  const points = stations.map((station) => [station.lon, station.lat] as [number, number]);
  const delaunay = Delaunay.from(points);
  const voronoi = delaunay.voronoi([-0.62, 51.2, 0.42, 51.78]);
  const features: ZoneCollection["features"] = [];

  stations.forEach((station, index) => {
    const cell = voronoi.cellPolygon(index);
    if (!cell || cell.length < 4) return;
    const cellPolygon: Polygon = [closeRing(cell.map((point) => [point[0], point[1]]))];
    let clipped: MultiPolygon = [];
    try {
      const withinCatchment = polygonClipping.intersection(
        cellPolygon,
        circlePolygon(station.lon, station.lat, CATCHMENT_KM),
      );
      if (!withinCatchment.length || !london.length) return;
      clipped = polygonClipping.intersection(withinCatchment, london);
    } catch {
      return;
    }
    const shape = multiPolygonGeometry(clipped);
    if (!shape) return;
    features.push({
      type: "Feature",
      properties: {
        id: station.id,
        name: station.name,
      },
      geometry: shape,
    });
  });

  return { type: "FeatureCollection", features };
}

export function paintZones(
  zones: ZoneCollection,
  scores: Map<string, AreaScore>,
  range: ScoreRange,
  selectedId: string | null,
  hoverId: string | null,
): ZoneCollection {
  return {
    type: "FeatureCollection",
    features: zones.features.map((feature) => {
      const id = String(feature.properties.id);
      const row = scores.get(id);
      const excluded = Boolean(row?.excluded);
      const score = row?.score ?? 0;
      return {
        ...feature,
        properties: {
          ...feature.properties,
          score,
          excluded,
          color: scoreColour(score, excluded, range),
          height: scoreHeight(score, excluded),
          active: id === selectedId || id === hoverId,
        },
      };
    }),
  };
}

const maskCache = new Map<string, boolean[]>();

function londonMask(
  geometry: BoroughGeometry,
  cols: number,
  rows: number,
  west: number,
  south: number,
  east: number,
  north: number,
): boolean[] {
  const key = `${cols}:${rows}:${west}:${south}:${east}:${north}`;
  const cached = maskCache.get(key);
  if (cached) return cached;
  const mask = new Array<boolean>(cols * rows);
  for (let row = 0; row < rows; row++) {
    const lat = south + ((row + 0.5) / rows) * (north - south);
    for (let col = 0; col < cols; col++) {
      const lon = west + ((col + 0.5) / cols) * (east - west);
      mask[row * cols + col] = pointInLondon(lon, lat, geometry);
    }
  }
  maskCache.set(key, mask);
  return mask;
}

interface Grid {
  cols: number;
  rows: number;
  west: number;
  south: number;
  east: number;
  north: number;
  values: number[];
  cover: boolean[];
}

function buildScoreGrid(
  stations: StationRecord[],
  scores: Map<string, AreaScore>,
  geometry: BoroughGeometry,
  bounds: [[number, number], [number, number]],
  cellDeg: number,
): Grid {
  const [[west, south], [east, north]] = bounds;
  const cols = Math.max(8, Math.ceil((east - west) / cellDeg));
  const rows = Math.max(8, Math.ceil((north - south) / cellDeg));
  const values = new Array<number>(cols * rows).fill(Number.NaN);
  const cover = new Array<boolean>(cols * rows).fill(false);
  const open = stations.filter((station) => {
    const row = scores.get(station.id);
    return row && !row.excluded;
  });
  const bucket = 0.02;
  const buckets = new Map<string, StationRecord[]>();
  for (const station of open) {
    const key = `${Math.floor(station.lon / bucket)}:${Math.floor(station.lat / bucket)}`;
    const list = buckets.get(key) ?? [];
    list.push(station);
    buckets.set(key, list);
  }
  const mask = londonMask(geometry, cols, rows, west, south, east, north);

  for (let row = 0; row < rows; row++) {
    const lat = south + ((row + 0.5) / rows) * (north - south);
    for (let col = 0; col < cols; col++) {
      const lon = west + ((col + 0.5) / cols) * (east - west);
      const index = row * cols + col;
      if (!mask[index]) continue;
      let weightSum = 0;
      let scoreSum = 0;
      let nearest = Infinity;
      const bx = Math.floor(lon / bucket);
      const by = Math.floor(lat / bucket);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (const station of buckets.get(`${bx + ox}:${by + oy}`) ?? []) {
            const dx = (lon - station.lon) * Math.cos((lat * Math.PI) / 180) * KM_PER_DEG;
            const dy = (lat - station.lat) * KM_PER_DEG;
            const dist = Math.hypot(dx, dy);
            if (dist < nearest) nearest = dist;
            if (dist > CATCHMENT_KM) continue;
            const weight = 1 / (dist * dist + 0.04);
            weightSum += weight;
            scoreSum += weight * (scores.get(station.id)?.score ?? 0);
          }
        }
      }
      if (weightSum > 0 && nearest <= CATCHMENT_KM) {
        values[index] = scoreSum / weightSum;
        cover[index] = true;
      }
    }
  }

  const floor = open.length
    ? Math.min(...open.map((station) => scores.get(station.id)?.score ?? 0)) - 8
    : 0;
  for (let i = 0; i < values.length; i++) {
    if (!cover[i]) values[i] = floor;
  }

  return { cols, rows, west, south, east, north, values, cover };
}

function gridPoint(grid: Grid, x: number, y: number): Position {
  const lon = grid.west + (x / grid.cols) * (grid.east - grid.west);
  const lat = grid.south + (y / grid.rows) * (grid.north - grid.south);
  return [lon, lat];
}

function projectRing(grid: Grid, ring: Array<[number, number]>): Ring {
  return closeRing(ring.map(([x, y]) => gridPoint(grid, x, y)));
}

function chaikin(ring: Ring, iterations: number): Ring {
  let current = ring.slice(0, -1);
  for (let step = 0; step < iterations; step++) {
    const next: Ring = [];
    for (let i = 0; i < current.length; i++) {
      const a = current[i];
      const b = current[(i + 1) % current.length];
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    current = next;
  }
  return closeRing(current);
}

export function buildContourSurface(
  stations: StationRecord[],
  scoreRows: AreaScore[],
  geometry: BoroughGeometry,
  bounds: [[number, number], [number, number]],
  range: ScoreRange,
): { fills: ZoneCollection; lines: ZoneCollection; hills: ZoneCollection } {
  const scores = new Map(scoreRows.map((row) => [row.id, row]));
  const grid = buildScoreGrid(stations, scores, geometry, bounds, 0.0028);
  const span = Math.max(0.4, range.max - range.min);
  const thresholds = Array.from({ length: 9 }, (_, index) => range.min + (span * index) / 8);
  const generator = contours().size([grid.cols, grid.rows]).thresholds(thresholds).smooth(true);
  const bands = generator(grid.values);

  const fills: ZoneCollection["features"] = [];
  const lines: ZoneCollection["features"] = [];
  bands.forEach((band, bandIndex) => {
    const color = scoreColour(band.value, false, range);
    const height = scoreHeight(band.value, false);
    for (const polygon of band.coordinates) {
      const rings = polygon.map((ring) =>
        chaikin(projectRing(grid, ring as Array<[number, number]>), 2),
      );
      if (!rings.length || rings[0].length < 4) continue;
      fills.push({
        type: "Feature",
        properties: {
          id: `band-${bandIndex}`,
          score: band.value,
          color,
          height,
          band: bandIndex,
        },
        geometry: { type: "Polygon", coordinates: rings },
      });
      lines.push({
        type: "Feature",
        properties: { score: band.value },
        geometry: { type: "Polygon", coordinates: [rings[0]] },
      });
    }
  });

  const hillGrid = buildScoreGrid(stations, scores, geometry, bounds, 0.0075);
  const hills: ZoneCollection["features"] = [];
  const lonStep = (hillGrid.east - hillGrid.west) / hillGrid.cols;
  const latStep = (hillGrid.north - hillGrid.south) / hillGrid.rows;
  for (let row = 0; row < hillGrid.rows; row++) {
    for (let col = 0; col < hillGrid.cols; col++) {
      const index = row * hillGrid.cols + col;
      if (!hillGrid.cover[index]) continue;
      const score = hillGrid.values[index];
      const west = hillGrid.west + col * lonStep;
      const south = hillGrid.south + row * latStep;
      const ring = closeRing([
        [west, south],
        [west + lonStep, south],
        [west + lonStep, south + latStep],
        [west, south + latStep],
      ]);
      hills.push({
        type: "Feature",
        properties: {
          id: `hill-${index}`,
          score,
          color: scoreColour(score, false, range),
          height: scoreHeight(score, false),
        },
        geometry: { type: "Polygon", coordinates: [ring] },
      });
    }
  }

  return {
    fills: { type: "FeatureCollection", features: fills },
    lines: { type: "FeatureCollection", features: lines },
    hills: { type: "FeatureCollection", features: hills },
  };
}

export function nearestOpenStation(
  lon: number,
  lat: number,
  stations: StationRecord[],
  scores: Map<string, AreaScore>,
): StationRecord | null {
  let best: StationRecord | null = null;
  let bestDist = Infinity;
  for (const station of stations) {
    const row = scores.get(station.id);
    if (!row || row.excluded) continue;
    const dx = (lon - station.lon) * Math.cos((lat * Math.PI) / 180);
    const dy = lat - station.lat;
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      best = station;
    }
  }
  return best;
}
