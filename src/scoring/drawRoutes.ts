import type { LineShapes } from "../city/routeSchema";
import type { Poi } from "../state/types";
import { lineColour } from "./lineColours";
import { sliceLine, straight, type Coord } from "./shapes";
import type { StreetRoute } from "./streetRoute";
import { transitLegs, type GraphIndex, type SearchResult } from "./travel";

export interface RouteFeatureProps {
  poiId: string;
  kind: "ride" | "bus" | "walk" | "cycle" | "approx";
  color: string;
  dashed: boolean;
  label: string;
}

export interface ChangePoint {
  poiId: string;
  lon: number;
  lat: number;
  label: string;
}

export interface DrawnRoutes {
  lines: GeoJSON.FeatureCollection;
  changes: GeoJSON.FeatureCollection;
  bounds: [number, number, number, number] | null;
}

function lineFeature(
  coordinates: Coord[],
  props: RouteFeatureProps,
): GeoJSON.Feature {
  return {
    type: "Feature",
    properties: props,
    geometry: { type: "LineString", coordinates },
  };
}

function extendBounds(
  bounds: [number, number, number, number] | null,
  coordinates: Coord[],
): [number, number, number, number] {
  let next = bounds ?? [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of coordinates) {
    next = [
      Math.min(next[0], lon),
      Math.min(next[1], lat),
      Math.max(next[2], lon),
      Math.max(next[3], lat),
    ];
  }
  return next;
}

export function buildDrawnRoutes(args: {
  origin: { id: string; lon: number; lat: number; nodeId?: string };
  pois: Poi[];
  graph: GraphIndex;
  searches: SearchResult[];
  shapes: LineShapes | null;
  street: Map<string, StreetRoute>;
  focusPoiId: string | null;
}): DrawnRoutes {
  const features: GeoJSON.Feature[] = [];
  const changes: GeoJSON.Feature[] = [];
  let bounds: [number, number, number, number] | null = null;
  const originNode = args.origin.nodeId ?? args.origin.id;

  args.pois.forEach((poi, index) => {
    if (args.focusPoiId && args.focusPoiId !== poi.id) return;
    const search = args.searches[index];

    if (poi.modes.transit && search) {
      const path = transitLegs(originNode, search);
      if (path) {
        const board = args.graph.nodes.get(path.boardId);
        if (
          board &&
          (Math.abs(board.lon - args.origin.lon) > 0.0002 ||
            Math.abs(board.lat - args.origin.lat) > 0.0002)
        ) {
          const coords = straight(args.origin, board);
          features.push(
            lineFeature(coords, {
              poiId: poi.id,
              kind: "walk",
              color: lineColour("walk"),
              dashed: true,
              label: "Walk",
            }),
          );
          bounds = extendBounds(bounds, coords);
        }
        let previousLine: string | null = null;
        for (const leg of path.legs) {
          const from = args.graph.nodes.get(leg.fromId);
          const to = args.graph.nodes.get(leg.toId);
          if (!from || !to) continue;
          if (leg.kind === "walk") {
            const coords = straight(from, to);
            features.push(
              lineFeature(coords, {
                poiId: poi.id,
                kind: "walk",
                color: lineColour("walk"),
                dashed: true,
                label: "Walk",
              }),
            );
            bounds = extendBounds(bounds, coords);
            previousLine = null;
            changes.push({
              type: "Feature",
              properties: { poiId: poi.id, label: from.name },
              geometry: { type: "Point", coordinates: [from.lon, from.lat] },
            });
            continue;
          }
          const sliced = sliceLine(
            args.shapes?.lines[leg.line ?? ""] as Coord[][] | undefined,
            from,
            to,
          );
          const coords = sliced ?? straight(from, to);
          const bus = Boolean(leg.line?.startsWith("bus-"));
          features.push(
            lineFeature(coords, {
              poiId: poi.id,
              kind: bus ? "bus" : sliced ? "ride" : "approx",
              color: sliced ? lineColour(leg.line) : lineColour("approx"),
              dashed: !sliced,
              label: args.graph.lineName.get(leg.line ?? "") ?? leg.line ?? "Ride",
            }),
          );
          bounds = extendBounds(bounds, coords);
          if (previousLine && leg.line && previousLine !== leg.line) {
            changes.push({
              type: "Feature",
              properties: { poiId: poi.id, label: `Change at ${from.name}` },
              geometry: { type: "Point", coordinates: [from.lon, from.lat] },
            });
          }
          previousLine = leg.line;
        }
        const alight = args.graph.nodes.get(path.alightId);
        if (alight) {
          const street = args.street.get(`${poi.id}:transit-walk`);
          const coords = street?.coordinates ?? straight(alight, poi);
          features.push(
            lineFeature(coords, {
              poiId: poi.id,
              kind: street && !street.approximate ? "walk" : "approx",
              color: street && !street.approximate ? lineColour("walk") : lineColour("approx"),
              dashed: true,
              label: street && !street.approximate ? "Walk" : "Approximate walk",
            }),
          );
          bounds = extendBounds(bounds, coords);
        }
      }
    }

    if (poi.modes.walk) {
      const street = args.street.get(`${poi.id}:walk`);
      const coords = street?.coordinates ?? straight(args.origin, poi);
      features.push(
        lineFeature(coords, {
          poiId: poi.id,
          kind: street && !street.approximate ? "walk" : "approx",
          color: street && !street.approximate ? lineColour("walk") : lineColour("approx"),
          dashed: true,
          label: "Walk",
        }),
      );
      bounds = extendBounds(bounds, coords);
    }
    if (poi.modes.cycle) {
      const street = args.street.get(`${poi.id}:cycle`);
      const coords = street?.coordinates ?? straight(args.origin, poi);
      features.push(
        lineFeature(coords, {
          poiId: poi.id,
          kind: street && !street.approximate ? "cycle" : "approx",
          color: street && !street.approximate ? lineColour("cycle") : lineColour("approx"),
          dashed: !(street && !street.approximate),
          label: "Cycle",
        }),
      );
      bounds = extendBounds(bounds, coords);
    }
  });

  return {
    lines: { type: "FeatureCollection", features },
    changes: { type: "FeatureCollection", features: changes },
    bounds: bounds && Number.isFinite(bounds[0]) ? bounds : null,
  };
}
