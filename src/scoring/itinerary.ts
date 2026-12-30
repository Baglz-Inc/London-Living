import { lineColour } from "./lineColours";
import { haversineKm } from "./geo";
import type { StreetRoute } from "./streetRoute";
import type { GraphIndex, SearchResult } from "./travel";

export interface ItineraryStop {
  id: string;
  name: string;
}

export interface ItineraryRide {
  kind: "ride";
  line: string;
  lineName: string;
  colour: string;
  bus: boolean;
  boardId: string;
  boardName: string;
  alightId: string;
  alightName: string;
  towards: string | null;
  stops: ItineraryStop[];
  minutes: number;
}

export interface ItineraryWalk {
  kind: "walk" | "cycle";
  label: string;
  minutes: number;
  km: number | null;
  stationId: string | null;
  fromId: string | null;
  toId: string | null;
}

export interface ItineraryChange {
  kind: "change" | "wait";
  stationId: string;
  stationName: string;
  minutes: number;
  walkToName: string | null;
  fromId: string | null;
  toId: string | null;
}

export type ItineraryStep = ItineraryWalk | ItineraryRide | ItineraryChange;

export interface Itinerary {
  mode: "transit" | "walk" | "cycle";
  totalMinutes: number;
  changes: number;
  steps: ItineraryStep[];
  sourceNote: string;
}

function nodeName(graph: GraphIndex, id: string): string {
  return graph.nodes.get(id)?.name ?? graph.stations.get(id)?.name ?? id;
}

