import type { BusGraph } from "../city/routeSchema";
import type { StationRecord, TransitGraph } from "../city/schema";
import type { Poi } from "../state/types";
import { computeKeyHubs, type HubScopeStation, type KeyHub } from "./hubs";
import { buildGraphIndex, type GraphIndex } from "./travel";

interface InitMessage {
  type: "init";
  stations: StationRecord[];
  graph: TransitGraph;
  buses: BusGraph | null;
}

interface ComputeMessage {
  type: "compute";
  requestId: number;
  pois: Poi[];
  stations: HubScopeStation[];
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
let cacheKey = "";
let cacheHubs: KeyHub[] = [];

workerSelf.onmessage = (event) => {
  const message = event.data;
  if (message.type === "init") {
    stations = message.stations;
    graph = buildGraphIndex(message.stations, message.graph, message.buses);
    cacheKey = "";
    cacheHubs = [];
    return;
  }
  if (message.type !== "compute" || !graph) return;
  const nextKey = JSON.stringify({
    pois: message.pois.map((poi) => [poi.id, poi.lat, poi.lon, poi.weight, poi.modes.transit]),
    stations: message.stations.map((station) => [station.id, station.score]),
    weightByScore: message.weightByScore,
    poiId: message.poiId,
  });
  if (nextKey === cacheKey) {
    workerSelf.postMessage({ type: "result", requestId: message.requestId, hubs: cacheHubs });
    return;
  }
  const hubs = computeKeyHubs({
    pois: message.pois,
    stations: message.stations,
    graph,
    stationRecords: stations,
    weightByScore: message.weightByScore,
    poiId: message.poiId,
  });
  cacheKey = nextKey;
  cacheHubs = hubs;
  workerSelf.postMessage({ type: "result", requestId: message.requestId, hubs });
};
