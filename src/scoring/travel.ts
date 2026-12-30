import type { BusGraph } from "../city/routeSchema";
import type { StationRecord, TransitGraph } from "../city/schema";
import type { Poi, TravelMode } from "../state/types";
import { haversineKm } from "./geo";

export interface ModeTime {
  mode: TravelMode;
  minutes: number;
  label: string;
  summary: string;
}

export interface Journey {
  best: ModeTime | null;
  modes: ModeTime[];
  straightKm: number;
}

export interface GraphNode {
  id: string;
  name: string;
  lat: number;
  lon: number;
  kind: "rail" | "bus";
}

export interface GraphIndex {
  stations: Map<string, StationRecord>;
  stationList: StationRecord[];
  nodes: Map<string, GraphNode>;
  busStops: GraphNode[];
  lineName: Map<string, string>;
  patternLine: Map<string, string>;
  ride: Map<
    string,
    Array<{
      to: string;
      line: string;
      pattern: string;
      minutes: number;
      wait: number;
      via: string[];
    }>
  >;
  edgeVia: Map<string, string[]>;
  walk: Map<string, Array<{ to: string; minutes: number }>>;
  assumptions: TransitGraph["assumptions"];
}

export interface SearchResult {
  stationMinutes: Map<string, number>;
  stationState: Map<string, string>;
  stateCost: Map<string, number>;
  prev: Map<string, { station: string; line: string; via: string }>;
}

export interface PathLeg {
  fromId: string;
  toId: string;
  kind: "ride" | "walk";
  line: string | null;
  pattern: string | null;
  via: string[];
}

export function buildGraphIndex(
  stations: StationRecord[],
  graph: TransitGraph,
  buses?: BusGraph | null,
): GraphIndex {
  const ride = new Map<
    string,
    Array<{
      to: string;
      line: string;
      pattern: string;
      minutes: number;
      wait: number;
      via: string[];
    }>
  >();
  const walk = new Map<string, Array<{ to: string; minutes: number }>>();
  const nodes = new Map<string, GraphNode>();
  const edgeVia = new Map<string, string[]>();
  const patternLine = new Map<string, string>();
  const addRide = (
    from: string,
    to: string,
    line: string,
    minutes: number,
    pattern = line,
    wait = graph.assumptions.boardingMinutes,
    via: string[] = [],
  ) => {
    const list = ride.get(from) ?? [];
    list.push({ to, line, pattern, minutes, wait, via });
    ride.set(from, list);
    if (!patternLine.has(pattern)) patternLine.set(pattern, line);
    if (via.length) {
      const key = `${from}|${to}|${line}`;
      const reverse = `${to}|${from}|${line}`;
      if (!edgeVia.has(key)) edgeVia.set(key, via);
      if (!edgeVia.has(reverse)) edgeVia.set(reverse, [...via].reverse());
    }
  };
  const addWalk = (from: string, to: string, minutes: number) => {
    const list = walk.get(from) ?? [];
    list.push({ to, minutes });
    walk.set(from, list);
  };
  for (const station of stations) {
    nodes.set(station.id, {
      id: station.id,
      name: station.name,
      lat: station.lat,
      lon: station.lon,
      kind: "rail",
    });
  }
  for (const edge of graph.edges) {
    const pattern = edge.pattern ?? edge.line;
    const wait = edge.waitMinutes ?? graph.assumptions.boardingMinutes;
    const via = edge.via ?? [];
    addRide(edge.from, edge.to, edge.line, edge.minutes, pattern, wait, via);
    if (!edge.directed) {
      addRide(edge.to, edge.from, edge.line, edge.minutes, pattern, wait, [...via].reverse());
    }
  }
  for (const edge of graph.walks) {
    addWalk(edge.from, edge.to, edge.minutes);
    addWalk(edge.to, edge.from, edge.minutes);
  }
  const busStops: GraphNode[] = [];
  if (buses) {
    for (const stop of buses.stops) {
      const node = {
        id: stop.id,
        name: stop.name,
        lat: stop.lat,
        lon: stop.lon,
        kind: "bus" as const,
      };
      nodes.set(stop.id, node);
      busStops.push(node);
    }
    for (const edge of buses.edges) {
      addRide(edge.from, edge.to, edge.line, edge.minutes, edge.line, graph.assumptions.boardingMinutes);
    }
    for (const link of buses.links) {
      addWalk(link.from, link.to, link.minutes);
      addWalk(link.to, link.from, link.minutes);
    }
  }
  const lineName = new Map(graph.lines.map((line) => [line.id, line.name]));
  for (const line of buses?.lines ?? []) lineName.set(line.id, line.name);
  return {
    stations: new Map(stations.map((station) => [station.id, station])),
    stationList: stations,
    nodes,
    busStops,
    lineName,
    patternLine,
    ride,
    walk,
    edgeVia,
    assumptions: graph.assumptions,
  };
}

function routeMinutes(km: number, speed: number, factor: number): number {
  return ((km * factor) / speed) * 60;
}

