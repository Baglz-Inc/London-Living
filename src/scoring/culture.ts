export type ListedGrade = "I" | "II*" | "II";

export interface CultureBuilding {
  entry: number;
  name: string;
  grade: ListedGrade;
  lon: number;
  lat: number;
  walkM: number;
}

export interface CultureArea {
  name: string;
  geometry: GeoJSON.Geometry;
}

export interface CulturePlace {
  buildings: CultureBuilding[];
  areas: CultureArea[];
}

export interface CulturePlaceIndex {
  buildings: Array<[number, number]>;
  areas: CultureArea[];
}

export interface CultureBundle {
  builtAt: string;
  catalog: Record<string, [string, ListedGrade, number, number]>;
  stations: Record<string, CulturePlaceIndex>;
  boroughs: Record<string, CulturePlaceIndex>;
}

export const GRADE_COLOUR: Record<ListedGrade, string> = {
  I: "#e11d48",
  "II*": "#f97316",
  II: "#d97706",
};

export const MAP_GRADE_COLOUR: Record<ListedGrade, string> = {
  I: "#d9897a",
  "II*": "#e0a06a",
  II: "#d4b06a",
};

const MAP_GRADE_RGB: Record<ListedGrade, [number, number, number]> = {
  I: [214, 122, 108],
  "II*": [222, 148, 88],
  II: [206, 160, 86],
};

export function clusterBlendColour(gradeI: number, gradeIIs: number, gradeII: number): string {
  const total = Math.max(1, gradeI + gradeIIs + gradeII);
  const rgb = [0, 1, 2].map((index) =>
    Math.round(
      (MAP_GRADE_RGB.I[index] * gradeI +
        MAP_GRADE_RGB["II*"][index] * gradeIIs +
        MAP_GRADE_RGB.II[index] * gradeII) /
        total,
    ),
  );
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

export function cultureMarkerKind(name: string): "church" | "house" | "landmark" | "pin" {
  const label = buildingKind(name).label;
  if (label === "Church") return "church";
  if (label === "Building") return "house";
  if (label === "Monument" || label === "Bridge") return "landmark";
  return "pin";
}

export function areaCentroid(geometry: GeoJSON.Geometry): [number, number] | null {
  const rings: number[][][] = [];
  if (geometry.type === "Polygon") rings.push(geometry.coordinates[0] ?? []);
  if (geometry.type === "MultiPolygon") {
    for (const polygon of geometry.coordinates) rings.push(polygon[0] ?? []);
  }
  let best: number[][] | null = null;
  let bestArea = -1;
  for (const ring of rings) {
    if (ring.length < 3) continue;
    let area = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    }
    const size = Math.abs(area);
    if (size > bestArea) {
      bestArea = size;
      best = ring;
    }
  }
  if (!best) return null;
  let twice = 0;
  let lon = 0;
  let lat = 0;
  for (let i = 0, j = best.length - 1; i < best.length; j = i, i += 1) {
    const cross = best[j][0] * best[i][1] - best[i][0] * best[j][1];
    twice += cross;
    lon += (best[j][0] + best[i][0]) * cross;
    lat += (best[j][1] + best[i][1]) * cross;
  }
  if (Math.abs(twice) < 1e-12) {
    const sum = best.reduce(
      (acc, point) => [acc[0] + point[0], acc[1] + point[1]],
      [0, 0],
    );
    return [sum[0] / best.length, sum[1] / best.length];
  }
  return [lon / (3 * twice), lat / (3 * twice)];
}

export function buildingKind(name: string): { icon: string; label: string } {
  const text = name.toLowerCase();
  if (/(church|chapel|cathedral|minster|abbey|priory)/.test(text)) {
    return { icon: "⛪", label: "Church" };
  }
  if (/(school|college|university)/.test(text)) return { icon: "🏫", label: "School" };
  if (/(pub|inn|tavern|hotel|arms)/.test(text)) return { icon: "🍺", label: "Inn" };
  if (/(station|railway)/.test(text)) return { icon: "🚉", label: "Station" };
  if (/(bridge|viaduct)/.test(text)) return { icon: "🌉", label: "Bridge" };
  if (/(park|garden|square)/.test(text)) return { icon: "🌳", label: "Park" };
  if (/(statue|sculpture|monument|memorial|cross)/.test(text)) {
    return { icon: "🗿", label: "Monument" };
  }
  if (/(house|lodge|cottage|hall|palace|castle|tower)/.test(text)) {
    return { icon: "🏠", label: "Building" };
  }
  return { icon: "📍", label: "Listed place" };
}

export function decodeCulturePlace(
  row: CulturePlaceIndex | undefined,
  catalog: CultureBundle["catalog"],
): CulturePlace {
  if (!row) return { buildings: [], areas: [] };
  const buildings: CultureBuilding[] = [];
  for (const [entry, walkM] of row.buildings) {
    const item = catalog[String(entry)];
    if (!item) continue;
    buildings.push({
      entry,
      name: item[0],
      grade: item[1],
      lon: item[2],
      lat: item[3],
      walkM,
    });
  }
  return { buildings, areas: row.areas };
}

export function readableBuildingName(name: string): string {
  return name
    .toLowerCase()
    .replace(/(^|[\s(/-])([a-z])/g, (match) => match.toUpperCase())
    .replace(/\bIi\b/g, "II")
    .replace(/\bIi\*/g, "II*");
}

export function walkDistanceLabel(metres: number): string {
  if (metres >= 1000) return `${(metres / 1000).toFixed(1)} km`;
  return `${Math.round(metres)} m`;
}

export function listEntryUrl(entry: number): string {
  return `https://historicengland.org.uk/listing/the-list/list-entry/${entry}`;
}

export function gradeRank(grade: ListedGrade): number {
  if (grade === "I") return 0;
  if (grade === "II*") return 1;
  return 2;
}