function pathKeys(originId: string, result: SearchResult): string[] {
  let cursor = result.stationState.get(originId) ?? null;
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

function rideEdge(
  graph: GraphIndex,
  fromId: string,
  toId: string,
  line: string,
  pattern: string,
) {
  const forward = graph.ride.get(fromId) ?? [];
  const direct =
    forward.find((edge) => edge.to === toId && edge.pattern === pattern) ??
    forward.find((edge) => edge.to === toId && edge.line === line);
  if (direct) return direct;
  const reverse = graph.ride.get(toId) ?? [];
  const back =
    reverse.find((edge) => edge.to === fromId && edge.pattern === pattern) ??
    reverse.find((edge) => edge.to === fromId && edge.line === line);
  if (!back) return null;
  return { ...back, to: toId, via: [...back.via].reverse() };
}

function walkMinutes(graph: GraphIndex, fromId: string, toId: string): number | null {
  const edge = (graph.walk.get(fromId) ?? []).find((item) => item.to === toId);
  return edge?.minutes ?? null;
}

function lineNeighbours(
  graph: GraphIndex,
  stationId: string,
  line: string,
  pattern: string,
): string[] {
  const found = new Set<string>();
  for (const edge of graph.ride.get(stationId) ?? []) {
    if (edge.line === line && edge.pattern === pattern) found.add(edge.to);
  }
  for (const [fromId, edges] of graph.ride) {
    for (const edge of edges) {
      if (edge.to === stationId && edge.line === line && edge.pattern === pattern) {
        found.add(fromId);
      }
    }
  }
  // The bundled Northern graph joins King's Cross to Euston. The Bank branch
  // runs from King's Cross to Camden Town and does not serve Euston.
  if (line === "northern") {
    if (stationId === "euston") found.delete("king-s-cross-st-pancras");
    if (stationId === "king-s-cross-st-pancras") {
      found.delete("euston");
      found.add("camden-town");
    }
    if (stationId === "camden-town") found.add("king-s-cross-st-pancras");
  }
  return [...found];
}

function keepsDirection(graph: GraphIndex, previousId: string, currentId: string, nextId: string): boolean {
  const previous = graph.nodes.get(previousId);
  const current = graph.nodes.get(currentId);
  const next = graph.nodes.get(nextId);
  if (!previous || !current || !next) return true;
  const inX = current.lon - previous.lon;
  const inY = current.lat - previous.lat;
  const outX = next.lon - current.lon;
  const outY = next.lat - current.lat;
  const scale = Math.hypot(inX, inY) * Math.hypot(outX, outY);
  if (scale < 1e-12) return true;
  return (inX * outX + inY * outY) / scale > -0.35;
}

function forwardNeighbours(
  graph: GraphIndex,
  previousId: string,
  currentId: string,
  line: string,
  pattern: string,
): string[] {
  return lineNeighbours(graph, currentId, line, pattern).filter(
    (id) => id !== previousId && keepsDirection(graph, previousId, currentId, id),
  );
}

function forwardTermini(
  graph: GraphIndex,
  startId: string,
  blockedId: string,
  line: string,
  pattern: string,
): string[] {
  const termini = new Set<string>();
  const stack: Array<{ id: string; prev: string }> = [{ id: startId, prev: blockedId }];
  const seen = new Set<string>([`${startId}|${blockedId}`]);
  while (stack.length) {
    const current = stack.pop();
    if (!current) break;
    const next = forwardNeighbours(graph, current.prev, current.id, line, pattern);
    if (!next.length) {
      termini.add(current.id);
      continue;
    }
    for (const id of next) {
      const key = `${id}|${current.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      stack.push({ id, prev: current.id });
    }
  }
  return [...termini];
}

function terminusLabel(graph: GraphIndex, termini: string[], alightId: string): string | null {
  const names = [...new Set(termini)]
    .filter((id) => id !== alightId)
    .map((id) => nodeName(graph, id))
    .sort((a, b) => a.localeCompare(b));
  if (!names.length || names.length > 3) return null;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} or ${names[1]}`;
  return `${names[0]}, ${names[1]} or ${names[2]}`;
}

function terminusName(
  graph: GraphIndex,
  fromId: string,
  toId: string,
  line: string,
  pattern: string,
): string | null {
  const forward = forwardNeighbours(graph, fromId, toId, line, pattern);
  if (forward.length !== 1) {
    if (!forward.length) return null;
    const termini = new Set<string>();
    for (const id of forward) {
      for (const terminus of forwardTermini(graph, id, toId, line, pattern)) termini.add(terminus);
    }
    return terminusLabel(graph, [...termini], toId);
  }
  let previous = toId;
  let cursor = forward[0];
  const seen = new Set<string>([toId, cursor]);
  for (let hop = 0; hop < 90; hop += 1) {
    const options = forwardNeighbours(graph, previous, cursor, line, pattern).filter(
      (id) => !seen.has(id),
    );
    if (options.length !== 1) {
      const termini = new Set<string>();
      if (!options.length) termini.add(cursor);
      for (const id of options) {
        for (const terminus of forwardTermini(graph, id, cursor, line, pattern)) termini.add(terminus);
      }
      return terminusLabel(graph, [...termini], toId);
    }
    previous = cursor;
    cursor = options[0];
    seen.add(cursor);
  }
  return null;
}

function routeKm(route: StreetRoute | undefined, fallback: number): number {
  if (!route || route.coordinates.length < 2) return fallback;
  let km = 0;
  for (let i = 1; i < route.coordinates.length; i += 1) {
    const [lon1, lat1] = route.coordinates[i - 1];
    const [lon2, lat2] = route.coordinates[i];
    km += haversineKm(lon1, lat1, lon2, lat2);
  }
  return km;
}

function roundParts(parts: number[], total: number): number[] {
  if (!parts.length) return [];
  const rounded = parts.map((value) => Math.max(0, Math.round(value)));
  let drift = Math.round(total) - rounded.reduce((sum, value) => sum + value, 0);
  let index = rounded.length - 1;
  while (drift !== 0 && index >= 0) {
    const next = rounded[index] + Math.sign(drift);
    if (next >= 0) {
      rounded[index] = next;
      drift -= Math.sign(drift);
    }
    index -= 1;
    if (index < 0 && drift !== 0) index = rounded.length - 1;
    if (rounded.every((value) => value === 0) && drift < 0) break;
  }
  return rounded;
}

export function buildStreetItinerary(args: {
  mode: "walk" | "cycle";
  originName: string;
  destinationName: string;
  minutes: number;
  straightKm: number;
  route?: StreetRoute;
}): Itinerary {
  const km = routeKm(args.route, args.straightKm);
  const sourceNote = args.route
    ? args.route.approximate
      ? "The street router did not answer. The map shows an approximate path."
      : `Street path from ${args.route.source === "valhalla" ? "Valhalla" : "BRouter"}.`
    : "The time uses the straight-line estimate until the street path loads.";
  return {
    mode: args.mode,
    totalMinutes: args.minutes,
    changes: 0,
    sourceNote,
    steps: [
      {
        kind: args.mode,
        label: `${args.mode === "cycle" ? "Cycle" : "Walk"} from ${args.originName} to ${args.destinationName}`,
        minutes: args.minutes,
        km,
        stationId: null,
        fromId: null,
        toId: null,
      },
    ],
  };
}

export function buildTransitItinerary(args: {
  graph: GraphIndex;
  search: SearchResult;
  originId: string;
  originName: string;
  destinationName: string;
  accessMinutes: number;
  totalMinutes: number;
}): Itinerary | null {
  const keys = pathKeys(args.originId, args.search);
  if (!keys.length) return null;

  const raw: Array<{ step: ItineraryStep; minutes: number }> = [];
  if (args.accessMinutes > 0.05) {
    raw.push({
      minutes: args.accessMinutes,
      step: {
        kind: "walk",
        label: `Walk to ${args.originName}`,
        minutes: args.accessMinutes,
        km: null,
        stationId: args.originId,
        fromId: null,
        toId: args.originId,
      },
    });
  }

  let ride: {
    line: string;
    pattern: string;
    boardId: string;
    alightId: string;
    stops: ItineraryStop[];
    rideMinutes: number;
    waitMinutes: number;
    previousId: string;
  } | null = null;
  let rode = false;

  const flushRide = () => {
    if (!ride) return;
    const lineName = ride.line.startsWith("bus-")
      ? (args.graph.lineName.get(ride.line) ?? ride.line.replace(/^bus-/, "Bus "))
      : (args.graph.lineName.get(ride.line) ?? ride.line);
    if (ride.waitMinutes > 0.05) {
      raw.push({
        minutes: ride.waitMinutes,
        step: {
          kind: rode ? "change" : "wait",
          stationId: ride.boardId,
          stationName: nodeName(args.graph, ride.boardId),
          minutes: ride.waitMinutes,
          walkToName: null,
          fromId: ride.boardId,
          toId: ride.boardId,
        },
      });
    }
    rode = true;
    raw.push({
      minutes: ride.rideMinutes,
      step: {
        kind: "ride",
        line: ride.line,
        lineName,
        colour: lineColour(ride.line),
        bus: ride.line.startsWith("bus-"),
        boardId: ride.boardId,
        boardName: nodeName(args.graph, ride.boardId),
        alightId: ride.alightId,
        alightName: nodeName(args.graph, ride.alightId),
        towards: terminusName(args.graph, ride.previousId, ride.alightId, ride.line, ride.pattern),
        stops: ride.stops,
        minutes: ride.rideMinutes,
      },
    });
    ride = null;
  };

  for (let i = 0; i < keys.length - 1; i += 1) {
    const fromKey = keys[i];
    const toKey = keys[i + 1];
    const fromId = fromKey.slice(0, fromKey.indexOf("|"));
    const toId = toKey.slice(0, toKey.indexOf("|"));
    const pattern = toKey.slice(toKey.indexOf("|") + 1);
    const step = args.search.prev.get(fromKey);
    if (!step) continue;
    const delta = Math.max(0, (args.search.stateCost.get(fromKey) ?? 0) - (args.search.stateCost.get(toKey) ?? 0));
    if (step.via === "walk" || step.via === "walk-in") {
      flushRide();
      const afterRide = rode;
      const minutes = walkMinutes(args.graph, fromId, toId) ?? delta;
      if (afterRide) {
        raw.push({
          minutes,
          step: {
            kind: "change",
            stationId: fromId,
            stationName: nodeName(args.graph, fromId),
            minutes,
            walkToName: nodeName(args.graph, toId),
            fromId,
            toId,
          },
        });
      } else {
        raw.push({
          minutes,
          step: {
            kind: "walk",
            label: `Walk to ${nodeName(args.graph, toId)}`,
            minutes,
            km: null,
            stationId: toId,
            fromId,
            toId,
          },
        });
      }
      continue;
    }
    const edge = rideEdge(args.graph, fromId, toId, step.via, pattern);
    const rideMinutes = edge?.minutes ?? delta;
    const extra = Math.max(0, delta - rideMinutes);
    const viaStops = (edge?.via ?? []).map((id) => ({ id, name: nodeName(args.graph, id) }));
    if (ride && ride.line === step.via) {
      ride.previousId = fromId;
      ride.alightId = toId;
      ride.stops.push(...viaStops, { id: toId, name: nodeName(args.graph, toId) });
      ride.rideMinutes += rideMinutes + extra;
      continue;
    }
    flushRide();
    ride = {
      line: step.via,
      pattern: pattern || step.via,
      boardId: fromId,
      alightId: toId,
      previousId: fromId,
      stops: [...viaStops, { id: toId, name: nodeName(args.graph, toId) }],
      rideMinutes,
      waitMinutes: extra,
    };
  }
  flushRide();

  const lastKey = keys[keys.length - 1];
  const lastId = lastKey.slice(0, lastKey.indexOf("|"));
  const egress = args.search.stateCost.get(lastKey) ?? 0;
  if (egress > 0.05) {
    raw.push({
      minutes: egress,
      step: {
        kind: "walk",
        label: `Walk to ${args.destinationName}`,
        minutes: egress,
        km: null,
        stationId: lastId,
        fromId: lastId,
        toId: null,
      },
    });
  }

  for (let i = 0; i < raw.length - 1; i += 1) {
    const first = raw[i].step;
    const second = raw[i + 1].step;
    if (first.kind === "ride" || second.kind === "ride") continue;
    if (!first.fromId || !first.toId || !second.fromId || !second.toId) continue;
    if (first.toId !== second.fromId || second.toId !== first.fromId) continue;
    const minutes = raw[i].minutes + raw[i + 1].minutes;
    raw.splice(i, 2, {
      minutes,
      step: {
        kind: "change",
        stationId: first.fromId,
        stationName: nodeName(args.graph, first.fromId),
        minutes,
        walkToName: null,
        fromId: first.fromId,
        toId: first.fromId,
      },
    });
    i -= 1;
  }

  const rounded = roundParts(
    raw.map((item) => item.minutes),
    args.totalMinutes,
  );
  const steps = raw.map((item, index) => ({ ...item.step, minutes: rounded[index] ?? 0 }));
  const rideCount = steps.filter((step) => step.kind === "ride").length;

  return {
    mode: "transit",
    totalMinutes: args.totalMinutes,
    changes: Math.max(0, rideCount - 1),
    steps,
    sourceNote: "Times use the station graph, including access, waits, rides, and the final walk.",
  };
}

export function originNodeId(
  graph: GraphIndex,
  origin: { lon: number; lat: number; nodeId?: string },
  search: SearchResult,
): string | null {
  if (origin.nodeId && search.stationMinutes.has(origin.nodeId)) return origin.nodeId;
  let best: { id: string; km: number } | null = null;
  for (const station of graph.stationList) {
    if (!search.stationMinutes.has(station.id)) continue;
    const km = haversineKm(origin.lon, origin.lat, station.lon, station.lat);
    if (!best || km < best.km) best = { id: station.id, km };
  }
  return best?.id ?? null;
}
