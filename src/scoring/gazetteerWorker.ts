import { foldPlaceName } from "./nameSearch";

interface CompactIndex {
  kinds: string[];
  sources: string[];
  areas: string[];
  streets: string[];
  brands: string[];
  name: string[];
  kind: number[];
  lat: number[];
  lon: number[];
  area: number[];
  street: number[];
  source: number[];
  brand: number[];
  importance: number[];
  postcodes: {
    name: string[];
    lat: number[];
    lon: number[];
    area: string[];
  };
}

interface IndexedRow {
  name: string;
  kind: string;
  lat: number;
  lon: number;
  area: string;
  street: string;
  source: string;
  brand: string;
  importance: number;
  folded: string;
  compact: string;
  tokens: string[];
}

interface SearchRequest {
  type: "search";
  requestId: number;
  query: string;
  lat: number;
  lon: number;
  limit: number;
}

const KIND_RANK: Record<string, number> = {
  station: 10,
  district: 9,
  sector: 9,
  postcode: 9,
  area: 7,
  climbing: 7,
  road: 6,
  park: 5,
  health: 5,
  education: 5,
  gym: 4,
  sport: 4,
  venue: 4,
  restaurant: 4,
  cafe: 4,
  bar: 4,
  supermarket: 4,
  office: 3,
  historic: 3,
};

const QUERY_KIND: Array<[RegExp, string[]]> = [
  [/climb/, ["climbing"]],
  [/restaurant|dishoom|dinner|lunch/, ["restaurant"]],
  [/cafe|coffee/, ["cafe"]],
  [/pub|bar\b/, ["bar"]],
  [/gym|fitness|third space/, ["gym"]],
  [/station|tube|rail/, ["station"]],
  [/park/, ["park"]],
  [/hospital|clinic|pharmacy/, ["health"]],
  [/supermarket|tesco|sainsbury/, ["supermarket"]],
];

const prefixRows = new Map<string, IndexedRow[]>();
let rows: IndexedRow[] = [];
let loading: Promise<void> | null = null;

const workerSelf = self as unknown as {
  postMessage: (data: unknown) => void;
  onmessage: ((event: MessageEvent<SearchRequest>) => void) | null;
};

function compactPostcode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function rememberPrefix(key: string, row: IndexedRow): void {
  if (key.length < 2) return;
  const bucket = prefixRows.get(key);
  if (bucket) bucket.push(row);
  else prefixRows.set(key, [row]);
}

function indexRow(row: Omit<IndexedRow, "folded" | "compact" | "tokens">): IndexedRow {
  const folded = foldPlaceName(row.name);
  const indexed: IndexedRow = {
    ...row,
    folded,
    compact: compactPostcode(row.name),
    tokens: folded.split(" ").filter(Boolean),
  };
  for (const token of indexed.tokens) {
    const limit = Math.min(token.length, 16);
    for (let size = 2; size <= limit; size += 1) rememberPrefix(token.slice(0, size), indexed);
  }
  const compact = indexed.compact.toLowerCase();
  const compactLimit = Math.min(compact.length, 8);
  for (let size = 2; size <= compactLimit; size += 1) rememberPrefix(compact.slice(0, size), indexed);
  if (indexed.brand) {
    const brand = foldPlaceName(indexed.brand);
    for (const token of brand.split(" ").filter(Boolean)) {
      const limit = Math.min(token.length, 16);
      for (let size = 2; size <= limit; size += 1) rememberPrefix(token.slice(0, size), indexed);
    }
  }
  return indexed;
}

async function readIndex(): Promise<CompactIndex> {
  const response = await fetch("/data/london/gazetteer.json.gz");
  if (!response.ok) throw new Error("The place index did not load.");
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const gzipped = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const text = gzipped
    ? await new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
    : new TextDecoder().decode(bytes);
  return JSON.parse(text) as CompactIndex;
}

async function loadIndex(): Promise<void> {
  if (rows.length) return;
  if (!loading) {
    loading = readIndex().then((file) => {
      const next: IndexedRow[] = [];
      for (let i = 0; i < file.name.length; i += 1) {
        next.push(
          indexRow({
            name: file.name[i],
            kind: file.kinds[file.kind[i]] ?? "place",
            lat: file.lat[i] / 1e5,
            lon: file.lon[i] / 1e5,
            area: file.areas[file.area[i]] ?? "",
            street: file.streets[file.street[i]] ?? "",
            source: file.sources[file.source[i]] ?? "",
            brand: file.brands[file.brand[i]] ?? "",
            importance: file.importance[i] ?? 0,
          }),
        );
      }
      const postcodes = file.postcodes;
      for (let i = 0; i < postcodes.name.length; i += 1) {
        next.push(
          indexRow({
            name: postcodes.name[i],
            kind: "postcode",
            lat: postcodes.lat[i] / 1e5,
            lon: postcodes.lon[i] / 1e5,
            area: postcodes.area[i] ?? "",
            street: "",
            source: "codepoint",
            brand: "",
            importance: 12,
          }),
        );
      }
      rows = next;
    });
  }
  await loading;
}

