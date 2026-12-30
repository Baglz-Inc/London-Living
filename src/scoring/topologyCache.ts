export const TOPOLOGY_CACHE_VERSION = "topology-v11-1";
export const TOPOLOGY_MEMORY_LIMIT = 8;
export const TOPOLOGY_STORE_LIMIT = 10;
export const TOPOLOGY_STORE_BYTES = 18_000_000;

const DB_NAME = "london-where-to-live";
const STORE_NAME = "topology-cache";

export interface TopologyKeyParts {
  dataVersion: string;
  pois: Array<{
    id: string;
    lat: number;
    lon: number;
    weight: number;
    transit: boolean;
    walk: boolean;
    cycle: boolean;
  }>;
  scope: "candidates" | "all";
  originIds: string[];
  poiId: string | null;
  weightByScore: boolean;
  scores?: Array<[string, number]>;
}

interface StoredEntry {
  key: string;
  version: string;
  kind: "flow" | "hubs";
  savedAt: number;
  bytes: number;
  value: unknown;
}

const memory = new Map<string, unknown>();

export function canonicalTopologyKey(parts: TopologyKeyParts): string {
  const pois = [...parts.pois]
    .map((poi) => ({
      lat: Number(poi.lat.toFixed(5)),
      lon: Number(poi.lon.toFixed(5)),
      weight: Number(poi.weight.toFixed(6)),
      transit: poi.transit,
      walk: poi.walk,
      cycle: poi.cycle,
    }))
    .sort(
      (a, b) =>
        a.lat - b.lat ||
        a.lon - b.lon ||
        a.weight - b.weight ||
        Number(a.transit) - Number(b.transit) ||
        Number(a.walk) - Number(b.walk) ||
        Number(a.cycle) - Number(b.cycle),
    );
  const payload: Record<string, unknown> = {
    version: TOPOLOGY_CACHE_VERSION,
    dataVersion: parts.dataVersion,
    pois,
    scope: parts.scope,
    originIds: [...parts.originIds].sort(),
    poiId: parts.poiId,
    weightByScore: parts.weightByScore,
  };
  if (parts.weightByScore) {
    payload.scores = [...(parts.scores ?? [])].sort((a, b) => a[0].localeCompare(b[0]));
  }
  return JSON.stringify(payload);
}

export function hashTopologyKey(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function memoryKey(kind: "flow" | "hubs", hash: string): string {
  return `${TOPOLOGY_CACHE_VERSION}:${kind}:${hash}`;
}

function remember(key: string, value: unknown): void {
  if (memory.has(key)) memory.delete(key);
  memory.set(key, value);
  while (memory.size > TOPOLOGY_MEMORY_LIMIT) {
    const oldest = memory.keys().next().value;
    if (oldest == null) break;
    memory.delete(oldest);
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readStore(key: string): Promise<unknown | null> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, "readonly");
    const row = await requestToPromise(tx.objectStore(STORE_NAME).get(key) as IDBRequest<StoredEntry | undefined>);
    db.close();
    if (!row || row.version !== TOPOLOGY_CACHE_VERSION) return null;
    return row.value;
  } catch {
    return null;
  }
}

async function writeStore(kind: "flow" | "hubs", hash: string, value: unknown): Promise<void> {
  try {
    const key = memoryKey(kind, hash);
    const bytes = JSON.stringify(value).length;
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put({
      key,
      version: TOPOLOGY_CACHE_VERSION,
      kind,
      savedAt: Date.now(),
      bytes,
      value,
    } satisfies StoredEntry);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    const readTx = db.transaction(STORE_NAME, "readonly");
    const rows = await requestToPromise(readTx.objectStore(STORE_NAME).getAll() as IDBRequest<StoredEntry[]>);
    const current = rows
      .filter((row) => row.version === TOPOLOGY_CACHE_VERSION)
      .sort((a, b) => a.savedAt - b.savedAt);
    let total = current.reduce((sum, row) => sum + row.bytes, 0);
    const drop: string[] = [];
    while (current.length - drop.length > TOPOLOGY_STORE_LIMIT || total > TOPOLOGY_STORE_BYTES) {
      const next = current[drop.length];
      if (!next) break;
      drop.push(next.key);
      total -= next.bytes;
    }
    if (drop.length) {
      const dropTx = db.transaction(STORE_NAME, "readwrite");
      for (const id of drop) dropTx.objectStore(STORE_NAME).delete(id);
      await new Promise<void>((resolve, reject) => {
        dropTx.oncomplete = () => resolve();
        dropTx.onerror = () => reject(dropTx.error);
      });
    }
    db.close();
  } catch {
    // Persistence is optional. The in-memory cache still works.
  }
}

export async function readTopologyCache<T>(kind: "flow" | "hubs", hash: string): Promise<T | null> {
  const key = memoryKey(kind, hash);
  const hit = memory.get(key);
  if (hit != null) {
    remember(key, hit);
    return hit as T;
  }
  const stored = await readStore(key);
  if (stored == null) return null;
  remember(key, stored);
  return stored as T;
}

export async function writeTopologyCache(kind: "flow" | "hubs", hash: string, value: unknown): Promise<void> {
  remember(memoryKey(kind, hash), value);
  await writeStore(kind, hash, value);
}

export function readTopologyMemory<T>(kind: "flow" | "hubs", hash: string): T | null {
  const key = memoryKey(kind, hash);
  const hit = memory.get(key);
  if (hit == null) return null;
  remember(key, hit);
  return hit as T;
}
