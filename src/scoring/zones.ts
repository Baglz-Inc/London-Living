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
          height: scoreHeight(score, excluded, range),
          active: id === selectedId || id === hoverId,
          lowConfidence: row?.rentConfidence === "Low",
        },
      };
    }),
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
