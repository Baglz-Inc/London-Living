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
