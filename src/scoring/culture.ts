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
  I: "#9f1239",
  "II*": "#c2410c",
  II: "#a16207",
};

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
