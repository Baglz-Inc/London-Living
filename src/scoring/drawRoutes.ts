import type { LineShapes } from "../city/routeSchema";
import type { Poi, TravelMode } from "../state/types";
import { lineColour } from "./lineColours";
import { sliceAlongStations, straight, type Coord } from "./shapes";
import type { StreetRoute } from "./streetRoute";
import { transitLegs, type GraphIndex, type Journey, type SearchResult } from "./travel";
import { visibleModes } from "./visibleModes";

export interface DrawnRoutes {
  lines: GeoJSON.FeatureCollection;
  changes: GeoJSON.FeatureCollection;
  bounds: [number, number, number, number] | null;
}

function lineFeature(
  coordinates: Coord[],
  props: Record<string, string | number | boolean>,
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
  journeys: Map<string, Journey>;
  graph: GraphIndex;
  searches: SearchResult[];
  shapes: LineShapes | null;
  street: Map<string, StreetRoute>;
  streetRecord: Record<string, StreetRoute>;
  focusPoiId: string | null;
}): DrawnRoutes {
  const features: GeoJSON.Feature[] = [];
  const changes: GeoJSON.Feature[] = [];
  let bounds: [number, number, number, number] | null = null;
  const originNode = args.origin.nodeId ?? args.origin.id;
  const visiblePois = args.pois.filter((poi) => !args.focusPoiId || args.focusPoiId === poi.id);

  visiblePois.forEach((poi) => {
    const index = args.pois.findIndex((item) => item.id === poi.id);
    const search = args.searches[index];
    const journey = args.journeys.get(poi.id);
    if (!journey) return;
    const modes = new Set<TravelMode>(visibleModes(poi, journey, args.streetRecord));
    const offset = args.focusPoiId ? 0 : (index - (args.pois.length - 1) / 2) * 3;

    if (modes.has("transit") && search) {
      const path = transitLegs(originNode, search, args.graph);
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
              offset,
            }),
          );
          bounds = extendBounds(bounds, coords);
        }

        let cursor = 0;
        let previousLine: string | null = null;
        while (cursor < path.legs.length) {
          const leg = path.legs[cursor];
          const from = args.graph.nodes.get(leg.fromId);
          if (!from) {
            cursor += 1;
            continue;
          }
          if (leg.kind === "walk") {
            const to = args.graph.nodes.get(leg.toId);
            if (to) {
              const coords = straight(from, to);
              features.push(
                lineFeature(coords, {
                  poiId: poi.id,
                  kind: "walk",
                  color: lineColour("walk"),
                  dashed: true,
                  label: "Walk",
                  offset: 0,
                }),
              );
              bounds = extendBounds(bounds, coords);
              changes.push({
                type: "Feature",
                properties: { poiId: poi.id, label: from.name },
                geometry: { type: "Point", coordinates: [from.lon, from.lat] },
              });
            }
            previousLine = null;
            cursor += 1;
            continue;
          }

          const stations = [from];
          let end = cursor;
          while (
            end < path.legs.length &&
            path.legs[end].kind === "ride" &&
            path.legs[end].pattern === leg.pattern
          ) {
            const ride = path.legs[end];
            for (const viaId of ride.via) {
              const via = args.graph.nodes.get(viaId);
              if (via) stations.push(via);
            }
            const next = args.graph.nodes.get(ride.toId);
            if (next) stations.push(next);
            end += 1;
          }
          const sliced = sliceAlongStations(
            args.shapes?.lines[leg.line ?? ""] as Coord[][] | undefined,
            stations,
          );
          const coords =
            sliced ??
            stations.map((station) => [station.lon, station.lat] as Coord);
          const bus = Boolean(leg.line?.startsWith("bus-"));
          const label = args.graph.lineName.get(leg.line ?? "") ?? leg.line ?? "Ride";
          features.push(
            lineFeature(coords, {
              poiId: poi.id,
              kind: bus ? "bus" : sliced ? "ride" : "approx",
              color: sliced ? lineColour(leg.line) : lineColour("approx"),
              dashed: !sliced,
              label,
              offset,
            }),
          );
          bounds = extendBounds(bounds, coords);
          if (previousLine && leg.pattern && previousLine !== leg.pattern) {
            changes.push({
              type: "Feature",
              properties: { poiId: poi.id, label: from.name },
              geometry: { type: "Point", coordinates: [from.lon, from.lat] },
            });
          }
          previousLine = leg.pattern;
          cursor = end;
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
              offset: 0,
            }),
          );
          bounds = extendBounds(bounds, coords);
        }
      }
    }

    if (modes.has("walk")) {
      const street = args.street.get(`${poi.id}:walk`);
      const coords = street?.coordinates ?? straight(args.origin, poi);
      features.push(
        lineFeature(coords, {
          poiId: poi.id,
          kind: street && !street.approximate ? "walk" : "approx",
          color: street && !street.approximate ? lineColour("walk") : lineColour("approx"),
          dashed: true,
          label: "Walk",
          offset: 0,
        }),
      );
      bounds = extendBounds(bounds, coords);
    }
    if (modes.has("cycle")) {
      const street = args.street.get(`${poi.id}:cycle`);
      const coords = street?.coordinates ?? straight(args.origin, poi);
      features.push(
        lineFeature(coords, {
          poiId: poi.id,
          kind: street && !street.approximate ? "cycle" : "approx",
          color: street && !street.approximate ? lineColour("cycle") : lineColour("approx"),
          dashed: !(street && !street.approximate),
          label: "Cycle",
          offset: 0,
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