function nearestStations(
  lon: number,
  lat: number,
  stations: StationRecord[],
  limit: number,
  maxKm: number,
  blockedStation?: string | null,
): Array<{ station: StationRecord; km: number }> {
  const ranked = stations
    .filter((station) => station.id !== blockedStation)
    .map((station) => ({
      station,
      km: haversineKm(lon, lat, station.lon, station.lat),
    }))
    .sort((a, b) => a.km - b.km);
  const close = ranked.filter((item) => item.km <= maxKm).slice(0, limit);
  return close.length ? close : ranked.slice(0, 1);
}

function nearestBusStops(
  lon: number,
  lat: number,
  stops: GraphNode[],
  limit: number,
  maxKm: number,
): Array<{ node: GraphNode; km: number }> {
  if (!stops.length) return [];
  return stops
    .map((node) => ({ node, km: haversineKm(lon, lat, node.lon, node.lat) }))
    .filter((item) => item.km <= maxKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, limit);
}

function dijkstraFromPoint(
  lon: number,
  lat: number,
  index: GraphIndex,
  blockedStation?: string | null,
  blockedTransfer?: string | null,
): SearchResult {
  const startWalks = nearestStations(lon, lat, index.stationList, 4, 1.4, blockedStation);
  const startBuses = nearestBusStops(lon, lat, index.busStops, 6, 0.7);
  const stateCost = new Map<string, number>();
  const prev = new Map<string, { station: string; line: string; via: string }>();
  const heap: Array<{ key: string; cost: number }> = [];

  const push = (key: string, cost: number) => {
    heap.push({ key, cost });
    let i = heap.length - 1;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (heap[parent].cost <= heap[i].cost) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (!last || heap.length === 0) return top;
    heap[0] = last;
    let i = 0;
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let smallest = i;
      if (left < heap.length && heap[left].cost < heap[smallest].cost) smallest = left;
      if (right < heap.length && heap[right].cost < heap[smallest].cost) smallest = right;
      if (smallest === i) break;
      [heap[i], heap[smallest]] = [heap[smallest], heap[i]];
      i = smallest;
    }
    return top;
  };

  for (const item of startWalks) {
    const walkMin = routeMinutes(
      item.km,
      index.assumptions.walkKmh,
      index.assumptions.routeFactor,
    );
    const key = `${item.station.id}|`;
    stateCost.set(key, walkMin);
    prev.set(key, { station: "", line: "", via: "walk-in" });
    push(key, walkMin);
  }
  for (const item of startBuses) {
    const walkMin = routeMinutes(
      item.km,
      index.assumptions.walkKmh,
      index.assumptions.routeFactor,
    );
    const key = `${item.node.id}|`;
    const existing = stateCost.get(key);
    if (existing != null && existing <= walkMin) continue;
    stateCost.set(key, walkMin);
    prev.set(key, { station: "", line: "", via: "walk-in" });
    push(key, walkMin);
  }

  while (heap.length) {
    const current = pop();
    if (!current) break;
    if ((stateCost.get(current.key) ?? Infinity) < current.cost - 1e-9) continue;
    const split = current.key.indexOf("|");
    const stationId = current.key.slice(0, split);
    const pattern = current.key.slice(split + 1);
    if (blockedStation && stationId === blockedStation) continue;
    const atBlockedTransfer = Boolean(blockedTransfer && stationId === blockedTransfer);
    const arrivedByWalk = prev.get(current.key)?.via === "walk";
    const currentLine = pattern ? (index.patternLine.get(pattern) ?? pattern) : "";
    for (const edge of index.ride.get(stationId) ?? []) {
      if (blockedStation && edge.to === blockedStation) continue;
      if (atBlockedTransfer) {
        if (!pattern && arrivedByWalk) continue;
        if (pattern && edge.line !== currentLine) continue;
      }
      let extra = edge.minutes;
      if (!pattern) extra += edge.wait;
      else if (pattern !== edge.pattern) extra += index.assumptions.interchangeMinutes + edge.wait;
      const nextKey = `${edge.to}|${edge.pattern}`;
      const nextCost = current.cost + extra;
      if (nextCost + 1e-9 < (stateCost.get(nextKey) ?? Infinity)) {
        stateCost.set(nextKey, nextCost);
        prev.set(nextKey, { station: stationId, line: pattern, via: edge.line });
        push(nextKey, nextCost);
      }
    }
    for (const edge of index.walk.get(stationId) ?? []) {
      if (blockedStation && edge.to === blockedStation) continue;
      if (atBlockedTransfer && pattern) continue;
      const nextKey = `${edge.to}|`;
      const nextCost = current.cost + edge.minutes;
      if (nextCost + 1e-9 < (stateCost.get(nextKey) ?? Infinity)) {
        stateCost.set(nextKey, nextCost);
        prev.set(nextKey, { station: stationId, line: pattern, via: "walk" });
        push(nextKey, nextCost);
      }
    }
  }

  const stationMinutes = new Map<string, number>();
  const stationState = new Map<string, string>();
  for (const [key, cost] of stateCost) {
    const stationId = key.slice(0, key.indexOf("|"));
    if (cost < (stationMinutes.get(stationId) ?? Infinity)) {
      stationMinutes.set(stationId, cost);
      stationState.set(stationId, key);
    }
  }
  return { stationMinutes, stationState, stateCost, prev };
}

