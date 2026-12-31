import type { FactorId, HomeSize } from "../city/schema";

export type TravelMode = "transit" | "walk" | "cycle";
export type ViewMode = "stations" | "boroughs" | "postcodes";
export type DimensionMode = "2d" | "3d";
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
  enabled: boolean;
}

export interface Weights {
  proximity: number;
  affordability: number;
  wellbeing: number;
  safety: number;
  green: number;
  transit: number;
  grocery: number;
}

export interface AppState {
  flatSize: HomeSize;
  maxRent: number | null;
  maxPerBed: number | null;
  factorOrder: FactorId[];
  factorOff: FactorId[];
  pois: Poi[];
  selectedId: string | null;
  compareIds: string[];
  presetId: string | null;
  view: ViewMode;
  constraintMode: ConstraintMode;
  showBoundaries: boolean;
  showStationDots: boolean;
  showGroceries: boolean;
  strictRent: boolean;
  largeWalkMin: number | null;
  lateWalkMin: number | null;
  sortMode: SortMode;
  dimension: DimensionMode;
}

export const FACTOR_ORDER: FactorId[] = [
  "affordability",
  "proximity",
  "wellbeing",
  "safety",
  "transit",
  "grocery",
  "green",
];

export const PREVIOUS_DEFAULT_FACTOR_ORDER: FactorId[] = [
  "affordability",
  "proximity",
  "safety",
  "grocery",
  "green",
  "transit",
  "wellbeing",
];

export const STATE_VERSION = "17";

export const FACTOR_LABELS: Record<FactorId, string> = {
  proximity: "Commute",
  affordability: "Rent £/bed",
  wellbeing: "Character & scenery",
  safety: "Safety",
  green: "Green cover",
  transit: "Zone 1 access",
  grocery: "Groceries",
};

export const FACTOR_TOOLTIPS: Record<FactorId, string> = {
  proximity: "Commute uses the fastest allowed time to each pin.",
  affordability: "Rent uses the typical rent per bed from known listings.",
  wellbeing:
    "Character and scenery combines listed-building density, conservation-area cover, and predicted scenicness of the station zone.",
  safety: "Safety uses the local crime rate. A lower rate scores higher.",
  green:
    "Green cover uses half the green share of the zone and half the walk to the nearest sizeable public park.",
  transit:
    "Zone 1 access uses the average transit time to Zone 1 stations and the share of those stations within 30 minutes.",
  grocery: "Groceries uses the walk to nearby stores.",
};

export const HOME_LABELS: Record<HomeSize, string> = {
  room: "Room in a flatshare",
  oneBed: "Whole 1-bed flat (just me)",
  twoBed: "2-bed shared by 2",
  threeBed: "3-bed shared by 3",
  fourBed: "4+ bed shared by 4+",
};

export const BEDROOM_RULES: Record<HomeSize, string> = {
  room: "A room comes from a share or room listing with rent at or below £2,500. The rent is already one bed.",
  oneBed: "A whole 1-bed flat uses listings with 1 bedroom, and studios. The monthly rent divides by 1.",
  twoBed: "A 2-bed home uses listings with 2 bedrooms. The monthly rent divides by 2.",
  threeBed: "A 3-bed home uses listings with 3 bedrooms. The monthly rent divides by 3.",
  fourBed: "A 4+ bed home uses listings with 4 or more bedrooms. The monthly rent divides by 4.",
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
