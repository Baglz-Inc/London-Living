import type { FactorId, HomeSize, StationRecord } from "../city/schema";
import type { Poi } from "./types";
import { rocWeights } from "../scoring/priority";
import { DEFAULT_MODES, FACTOR_ORDER } from "./types";

export interface Preset {
  id: string;
  name: string;
  summary: string;
  factorOrder: FactorId[];
  factorOff?: FactorId[];
  flatSize?: HomeSize;
  maxRent?: number | null;
  maxPerBed?: number | null;
  largeWalkMin?: number | null;
  lateWalkMin?: number | null;
  pois?: Array<Omit<Poi, "id" | "enabled"> & { enabled?: boolean }>;
}

export const PRESETS: Preset[] = [
  {
    id: "ally-pally",
    name: "Liam's setup",
    summary: "Work, hockey, climbing, and biking to Paddington, with rent per bed first.",
    factorOrder: [
      "affordability",
      "proximity",
      "wellbeing",
      "transit",
      "green",
      "safety",
      "grocery",
    ],
    factorOff: [],
    flatSize: "threeBed",
    maxRent: null,
    maxPerBed: 1500,
    largeWalkMin: null,
    lateWalkMin: null,
    pois: [
      {
        name: "Work",
        lat: 51.50505,
        lon: -0.08622,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 30,
        modes: { ...DEFAULT_MODES },
      },
      {
        name: "Hockey",
        lat: 51.59792,
        lon: -0.12023,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 60,
        modes: { transit: true, walk: true, cycle: false },
      },
      {
        name: "Climbing",
        lat: 51.51541,
        lon: -0.22075,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 60,
        modes: { ...DEFAULT_MODES },
      },
      {
        name: "Biking - (paddington)",
        lat: 51.51647,
        lon: -0.17649,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 30,
        modes: { ...DEFAULT_MODES },
      },
    ],
  },
  {
    id: "balanced",
    name: "Balanced",
    summary: "Keep commute, rent, and the other factors in a steady order.",
    factorOrder: [...FACTOR_ORDER],
    factorOff: [],
    maxRent: null,
    maxPerBed: null,
    largeWalkMin: null,
    lateWalkMin: null,
  },
  {
    id: "budget",
    name: "Budget commuter",
    summary: "Put rent per bed and commute first.",
    factorOrder: [
      "affordability",
      "proximity",
      "grocery",
      "transit",
      "safety",
      "wellbeing",
      "green",
    ],
    factorOff: [],
    flatSize: "oneBed",
    maxRent: null,
    maxPerBed: null,
    largeWalkMin: null,
    lateWalkMin: null,
  },
  {
    id: "safety",
    name: "Safety and character",
    summary: "Put safety and character and scenery first.",
    factorOrder: [
      "safety",
      "wellbeing",
      "green",
      "proximity",
      "affordability",
      "grocery",
      "transit",
    ],
    factorOff: [],
    maxRent: null,
    maxPerBed: null,
    largeWalkMin: null,
    lateWalkMin: null,
  },
];

export function resolvePresetPois(
  preset: Preset,
  _stations: Array<Pick<StationRecord, "name" | "lat" | "lon">> = [],
): Poi[] {
  if (!preset.pois) return [];
  const weights = rocWeights(preset.pois.length);
  return preset.pois.map((poi, index) => ({
    ...poi,
    id: `${preset.id}-${index}`,
    weight: weights[index] ?? 0,
    modes: { ...poi.modes },
    enabled: true,
  }));
}
