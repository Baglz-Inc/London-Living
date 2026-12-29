import type { FactorId, HomeSize } from "../city/schema";

export type TravelMode = "transit" | "walk" | "cycle";
export type ViewMode = "stations" | "boroughs";
export type DimensionMode = "2d" | "3d";
export type ZoneDesign = "borders" | "contours";
export type ConstraintMode = "minutes" | "km";
export type SortMode = "score" | "rentPerBed";

export interface PoiModes {
  transit: boolean;
  walk: boolean;
  cycle: boolean;
}

export interface Poi {
  id: string;
  name: string;
  lat: number;
  lon: number;
  weight: number;
  maxDistanceKm: number | null;
  maxTravelMin: number | null;
  modes: PoiModes;
}

export interface Weights {
  proximity: number;
  affordability: number;
  wellbeing: number;
  safety: number;
  green: number;
  transit: number;
}

export interface AppState {
  flatSize: HomeSize;
  maxRent: number | null;
  maxPerBed: number | null;
  weights: Weights;
  pois: Poi[];
  selectedId: string | null;
  compareIds: string[];
  presetId: string | null;
  view: ViewMode;
  constraintMode: ConstraintMode;
  showBoundaries: boolean;
  showStationDots: boolean;
  sortMode: SortMode;
  dimension: DimensionMode;
  zoneDesign: ZoneDesign;
}

export const FACTOR_LABELS: Record<FactorId, string> = {
  proximity: "POI proximity",
  affordability: "Rent per bed",
  wellbeing: "Happiness and wellbeing",
  safety: "Safety",
  green: "Green cover",
  transit: "Public transport access",
};

export const HOME_LABELS: Record<HomeSize, string> = {
  room: "Room in a flatshare",
  oneBed: "1 bed / solo",
  twoBed: "2 bed / 2 people",
  threeBed: "3 bed / 3 people",
  fourBed: "4+ bed / 4+ people",
};

export const HOME_BEDS: Record<HomeSize, number> = {
  room: 1,
  oneBed: 1,
  twoBed: 2,
  threeBed: 3,
  fourBed: 4,
};

export const DEFAULT_MODES: PoiModes = {
  transit: true,
  walk: true,
  cycle: true,
};
