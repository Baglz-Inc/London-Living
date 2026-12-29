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

export interface GraphIndex {
  stations: Map<string, StationRecord>;
  stationList: StationRecord[];
  lineName: Map<string, string>;
  ride: Map<string, Array<{ to: string; line: string; minutes: number }>>;
  walk: Map<string, Array<{ to: string; minutes: number }>>;
  assumptions: TransitGraph["assumptions"];
}

interface SearchResult {
  stationMinutes: Map<string, number>;
  stationState: Map<string, string>;
  stateCost: Map<string, number>;
  prev: Map<string, { station: string; line: string; via: string }>;
}

export function buildGraphIndex(
  stations: StationRecord[],
  graph: TransitGraph,
): GraphIndex {
  const ride = new Map<string, Array<{ to: string; line: string; minutes: number }>>();
  const walk = new Map<string, Array<{ to: string; minutes: number }>>();
  const addRide = (from: string, to: string, line: string, minutes: number) => {
    const list = ride.get(from) ?? [];
    list.push({ to, line, minutes });
    ride.set(from, list);
  };
  const addWalk = (from: string, to: string, minutes: number) => {
    const list = walk.get(from) ?? [];
    list.push({ to, minutes });
    walk.set(from, list);
  };
  for (const edge of graph.edges) {
    addRide(edge.from, edge.to, edge.line, edge.minutes);
    addRide(edge.to, edge.from, edge.line, edge.minutes);
  }
  for (const edge of graph.walks) {
    addWalk(edge.from, edge.to, edge.minutes);
    addWalk(edge.to, edge.from, edge.minutes);
  }
  return {
    stations: new Map(stations.map((station) => [station.id, station])),
    stationList: stations,
    lineName: new Map(graph.lines.map((line) => [line.id, line.name])),
    ride,
    walk,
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
): Array<{ station: StationRecord; km: number }> {
  const ranked = stations
    .map((station) => ({
      station,
      km: haversineKm(lon, lat, station.lon, station.lat),
    }))
    .sort((a, b) => a.km - b.km);
  const close = ranked.filter((item) => item.km <= maxKm).slice(0, limit);
  return close.length ? close : ranked.slice(0, 1);
}

function dijkstraFromPoint(lon: number, lat: number, index: GraphIndex): SearchResult {
  const startWalks = nearestStations(lon, lat, index.stationList, 4, 1.4);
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

  while (heap.length) {
    const current = pop();
    if (!current) break;
    if ((stateCost.get(current.key) ?? Infinity) < current.cost - 1e-9) continue;
    const split = current.key.indexOf("|");
    const stationId = current.key.slice(0, split);
    const line = current.key.slice(split + 1);
    for (const edge of index.ride.get(stationId) ?? []) {
      let extra = edge.minutes;
      if (!line) extra += index.assumptions.boardingMinutes;
      else if (line !== edge.line) extra += index.assumptions.interchangeMinutes;
      const nextKey = `${edge.to}|${edge.line}`;
      const nextCost = current.cost + extra;
      if (nextCost + 1e-9 < (stateCost.get(nextKey) ?? Infinity)) {
        stateCost.set(nextKey, nextCost);
        prev.set(nextKey, { station: stationId, line, via: edge.line });
        push(nextKey, nextCost);
      }
    }
    for (const edge of index.walk.get(stationId) ?? []) {
      const nextKey = `${edge.to}|`;
      const nextCost = current.cost + edge.minutes;
      if (nextCost + 1e-9 < (stateCost.get(nextKey) ?? Infinity)) {
        stateCost.set(nextKey, nextCost);
        prev.set(nextKey, { station: stationId, line, via: "walk" });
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

function summarise(stationId: string, result: SearchResult, index: GraphIndex): string {
  let cursor = result.stationState.get(stationId) ?? null;
  if (!cursor) return "No rail path";
  const lines: string[] = [];
  let changes = 0;
  const guard = new Set<string>();
  while (cursor && result.prev.has(cursor) && !guard.has(cursor)) {
    guard.add(cursor);
    const step = result.prev.get(cursor);
    if (!step) break;
    if (step.via && step.via !== "walk" && step.via !== "walk-in") {
      const name = index.lineName.get(step.via) ?? step.via;
      if (!lines.length || lines[lines.length - 1] !== name) {
        if (lines.length) changes += 1;
        lines.push(name);
      }
    }
    cursor = step.station ? `${step.station}|${step.line}` : null;
  }
  lines.reverse();
  if (!lines.length) return "Walk between nearby stations";
  const changeText =
    changes === 0 ? "no change" : `${changes} change${changes === 1 ? "" : "s"}`;
  return `${lines.join(" → ")} · ${changeText}`;
}

export function searchFromPoi(poi: Poi, index: GraphIndex): SearchResult {
  return dijkstraFromPoint(poi.lon, poi.lat, index);
}

export function journeyFromPoint(
  origin: { lon: number; lat: number; accessMinutes: number },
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
      summary: "Walk from this place to the pin.",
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
      summary: "Cycle from this place to the pin.",
    });
  }
  if (poi.modes.transit) {
    const nearest = nearestStations(origin.lon, origin.lat, index.stationList, 1, 99)[0];
    const rail = nearest ? poiSearch.stationMinutes.get(nearest.station.id) : undefined;
    if (nearest && rail != null) {
      const minutes = origin.accessMinutes + rail;
      modes.push({
        mode: "transit",
        minutes,
        label: `${Math.round(minutes)} min transit`,
        summary: `${Math.round(origin.accessMinutes)} min to ${nearest.station.name}. ${summarise(nearest.station.id, poiSearch, index)}.`,
      });
    }
  }
  const best = modes.slice().sort((a, b) => a.minutes - b.minutes)[0] ?? null;
  return { best, modes, straightKm };
}

export function formatMinutes(minutes: number): string {
  return `${Math.round(minutes)} min`;
}
