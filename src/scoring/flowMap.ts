import type { EdgeShapes, LineShapes } from "../city/routeSchema";
import type { Poi } from "../state/types";
import type { AreaScore } from "./score";
import { lineColour } from "./lineColours";
import { edgeGeometry, sliceAlongStations, sliceLine, straight, type Coord } from "./shapes";
import type { GraphIndex, SearchResult } from "./travel";

export interface FlowEdge {
  fromId: string;
  toId: string;
  line: string;
  usage: number;
  share: number;
}

export interface FlowLine {
  id: string;
  name: string;
  colour: string;
  usage: number;
  share: number;
  bus: boolean;
}

export interface FlowCorridor {
  line: string;
  name: string;
  fromName: string;
  toName: string;
  usage: number;
  share: number;
}

export interface FlowInterchange {
  id: string;
  name: string;
  usage: number;
  share: number;
}

export interface FlowStation {
  id: string;
  name: string;
  rank: number;
  score: number;
  weight: number;
  lon: number;
  lat: number;
}

export interface FlowMapResult {
  edges: FlowEdge[];
  lines: FlowLine[];
  busRoutes: FlowLine[];
  corridors: FlowCorridor[];
  interchanges: FlowInterchange[];
  totalWeight: number;
  tripCount: number;
  lineStations: Record<string, FlowStation[]>;
  geojson: GeoJSON.FeatureCollection;
  baseGeojson: GeoJSON.FeatureCollection;
}

interface PathStep {
  fromId: string;
  toId: string;
  line: string | null;
  pattern: string | null;
  kind: "ride" | "walk";
}

function edgeKey(fromId: string, toId: string, line: string): string {
  return `${fromId}|${toId}|${line}`;
}

function pathFromStation(stationId: string, result: SearchResult): PathStep[] {
  let cursor = result.stationState.get(stationId) ?? null;
  if (!cursor) return [];
  const keys: string[] = [];
  const guard = new Set<string>();
  while (cursor && result.prev.has(cursor) && !guard.has(cursor)) {
    guard.add(cursor);
    keys.push(cursor);
    const step = result.prev.get(cursor);
    if (!step) break;
    cursor = step.station ? `${step.station}|${step.line}` : null;
  }
  const steps: PathStep[] = [];
  for (let i = 0; i < keys.length - 1; i += 1) {
    const fromId = keys[i].slice(0, keys[i].indexOf("|"));
    const toId = keys[i + 1].slice(0, keys[i + 1].indexOf("|"));
    const step = result.prev.get(keys[i]);
    if (!step) continue;
    if (step.via === "walk" || step.via === "walk-in") {
      steps.push({ fromId, toId, line: null, pattern: null, kind: "walk" });
    } else {
      steps.push({
        fromId,
        toId,
        line: step.via,
        pattern: keys[i + 1].slice(keys[i + 1].indexOf("|") + 1),
        kind: "ride",
      });
    }
  }
  return steps;
}

function parentKey(key: string, result: SearchResult): string | null {
  const step = result.prev.get(key);
  if (!step?.station) return null;
  return `${step.station}|${step.line}`;
}

function accumulateSubtree(
  result: SearchResult,
  startWeight: Map<string, number>,
  edgeUsage: Map<string, FlowEdge>,
): void {
  const children = new Map<string, string[]>();
  const keys = new Set<string>([...result.prev.keys(), ...startWeight.keys()]);
  for (const key of keys) {
    const parent = parentKey(key, result);
    if (!parent) continue;
    const list = children.get(parent) ?? [];
    list.push(key);
    children.set(parent, list);
  }

  const depth = new Map<string, number>();
  const roots = [...keys].filter((key) => !parentKey(key, result));
  const queue = [...roots];
  for (const root of roots) depth.set(root, 0);
  while (queue.length) {
    const key = queue.shift()!;
    const nextDepth = (depth.get(key) ?? 0) + 1;
    for (const child of children.get(key) ?? []) {
      if (depth.has(child)) continue;
      depth.set(child, nextDepth);
      queue.push(child);
    }
  }

  const ordered = [...keys].sort((a, b) => (depth.get(b) ?? 0) - (depth.get(a) ?? 0));
  const flow = new Map<string, number>();
  for (const key of ordered) {
    const total = (flow.get(key) ?? 0) + (startWeight.get(key) ?? 0);
    flow.set(key, total);
    if (total <= 0) continue;
    const parent = parentKey(key, result);
    const step = result.prev.get(key);
    if (!parent || !step) continue;
    flow.set(parent, (flow.get(parent) ?? 0) + total);
    if (step.via === "walk" || step.via === "walk-in") continue;
    const fromId = key.slice(0, key.indexOf("|"));
    const toId = parent.slice(0, parent.indexOf("|"));
    const id = edgeKey(fromId, toId, step.via);
    const current = edgeUsage.get(id);
    if (current) current.usage += total;
    else edgeUsage.set(id, { fromId, toId, line: step.via, usage: total, share: 0 });
  }
}

