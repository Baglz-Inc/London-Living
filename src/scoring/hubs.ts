import type { StationRecord } from "../city/schema";
import type { Poi } from "../state/types";
import { haversineKm } from "./geo";
import { searchFromPoi, transitLegs, type GraphIndex, type SearchResult } from "./travel";

export const HUB_CANDIDATE_LIMIT = 25;
export const HUB_LIST_LIMIT = 12;
export const HUB_DISCONNECT_CAP = 30;
export const HUB_REASONABLE_EXTRA = 45;

export interface HubScopeStation {
  id: string;
  name: string;
  rank: number;
  score: number;
}

export interface HubDependent {
  id: string;
  name: string;
  rank: number;
  score: number;
  lon: number;
  lat: number;
}

export interface KeyHub {
  id: string;
  name: string;
  lines: string[];
  modes: string[];
  lineNames: string[];
  throughShare: number;
  extraMinutes: number;
  disconnectedShare: number;
  importance: number;
  lon: number;
  lat: number;
  dependents: HubDependent[];
}

export interface HubComputeArgs {
  pois: Poi[];
  stations: HubScopeStation[];
  graph: GraphIndex;
  stationRecords: StationRecord[];
  weightByScore: boolean;
  poiId: string | null;
}

function stationWeight(poi: Poi): number {
  return poi.weight > 0 ? poi.weight : 1;
}

function destinationStations(poi: Poi, records: StationRecord[]): Set<string> {
  const ranked = records
    .map((station) => ({
      id: station.id,
      km: haversineKm(poi.lon, poi.lat, station.lon, station.lat),
    }))
    .sort((a, b) => a.km - b.km);
  const close = ranked.filter((item) => item.km <= 1.4).slice(0, 4);
  const chosen = close.length ? close : ranked.slice(0, 1);
  return new Set(chosen.map((item) => item.id));
}

function pathStations(
  originId: string,
  result: SearchResult,
  graph: GraphIndex,
): { stations: string[]; changedAt: Set<string> } {
  const path = transitLegs(originId, result, graph);
  if (!path) return { stations: [originId], changedAt: new Set() };
  const stations = [path.boardId];
  const changedAt = new Set<string>();
  let previousPattern: string | null = null;
  for (const leg of path.legs) {
    if (leg.kind === "ride") {
      if (previousPattern && leg.pattern && previousPattern !== leg.pattern) {
        changedAt.add(leg.fromId);
      }
      previousPattern = leg.pattern;
      for (const viaId of leg.via) stations.push(viaId);
      stations.push(leg.toId);
    } else {
      stations.push(leg.toId);
      previousPattern = null;
    }
  }
  return { stations, changedAt };
}

function usesHub(originId: string, hubId: string, stations: string[], changedAt: Set<string>): boolean {
  if (originId === hubId) return false;
  if (changedAt.has(hubId)) return true;
  return stations.some((id, index) => id === hubId && index > 0);
}

function hasRide(originId: string, result: SearchResult, graph: GraphIndex): boolean {
  const path = transitLegs(originId, result, graph);
  return Boolean(path?.legs.some((leg) => leg.kind === "ride"));
}

function lineNamesFor(station: StationRecord | undefined, graph: GraphIndex): string[] {
  if (!station) return [];
  return station.lines.map((id) => graph.lineName.get(id) ?? id);
}