function editDistance(left: string, right: string): number {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  if (Math.abs(left.length - right.length) > 2) return 99;
  const prev = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const nextDiag = prev[j];
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + cost);
      diag = nextDiag;
    }
  }
  return prev[right.length];
}

function metres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dy = (lat1 - lat2) * 111_320;
  const dx = (lon1 - lon2) * 111_320 * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  return Math.hypot(dx, dy);
}

function categoryBoost(query: string, kind: string): number {
  for (const [pattern, kinds] of QUERY_KIND) {
    if (pattern.test(query) && kinds.includes(kind)) return 8;
  }
  return 0;
}

function cheapScore(row: IndexedRow, folded: string, compact: string, tokens: string[]): number {
  const brandFolded = row.brand ? foldPlaceName(row.brand) : "";
  if (row.compact && compact && row.compact === compact) return 140;
  if (row.folded === folded || brandFolded === folded) return 130;
  if (compact.length >= 3 && row.compact.startsWith(compact)) return 118;
  if (row.folded.startsWith(folded) || (brandFolded && brandFolded.startsWith(folded))) return 112;
  if (
    tokens.length &&
    tokens.every(
      (token) =>
        row.tokens.some((part) => part.startsWith(token) || part.includes(token)) ||
        brandFolded.includes(token),
    )
  ) {
    return 96;
  }
  if (row.folded.includes(folded) || brandFolded.includes(folded)) return 78;
  return 0;
}

function fuzzyScore(row: IndexedRow, folded: string): number {
  if (folded.length < 4) return 0;
  const allowance = folded.length >= 8 ? 2 : 1;
  const head = folded[0];
  if (row.folded[0] !== head && !row.tokens.some((token) => token[0] === head)) return 0;
  const distance = Math.min(
    editDistance(folded, row.folded.slice(0, Math.max(folded.length, 1) + 1)),
    ...row.tokens.map((token) => editDistance(folded, token)),
  );
  if (distance <= allowance) return 52 - distance * 6;
  return 0;
}

function scoreRow(
  row: IndexedRow,
  folded: string,
  compact: string,
  tokens: string[],
  originLat: number,
  originLon: number,
  allowFuzzy: boolean,
): number {
  let score = cheapScore(row, folded, compact, tokens);
  if (!score && allowFuzzy) score = fuzzyScore(row, folded);
  if (!score) return 0;
  score += KIND_RANK[row.kind] ?? 0;
  score += categoryBoost(folded, row.kind);
  score += Math.min(20, row.importance / 4);
  const km = metres(originLat, originLon, row.lat, row.lon) / 1000;
  score += Math.max(0, 18 - km * 0.7);
  if (!row.area) score -= 4;
  score -= Math.min(10, Math.max(0, row.folded.length - folded.length) * 0.12);
  return score;
}

async function search(query: string, lat: number, lon: number, limit: number) {
  await loadIndex();
  const folded = foldPlaceName(query);
  const compact = compactPostcode(query);
  if (folded.length < 2 && compact.length < 2) return [];
  const tokens = folded.split(" ").filter(Boolean);
  const lists = tokens
    .filter((token) => token.length >= 2)
    .map((token) => prefixRows.get(token) ?? []);
  if (/^[A-Z]{1,2}\d/.test(compact) && compact.length >= 2) {
    lists.push(prefixRows.get(compact.toLowerCase()) ?? []);
  }
  lists.sort((left, right) => left.length - right.length);
  const pool = lists[0] ?? [];
  const hits: Array<IndexedRow & { score: number }> = [];
  const seen = new Set<string>();
  const consider = (candidates: IndexedRow[], allowFuzzy: boolean) => {
    for (const row of candidates) {
      const id = `${row.name}|${row.lat}|${row.lon}|${row.kind}`;
      if (seen.has(id)) continue;
      const score = scoreRow(row, folded, compact, tokens, lat, lon, allowFuzzy);
      if (!score) continue;
      seen.add(id);
      hits.push({ ...row, score });
    }
  };
  consider(pool, false);
  if (hits.length < limit && folded.length >= 4 && compact.length < 3) {
    consider(rows, true);
  }
  hits.sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));
  return hits.slice(0, limit).map((hit) => ({
    name: hit.name,
    kind: hit.kind,
    lat: hit.lat,
    lon: hit.lon,
    area: hit.area,
    street: hit.street,
    source: hit.source,
    score: hit.score,
  }));
}

workerSelf.onmessage = (event) => {
  const message = event.data;
  if (message.type !== "search") return;
  const started = performance.now();
  void search(message.query, message.lat, message.lon, message.limit)
    .then((hits) => {
      workerSelf.postMessage({
        type: "results",
        requestId: message.requestId,
        hits,
        ms: performance.now() - started,
      });
    })
    .catch((error: unknown) => {
      workerSelf.postMessage({
        type: "error",
        requestId: message.requestId,
        error: error instanceof Error ? error.message : "The place search failed.",
      });
    });
};