function lineGroup(line: string): string {
  return line.startsWith("bus-") ? "bus" : line;
}

const NAMED_LINES = new Set([
  "bakerloo",
  "central",
  "circle",
  "district",
  "hammersmith-city",
  "jubilee",
  "metropolitan",
  "northern",
  "piccadilly",
  "victoria",
  "waterloo-city",
  "liberty",
  "lioness",
  "mildmay",
  "suffragette",
  "weaver",
  "windrush",
]);

function mergeFlowStrokes(features: GeoJSON.Feature[], maxUsage: number): GeoJSON.Feature[] {
  const unused = new Set(features.map((_, index) => index));
  const byStation = new Map<string, number[]>();
  const add = (station: string, index: number) => {
    const list = byStation.get(station) ?? [];
    list.push(index);
    byStation.set(station, list);
  };
  features.forEach((feature, index) => {
    const props = feature.properties ?? {};
    add(String(props.fromId), index);
    add(String(props.toId), index);
  });

  const merged: GeoJSON.Feature[] = [];
  while (unused.size) {
    const start = unused.values().next().value as number;
    unused.delete(start);
    const seed = features[start];
    const props = seed.properties ?? {};
    const line = String(props.line);
    let coords = [...((seed.geometry as GeoJSON.LineString).coordinates as Coord[])];
    let usage = Number(props.usage ?? 0);
    let share = Number(props.share ?? 0);
    let left = String(props.fromId);
    let right = String(props.toId);

    const extend = (atStart: boolean) => {
      while (true) {
        const station = atStart ? left : right;
        const nextIndex = (byStation.get(station) ?? []).find((index) => {
          if (!unused.has(index)) return false;
          const next = features[index].properties ?? {};
          if (String(next.line) !== line) return false;
          const nextUsage = Number(next.usage ?? 0);
          const ratio = Math.max(usage, nextUsage) / Math.max(Math.min(usage, nextUsage), 1e-6);
          return ratio <= 1.45;
        });
        if (nextIndex == null) break;
        unused.delete(nextIndex);
        const next = features[nextIndex];
        const nextProps = next.properties ?? {};
        let nextCoords = [...((next.geometry as GeoJSON.LineString).coordinates as Coord[])];
        const nextFrom = String(nextProps.fromId);
        const nextTo = String(nextProps.toId);
        const join = atStart ? left : right;
        const other = nextFrom === join ? nextTo : nextFrom;
        const joinPoint = atStart ? coords[0] : coords[coords.length - 1];
        const startDist =
          (nextCoords[0][0] - joinPoint[0]) ** 2 + (nextCoords[0][1] - joinPoint[1]) ** 2;
        const endDist =
          (nextCoords[nextCoords.length - 1][0] - joinPoint[0]) ** 2 +
          (nextCoords[nextCoords.length - 1][1] - joinPoint[1]) ** 2;
        if (endDist < startDist) nextCoords = nextCoords.reverse();
        if (atStart) {
          coords = [...nextCoords.slice(0, -1), ...coords];
          left = other;
        } else {
          coords = [...coords, ...nextCoords.slice(1)];
          right = other;
        }
        usage = Math.max(usage, Number(nextProps.usage ?? 0));
        share = Math.max(share, Number(nextProps.share ?? 0));
      }
    };
    extend(false);
    extend(true);
    const strength = Math.sqrt(usage / Math.max(maxUsage, 1e-6));
    merged.push({
      type: "Feature",
      properties: {
        line,
        group: String(props.group),
        name: String(props.name),
        colour: heatColour(usage / Math.max(maxUsage, 1e-6)),
        usage,
        share,
        heat: usage / Math.max(maxUsage, 1e-6),
        width: 1.4 + strength * 8,
        opacity: 0.35 + strength * 0.6,
      },
      geometry: { type: "LineString", coordinates: coords },
    });
  }
  return merged;
}