export function computeKeyHubs(args: HubComputeArgs): KeyHub[] {
  const pois = args.pois
    .map((poi, index) => ({ poi, index }))
    .filter((item) => item.poi.modes.transit && (!args.poiId || item.poi.id === args.poiId));
  if (!pois.length || !args.stations.length) return [];

  const searches = args.pois.map((poi) =>
    poi.modes.transit ? searchFromPoi(poi, args.graph) : null,
  );
  const records = new Map(args.stationRecords.map((station) => [station.id, station]));
  const scope = new Map(args.stations.map((station) => [station.id, station]));
  const blockedDestinations = new Map(
    pois.map((item) => [item.poi.id, destinationStations(item.poi, args.stationRecords)]),
  );

  const usage = new Map<string, number>();
  const changeUsage = new Map<string, number>();
  const tripUses = new Map<string, Array<{ stationId: string; poiIndex: number; weight: number }>>();
  let totalWeight = 0;

  for (const item of pois) {
    const search = searches[item.index];
    if (!search) continue;
    const destinations = blockedDestinations.get(item.poi.id) ?? new Set<string>();
    for (const station of args.stations) {
      const start = search.stationState.get(station.id);
      if (!start) continue;
      const scoreWeight = args.weightByScore ? Math.max(station.score, 0) / 100 : 1;
      if (scoreWeight <= 0) continue;
      const weight = stationWeight(item.poi) * scoreWeight;
      if (weight <= 0) continue;
      totalWeight += weight;
      const path = pathStations(station.id, search, args.graph);
      const seen = new Set<string>();
      for (const id of path.stations) {
        if (id === station.id || destinations.has(id) || seen.has(id)) continue;
        if (!args.graph.stations.has(id)) continue;
        seen.add(id);
        if (!usesHub(station.id, id, path.stations, path.changedAt)) continue;
        usage.set(id, (usage.get(id) ?? 0) + weight);
        const list = tripUses.get(id) ?? [];
        list.push({ stationId: station.id, poiIndex: item.index, weight });
        tripUses.set(id, list);
      }
      for (const id of path.changedAt) {
        if (id === station.id || destinations.has(id)) continue;
        if (!args.graph.stations.has(id)) continue;
        changeUsage.set(id, (changeUsage.get(id) ?? 0) + weight);
        if (seen.has(id)) continue;
        seen.add(id);
        usage.set(id, (usage.get(id) ?? 0) + weight);
        const list = tripUses.get(id) ?? [];
        list.push({ stationId: station.id, poiIndex: item.index, weight });
        tripUses.set(id, list);
      }
    }
  }

  const candidates = [...usage.entries()]
    .filter(([id]) => isInterchangeHub(records.get(id), changeUsage.get(id) ?? 0))
    .sort((a, b) => b[1] - a[1])
    .slice(0, HUB_CANDIDATE_LIMIT)
    .map(([id]) => id);

  const hubs: KeyHub[] = [];
  for (const hubId of candidates) {
    const affected = tripUses.get(hubId) ?? [];
    if (!affected.length) continue;
    const affectedPois = [...new Set(affected.map((trip) => trip.poiIndex))];
    const blocked = new Map<number, SearchResult>();
    for (const poiIndex of affectedPois) {
      blocked.set(poiIndex, searchFromPoi(args.pois[poiIndex], args.graph, hubId));
    }

    let extraSum = 0;
    let affectedWeight = 0;
    let disconnectedWeight = 0;
    const dependents = new Map<string, HubDependent>();
    for (const trip of affected) {
      const baseline = searches[trip.poiIndex];
      const next = blocked.get(trip.poiIndex);
      if (!baseline || !next) continue;
      const oldMinutes = baseline.stationMinutes.get(trip.stationId);
      const newMinutes = next.stationMinutes.get(trip.stationId);
      if (oldMinutes == null) continue;
      const lost =
        newMinutes == null ||
        newMinutes > oldMinutes + HUB_REASONABLE_EXTRA ||
        !hasRide(trip.stationId, next, args.graph);
      const extra = lost
        ? HUB_DISCONNECT_CAP
        : Math.min(HUB_DISCONNECT_CAP, Math.max(0, newMinutes - oldMinutes));
      extraSum += extra * trip.weight;
      affectedWeight += trip.weight;
      if (lost) disconnectedWeight += trip.weight;
      const row = scope.get(trip.stationId);
      const record = records.get(trip.stationId);
      if (row && record && !dependents.has(trip.stationId)) {
        dependents.set(trip.stationId, {
          id: row.id,
          name: row.name,
          rank: row.rank,
          score: row.score,
          lon: record.lon,
          lat: record.lat,
        });
      }
    }
    if (affectedWeight <= 0) continue;
    const record = records.get(hubId);
    const node = args.graph.nodes.get(hubId);
    hubs.push({
      id: hubId,
      name: record?.name ?? node?.name ?? hubId,
      lines: record?.lines ?? [],
      modes: record?.modes ?? [],
      lineNames: lineNamesFor(record, args.graph),
      throughShare: totalWeight > 0 ? affectedWeight / totalWeight : 0,
      extraMinutes: extraSum / affectedWeight,
      disconnectedShare: disconnectedWeight / affectedWeight,
      importance: extraSum,
      lon: record?.lon ?? node?.lon ?? 0,
      lat: record?.lat ?? node?.lat ?? 0,
      dependents: [...dependents.values()].sort((a, b) => a.rank - b.rank || b.score - a.score),
    });
  }

  return hubs.sort((a, b) => b.importance - a.importance || b.throughShare - a.throughShare);
}

function isInterchangeHub(station: StationRecord | undefined, changeWeight: number): boolean {
  const lines = new Set(station?.lines ?? []);
  return lines.size >= 2 || changeWeight > 0;
}

export function hubOnLine(hub: KeyHub, lineId: string): boolean {
  if (lineId === "bus") return hub.modes.includes("bus");
  return hub.lines.includes(lineId);
}
