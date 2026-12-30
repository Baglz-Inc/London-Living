import type { BusGraph, EdgeShapes, LineShapes } from "../city/routeSchema";
import type { StationRecord, TransitGraph } from "../city/schema";
import type { Poi } from "../state/types";
import { buildFlowMap, type FlowMapResult, type FlowStationInput } from "./flowMap";
import { computeKeyHubs, type HubScopeStation, type KeyHub } from "./hubs";
import { buildGraphIndex, searchFromPoi, type GraphIndex, type SearchResult } from "./travel";

interface InitMessage {
  type: "init";
  stations: StationRecord[];
  graph: TransitGraph;
  buses: BusGraph | null;
  shapes: LineShapes | null;
  edgeShapes: EdgeShapes | null;
}

interface ComputeMessage {
  type: "compute";
  requestId: number;
  pois: Poi[];
  searches?: Array<SearchResult | null>;
  flowStations: FlowStationInput[];
  hubStations: HubScopeStation[];
  weightByScore: boolean;
  poiId: string | null;
}

type WorkerMessage = InitMessage | ComputeMessage;

const workerSelf = self as unknown as {
  postMessage: (data: unknown) => void;
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null;
};

let stations: StationRecord[] = [];
let graph: GraphIndex | null = null;
let shapes: LineShapes | null = null;
let edgeShapes: EdgeShapes | null = null;
const searchCache = new Map<string, SearchResult>();

function searchKey(poi: Poi): string {
  return `${poi.id}:${poi.lat.toFixed(5)}:${poi.lon.toFixed(5)}:${poi.modes.transit ? 1 : 0}`;
}

function searchesFor(pois: Poi[], provided?: Array<SearchResult | null>): SearchResult[] {
  return pois.map((poi, index) => {
    const given = provided?.[index];
    if (given) {
      searchCache.set(searchKey(poi), given);
      return given;
    }
    const key = searchKey(poi);
    const cached = searchCache.get(key);
    if (cached) return cached;
    if (!graph) throw new Error("The topology worker has no graph.");
    const result = searchFromPoi(poi, graph);
    searchCache.set(key, result);
    return result;
  });
}

workerSelf.onmessage = (event) => {
  const message = event.data;
  if (message.type === "init") {
    stations = message.stations;
    graph = buildGraphIndex(message.stations, message.graph, message.buses);
    shapes = message.shapes;
    edgeShapes = message.edgeShapes;
    searchCache.clear();
    return;
  }
  if (message.type !== "compute" || !graph) return;
  const started = performance.now();
  const searches = searchesFor(message.pois, message.searches);
  const flowStarted = performance.now();
  const flow: FlowMapResult = buildFlowMap({
    pois: message.pois,
    searches,
    stations: message.flowStations,
    graph,
    shapes,
    edgeShapes,
    weightByScore: message.weightByScore,
    poiId: message.poiId,
  });
  const flowMs = performance.now() - flowStarted;
  const hubStarted = performance.now();
  const hubs: KeyHub[] = computeKeyHubs({
    pois: message.pois,
    stations: message.hubStations,
    graph,
    stationRecords: stations,
    weightByScore: message.weightByScore,
    poiId: message.poiId,
    searches,
  });
  const hubMs = performance.now() - hubStarted;
  workerSelf.postMessage({
    type: "result",
    requestId: message.requestId,
    flow,
    hubs,
    flowMs,
    hubMs,
    totalMs: performance.now() - started,
  });
};