function displayLineName(id: string, graph: GraphIndex): string {
  if (id === "bus") return "Bus";
  const name = graph.lineName.get(id) ?? id;
  if (NAMED_LINES.has(id) && !/line$/i.test(name)) return `${name} line`;
  return name;
}

function mergeEdges(edges: FlowEdge[], totalWeight: number): FlowEdge[] {
  const merged = new Map<string, FlowEdge>();
  for (const edge of edges) {
    const fromId = edge.fromId < edge.toId ? edge.fromId : edge.toId;
    const toId = edge.fromId < edge.toId ? edge.toId : edge.fromId;
    const key = `${fromId}|${toId}|${edge.line}`;
    const current = merged.get(key);
    if (!current) {
      merged.set(key, { fromId, toId, line: edge.line, usage: edge.usage, share: 0 });
    } else {
      current.usage += edge.usage;
    }
  }
  return [...merged.values()]
    .map((edge) => ({
      ...edge,
      share: totalWeight > 0 ? edge.usage / totalWeight : 0,
    }))
    .sort((a, b) => b.usage - a.usage);
}

function corridorsForLine(
  line: string,
  edges: FlowEdge[],
  graph: GraphIndex,
  totalWeight: number,
): FlowCorridor[] {
  const relevant = edges.filter((edge) => edge.line === line && edge.usage > 0);
  if (!relevant.length) return [];
  const adj = new Map<string, Array<{ to: string; usage: number }>>();
  const add = (from: string, to: string, usage: number) => {
    const list = adj.get(from) ?? [];
    list.push({ to, usage });
    adj.set(from, list);
  };
  for (const edge of relevant) {
    add(edge.fromId, edge.toId, edge.usage);
    add(edge.toId, edge.fromId, edge.usage);
  }
  const seed = relevant.slice().sort((a, b) => b.usage - a.usage)[0];
  const threshold = seed.usage * 0.55;
  const extend = (start: string, blocked: string) => {
    let cursor = start;
    let prev = blocked;
    const guard = new Set<string>([blocked, start]);
    while (true) {
      const next = (adj.get(cursor) ?? [])
        .filter((item) => item.to !== prev && item.usage >= threshold && !guard.has(item.to))
        .sort((a, b) => b.usage - a.usage)[0];
      if (!next) break;
      prev = cursor;
      cursor = next.to;
      guard.add(cursor);
    }
    return cursor;
  };
  const fromId = extend(seed.fromId, seed.toId);
  const toId = extend(seed.toId, seed.fromId);
  const fromName = graph.nodes.get(fromId)?.name ?? fromId;
  const toName = graph.nodes.get(toId)?.name ?? toId;
  const name = displayLineName(line, graph);
  return [
    {
      line,
      name,
      fromName,
      toName,
      usage: seed.usage,
      share: totalWeight > 0 ? seed.usage / totalWeight : 0,
    },
  ];
}

const sliceCache = new Map<string, Coord[]>();

function sliceEdge(
  shapes: LineShapes | null,
  edgeShapes: EdgeShapes | null,
  graph: GraphIndex,
  edge: FlowEdge,
): Coord[] {
  const cacheKey = `${edgeShapes ? "e" : "f"}|${edge.line}|${edge.fromId}|${edge.toId}`;
  const cached = sliceCache.get(cacheKey);
  if (cached) return cached;
  const from = graph.nodes.get(edge.fromId);
  const to = graph.nodes.get(edge.toId);
  if (!from || !to) return [];
  const stored = edgeGeometry(edgeShapes?.edges, edge.line, edge.fromId, edge.toId);
  if (stored) {
    sliceCache.set(cacheKey, stored);
    return stored;
  }
  const via = (graph.edgeVia.get(`${edge.fromId}|${edge.toId}|${edge.line}`) ?? [])
    .map((id) => graph.nodes.get(id))
    .filter((node): node is NonNullable<typeof node> => Boolean(node));
  const shapesForLine = shapes?.lines[edge.line] as Coord[][] | undefined;
  const sliced =
    sliceAlongStations(shapesForLine, [from, ...via, to]) ?? sliceLine(shapesForLine, from, to);
  const coordinates = sliced ?? straight(from, to);
  sliceCache.set(cacheKey, coordinates);
  return coordinates;
}

