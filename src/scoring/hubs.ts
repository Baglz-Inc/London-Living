import type { StationRecord } from "../city/schema";
import type { Poi } from "../state/types";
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

interface TripChange {
  stationId: string;
  lines: string[];
}

function stationWeight(poi: Poi): number {
  return poi.weight > 0 ? poi.weight : 1;
}

function isRailStation(graph: GraphIndex, id: string): boolean {
  return graph.stations.has(id) || graph.nodes.get(id)?.kind === "rail";
}

function preferChangeStation(graph: GraphIndex, ids: string[]): string | null {
  const unique = [...new Set(ids)];
  const rail = unique.find((id) => graph.stations.has(id));
  if (rail) return rail;
  const namedRail = unique.find((id) => isRailStation(graph, id));
  return namedRail ?? null;
}

function tripChanges(originId: string, result: SearchResult, graph: GraphIndex): TripChange[] {
  const path = transitLegs(originId, result, graph);
  if (!path) return [];
  const legs = path.legs;
  const changes: TripChange[] = [];
  let index = 0;
  while (index < legs.length && legs[index].kind === "walk") index += 1;

  while (index < legs.length) {
    const ride = legs[index];
    if (ride.kind !== "ride") {
      index += 1;
      continue;
    }
    let nextIndex = index + 1;
    const walkIds: string[] = [];
    while (nextIndex < legs.length && legs[nextIndex].kind === "walk") {
      walkIds.push(legs[nextIndex].fromId, legs[nextIndex].toId);
      nextIndex += 1;
    }
    if (nextIndex >= legs.length || legs[nextIndex].kind !== "ride") break;
    const next = legs[nextIndex];
    const walked = walkIds.length > 0;
    const sameLine = Boolean(ride.line && next.line && ride.line === next.line);
    if (!sameLine || walked) {
      const stationId = preferChangeStation(
        graph,
        walked ? [ride.toId, ...walkIds, next.fromId] : [ride.toId],
      );
      if (
        stationId &&
        stationId !== originId &&
        stationId !== path.alightId &&
        graph.stations.has(stationId)
      ) {
        changes.push({
          stationId,
          lines: [ride.line, next.line].filter((line): line is string => Boolean(line)),
        });
      }
    }
    index = nextIndex;
  }
  return changes;
}

function hasRide(originId: string, result: SearchResult, graph: GraphIndex): boolean {
  const path = transitLegs(originId, result, graph);
  return Boolean(path?.legs.some((leg) => leg.kind === "ride"));
}

function displayLineName(lineId: string, graph: GraphIndex): string {
  if (lineId === "bus" || lineId.startsWith("bus-")) return "Bus";
  return graph.lineName.get(lineId) ?? lineId;
}

function lineGroup(lineId: string): string {
  return lineId.startsWith("bus-") ? "bus" : lineId;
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

  const changeUsage = new Map<string, number>();
  const changeLines = new Map<string, Set<string>>();
  const tripUses = new Map<string, Array<{ stationId: string; poiIndex: number; weight: number }>>();
  let totalWeight = 0;

  for (const item of pois) {
    const search = searches[item.index];
    if (!search) continue;
    for (const station of args.stations) {
      const start = search.stationState.get(station.id);
      if (!start) continue;
      const scoreWeight = args.weightByScore ? Math.max(station.score, 0) / 100 : 1;
      if (scoreWeight <= 0) continue;
      const weight = stationWeight(item.poi) * scoreWeight;
      if (weight <= 0) continue;
      totalWeight += weight;
      const seen = new Set<string>();
      for (const change of tripChanges(station.id, search, args.graph)) {
        if (seen.has(change.stationId)) {
          const lines = changeLines.get(change.stationId) ?? new Set<string>();
          for (const line of change.lines) lines.add(lineGroup(line));
          changeLines.set(change.stationId, lines);
          continue;
        }
        seen.add(change.stationId);
        changeUsage.set(change.stationId, (changeUsage.get(change.stationId) ?? 0) + weight);
        const lines = changeLines.get(change.stationId) ?? new Set<string>();
        for (const line of change.lines) lines.add(lineGroup(line));
        changeLines.set(change.stationId, lines);
        const list = tripUses.get(change.stationId) ?? [];
        list.push({ stationId: station.id, poiIndex: item.index, weight });
        tripUses.set(change.stationId, list);
      }
    }
  }

  const candidates = [...changeUsage.entries()]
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
      blocked.set(poiIndex, searchFromPoi(args.pois[poiIndex], args.graph, null, hubId));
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
    const lines = [...(changeLines.get(hubId) ?? [])];
    const lineNames = [...new Set(lines.map((line) => displayLineName(line, args.graph)))];
    hubs.push({
      id: hubId,
      name: record?.name ?? node?.name ?? hubId,
      lines,
      modes: lines.includes("bus") ? ["bus"] : (record?.modes ?? []),
      lineNames,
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

export function hubOnLine(hub: KeyHub, lineId: string): boolean {
  if (lineId === "bus") return hub.lines.includes("bus") || hub.modes.includes("bus");
  return hub.lines.includes(lineId);
}
