export interface GazetteerHit {
  name: string;
  kind: string;
  lat: number;
  lon: number;
  area: string;
  street: string;
  source: string;
  score: number;
}

export interface GazetteerSearchResult {
  hits: GazetteerHit[];
  ms: number;
}

const SOURCE_LABEL: Record<string, string> = {
  tfl: "TfL",
  os: "OS Open Names",
  codepoint: "Code-Point Open",
  osm: "OpenStreetMap",
  overture: "Overture",
  foursquare: "Foursquare",
};

export function gazetteerIcon(kind: string): string {
  if (kind === "station") return "🚉";
  if (kind === "road") return "🛣️";
  if (kind === "postcode" || kind === "district" || kind === "sector") return "✉️";
  if (kind === "area") return "🗺️";
  if (kind === "gym") return "🏋️";
  if (kind === "climbing") return "🧗";
  if (kind === "sport") return "🏅";
  if (kind === "park") return "🌳";
  if (kind === "health") return "🏥";
  if (kind === "education") return "🎓";
  if (kind === "office") return "🏢";
  if (kind === "venue") return "🎭";
  if (kind === "bar") return "🍺";
  if (kind === "cafe") return "☕";
  if (kind === "restaurant") return "🍽️";
  if (kind === "supermarket" || kind === "shop") return "🛍️";
  if (kind === "lodging") return "🛏️";
  if (kind === "historic") return "🏛️";
  if (kind === "building") return "🏢";
  return "📍";
}

let worker: Worker | null = null;
let requestId = 0;
const pending = new Map<number, (result: GazetteerSearchResult) => void>();

export function gazetteerSource(source: string): string {
  return SOURCE_LABEL[source] ?? source;
}

export function gazetteerPlaceLine(hit: GazetteerHit): string {
  return [hit.street, hit.area].filter(Boolean).join(" · ");
}

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./gazetteerWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<{ type: string; requestId: number; hits?: GazetteerHit[]; ms?: number }>) => {
      const resolve = pending.get(event.data.requestId);
      if (!resolve) return;
      pending.delete(event.data.requestId);
      resolve({ hits: event.data.hits ?? [], ms: event.data.ms ?? 0 });
    };
    worker.onerror = () => {
      for (const resolve of pending.values()) resolve({ hits: [], ms: 0 });
      pending.clear();
    };
  }
  return worker;
}

export function warmGazetteer(): void {
  getWorker();
  void fetch("/data/london/gazetteer.json.gz");
}

export function searchGazetteer(
  query: string,
  origin: { lat: number; lon: number },
  limit = 12,
): Promise<GazetteerSearchResult> {
  const id = ++requestId;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    getWorker().postMessage({
      type: "search",
      requestId: id,
      query,
      lat: origin.lat,
      lon: origin.lon,
      limit,
    });
  });
}