function heatColour(t: number): string {
  const stops: Array<[number, [number, number, number]]> = [
    [0, [59, 130, 246]],
    [0.35, [124, 58, 237]],
    [0.68, [249, 115, 22]],
    [1, [239, 68, 68]],
  ];
  const clamped = Math.max(0, Math.min(1, t));
  let left = stops[0];
  let right = stops[stops.length - 1];
  for (let i = 1; i < stops.length; i += 1) {
    if (clamped <= stops[i][0]) {
      left = stops[i - 1];
      right = stops[i];
      break;
    }
  }
  const span = right[0] - left[0] || 1;
  const mix = (clamped - left[0]) / span;
  const channel = (index: number) =>
    Math.round(left[1][index] + (right[1][index] - left[1][index]) * mix);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

export function buildFlowMap(args: {
  pois: Poi[];
  searches: SearchResult[];
  stations: AreaScore[];
  graph: GraphIndex;
  shapes: LineShapes | null;
  edgeShapes: EdgeShapes | null;
  scope: "candidates" | "all";
  weightByScore: boolean;
  poiId: string | null;
}): FlowMapResult {
  const pois = args.pois
    .map((poi, index) => ({ poi, search: args.searches[index] }))
    .filter((item) => item.poi.modes.transit && item.search && (!args.poiId || item.poi.id === args.poiId));
  const stations = args.stations.filter((row) =>
    args.scope === "all" ? row.kind === "station" : row.kind === "station" && !row.excluded,
  );

  const edgeUsage = new Map<string, FlowEdge>();
  const lineTrips = new Map<string, number>();
  const busRouteTrips = new Map<string, number>();
  const interchangeUsage = new Map<string, number>();
  const lineStations = new Map<string, Map<string, number>>();
  let totalWeight = 0;
  let tripCount = 0;

  for (const item of pois) {
    const startWeight = new Map<string, number>();
    for (const station of stations) {
      const start = item.search.stationState.get(station.id);
      if (!start) continue;
      const scoreWeight = args.weightByScore ? Math.max(station.score, 0) / 100 : 1;
      if (scoreWeight <= 0) continue;
      const weight = stationWeight(item.poi) * scoreWeight;
      if (weight <= 0) continue;
      startWeight.set(start, (startWeight.get(start) ?? 0) + weight);
      totalWeight += weight;
      tripCount += 1;

      const steps = pathFromStation(station.id, item.search);
      const usedLines = new Set<string>();
      const usedBus = new Set<string>();
      let previousRide: string | null = null;
      for (const step of steps) {
        if (step.kind !== "ride" || !step.line) continue;
        usedLines.add(lineGroup(step.line));
        if (step.line.startsWith("bus-")) usedBus.add(step.line);
        if (previousRide && previousRide !== step.pattern) {
          interchangeUsage.set(step.fromId, (interchangeUsage.get(step.fromId) ?? 0) + weight);
        }
        previousRide = step.pattern;
      }
      for (const line of usedLines) {
        lineTrips.set(line, (lineTrips.get(line) ?? 0) + weight);
        const bucket = lineStations.get(line) ?? new Map<string, number>();
        bucket.set(station.id, (bucket.get(station.id) ?? 0) + weight);
        lineStations.set(line, bucket);
      }
      for (const line of usedBus) {
        busRouteTrips.set(line, (busRouteTrips.get(line) ?? 0) + weight);
      }
    }
    accumulateSubtree(item.search, startWeight, edgeUsage);
  }

  const edges = mergeEdges([...edgeUsage.values()], totalWeight);

  const lines: FlowLine[] = [...lineTrips.entries()]
    .map(([id, usage]) => ({
      id,
      name: displayLineName(id, args.graph),
      colour: id === "bus" ? lineColour("bus") : lineColour(id),
      usage,
      share: totalWeight > 0 ? usage / totalWeight : 0,
      bus: id === "bus",
    }))
    .sort((a, b) => b.usage - a.usage);

  const busRoutes: FlowLine[] = [...busRouteTrips.entries()]
    .map(([id, usage]) => ({
      id,
      name: args.graph.lineName.get(id) ?? id.replace(/^bus-/, "Bus "),
      colour: lineColour("bus"),
      usage,
      share: totalWeight > 0 ? usage / totalWeight : 0,
      bus: true,
    }))
    .sort((a, b) => b.usage - a.usage)
    .slice(0, 8);

  const corridors = [
    ...lines
      .filter((line) => !line.bus)
      .flatMap((line) => corridorsForLine(line.id, edges, args.graph, totalWeight)),
    ...busRoutes
      .slice(0, 3)
      .flatMap((line) => corridorsForLine(line.id, edges, args.graph, totalWeight)),
  ]
    .sort((a, b) => b.usage - a.usage)
    .slice(0, 8);

  const interchanges: FlowInterchange[] = [...interchangeUsage.entries()]
    .map(([id, usage]) => ({
      id,
      name: args.graph.nodes.get(id)?.name ?? id,
      usage,
      share: totalWeight > 0 ? usage / totalWeight : 0,
    }))
    .sort((a, b) => b.usage - a.usage)
    .slice(0, 8);

  const maxUsage = edges[0]?.usage ?? 1;
  const rawFeatures: GeoJSON.Feature[] = [];
  for (const edge of edges) {
    const coordinates = sliceEdge(args.shapes, args.edgeShapes, args.graph, edge);
    if (coordinates.length < 2) continue;
    const strength = Math.sqrt(edge.usage / maxUsage);
    rawFeatures.push({
      type: "Feature",
      properties: {
        fromId: edge.fromId,
        toId: edge.toId,
        line: edge.line,
        group: lineGroup(edge.line),
        name: displayLineName(edge.line, args.graph),
        colour: heatColour(edge.usage / maxUsage),
        usage: edge.usage,
        share: edge.share,
        heat: edge.usage / maxUsage,
        width: 1.4 + strength * 8,
        opacity: 0.35 + strength * 0.6,
      },
      geometry: { type: "LineString", coordinates },
    });
  }
  const features = mergeFlowStrokes(rawFeatures, maxUsage).sort(
    (left, right) => Number(left.properties?.usage ?? 0) - Number(right.properties?.usage ?? 0),
  );

  const ranked = [...stations].sort((a, b) => b.score - a.score);
  const rankById = new Map(ranked.map((row, index) => [row.id, index + 1]));
  const stationById = new Map(stations.map((row) => [row.id, row]));
  const lineStationLists: Record<string, FlowStation[]> = {};
  for (const [line, bucket] of lineStations) {
    lineStationLists[line] = [...bucket.entries()]
      .map(([id, weight]) => {
        const row = stationById.get(id);
        const node = args.graph.nodes.get(id);
        return {
          id,
          name: row?.name ?? node?.name ?? id,
          rank: rankById.get(id) ?? 0,
          score: row?.score ?? 0,
          weight,
          lon: node?.lon ?? row?.station?.lon ?? 0,
          lat: node?.lat ?? row?.station?.lat ?? 0,
        };
      })
      .sort((a, b) => a.rank - b.rank || b.score - a.score);
  }

  const baseFeatures: GeoJSON.Feature[] = [];
  for (const [line, shapes] of Object.entries(args.shapes?.lines ?? {})) {
    if (line.startsWith("bus-")) continue;
    for (const coordinates of shapes) {
      if (coordinates.length < 2) continue;
      baseFeatures.push({
        type: "Feature",
        properties: { line, colour: "#c5ced3" },
        geometry: { type: "LineString", coordinates },
      });
    }
  }

  return {
    edges,
    lines,
    busRoutes,
    corridors,
    interchanges,
    totalWeight,
    tripCount,
    lineStations: lineStationLists,
    geojson: { type: "FeatureCollection", features },
    baseGeojson: { type: "FeatureCollection", features: baseFeatures },
  };
}

function stationWeight(poi: Poi): number {
  return poi.weight > 0 ? poi.weight : 1;
}

export function emptyFlowMap(): FlowMapResult {
  return {
    edges: [],
    lines: [],
    busRoutes: [],
    corridors: [],
    interchanges: [],
    totalWeight: 0,
    tripCount: 0,
    lineStations: {},
    geojson: { type: "FeatureCollection", features: [] },
    baseGeojson: { type: "FeatureCollection", features: [] },
  };
}