function walkBack(stationId: string, result: SearchResult): string[] {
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
  return keys;
}

function summarise(stationId: string, result: SearchResult, index: GraphIndex): string {
  const keys = walkBack(stationId, result);
  if (!keys.length) return "No transit path";
  const lines: string[] = [];
  let changes = 0;
  for (const key of keys) {
    const step = result.prev.get(key);
    if (!step) continue;
    if (step.via && step.via !== "walk" && step.via !== "walk-in") {
      const name = index.lineName.get(step.via) ?? step.via;
      if (!lines.length || lines[lines.length - 1] !== name) {
        if (lines.length) changes += 1;
        lines.push(name);
      }
    }
  }
  if (!lines.length) return "Walk between nearby stops";
  const changeText =
    changes === 0 ? "no change" : `${changes} change${changes === 1 ? "" : "s"}`;
  return `${lines.join(" → ")} · ${changeText}`;
}

export function transitLegs(
  originId: string,
  result: SearchResult,
  index?: GraphIndex,
): { legs: PathLeg[]; boardId: string; alightId: string } | null {
  const keys = walkBack(originId, result);
  if (!keys.length) return null;
  const legs: PathLeg[] = [];
  for (let i = 0; i < keys.length - 1; i += 1) {
    const fromId = keys[i].slice(0, keys[i].indexOf("|"));
    const toKey = keys[i + 1];
    const toId = toKey.slice(0, toKey.indexOf("|"));
    const step = result.prev.get(keys[i]);
    if (!step) continue;
    if (step.via === "walk" || step.via === "walk-in") {
      legs.push({ fromId, toId, kind: "walk", line: null, pattern: null, via: [] });
    } else {
      const via = index?.edgeVia.get(`${fromId}|${toId}|${step.via}`) ?? [];
      legs.push({
        fromId,
        toId,
        kind: "ride",
        line: step.via,
        pattern: keys[i + 1].slice(keys[i + 1].indexOf("|") + 1),
        via,
      });
    }
  }
  const boardId = keys[0].slice(0, keys[0].indexOf("|"));
  const alightId = keys[keys.length - 1].slice(0, keys[keys.length - 1].indexOf("|"));
  return { legs, boardId, alightId };
}

export function searchFromPoi(
  poi: Poi,
  index: GraphIndex,
  blockedStation?: string | null,
  blockedTransfer?: string | null,
): SearchResult {
  return dijkstraFromPoint(poi.lon, poi.lat, index, blockedStation, blockedTransfer);
}

export function journeyFromPoint(
  origin: { lon: number; lat: number; accessMinutes: number; nodeId?: string },
  poi: Poi,
  index: GraphIndex,
  poiSearch: SearchResult,
): Journey {
  const straightKm = haversineKm(origin.lon, origin.lat, poi.lon, poi.lat);
  const modes: ModeTime[] = [];
  if (poi.modes.walk) {
    const minutes = routeMinutes(
      straightKm,
      index.assumptions.walkKmh,
      index.assumptions.routeFactor,
    );
    modes.push({
      mode: "walk",
      minutes,
      label: `${Math.round(minutes)} min walk`,
      summary: "Straight-line walk estimate. The Routes tab draws the street path when it loads.",
    });
  }
  if (poi.modes.cycle) {
    const minutes = routeMinutes(
      straightKm,
      index.assumptions.cycleKmh,
      index.assumptions.routeFactor,
    );
    modes.push({
      mode: "cycle",
      minutes,
      label: `${Math.round(minutes)} min cycle`,
      summary: "Straight-line cycle estimate. The Routes tab draws the street path when it loads.",
    });
  }
  if (poi.modes.transit) {
    const nearest = nearestStations(origin.lon, origin.lat, index.stationList, 1, 99)[0];
    const nodeId =
      origin.nodeId && poiSearch.stationMinutes.has(origin.nodeId)
        ? origin.nodeId
        : nearest?.station.id;
    const rail = nodeId ? poiSearch.stationMinutes.get(nodeId) : undefined;
    const node = nodeId ? index.nodes.get(nodeId) : undefined;
    if (nodeId && rail != null) {
      const minutes = origin.accessMinutes + rail;
      const place = node?.name ?? nearest?.station.name ?? "the station";
      modes.push({
        mode: "transit",
        minutes,
        label: `${Math.round(minutes)} min transit`,
        summary: `${Math.round(origin.accessMinutes)} min to ${place}. ${summarise(nodeId, poiSearch, index)}.`,
      });
    }
  }
  const best = modes.slice().sort((a, b) => a.minutes - b.minutes)[0] ?? null;
  return { best, modes, straightKm };
}

export function formatMinutes(minutes: number): string {
  return `${Math.round(minutes)} min`;
}
