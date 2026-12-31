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
    summary: "Work, hockey, climbing, and Paddington, with rent per bed first.",
    factorOrder: [
      "affordability",
      "proximity",
      "wellbeing",
      "safety",
      "transit",
      "grocery",
      "green",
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
        lat: 51.505721,
        lon: -0.088873,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 30,
        modes: { ...DEFAULT_MODES },
      },
      {
        name: "Hockey",
        lat: 51.597924,
        lon: -0.120235,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 60,
        modes: { transit: true, walk: true, cycle: false },
      },
      {
        name: "Climbing",
        lat: 51.515408,
        lon: -0.220747,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 60,
        modes: { ...DEFAULT_MODES },
      },
      {
        name: "Paddington",
        lat: 51.516581,
        lon: -0.175689,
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

export const DEFAULT_PRESET_ID = "ally-pally";

export function resolvePresetPois(
  preset: Preset,
  stations: Array<Pick<StationRecord, "name" | "lat" | "lon">> = [],
): Poi[] {
  if (!preset.pois) return [];
  const stationByName = (name: string) => stations.find((station) => station.name === name);
  const weights = rocWeights(preset.pois.length);
  return preset.pois.map((poi, index) => {
    const station =
      poi.name === "Work"
        ? stationByName("London Bridge")
        : poi.name === "Hockey"
          ? stationByName("Alexandra Palace")
          : poi.name === "Paddington"
            ? stationByName("Paddington")
            : undefined;
    return {
      ...poi,
      id: `${preset.id}-${index}`,
      lat: station?.lat ?? poi.lat,
      lon: station?.lon ?? poi.lon,
      weight: weights[index] ?? 0,
      modes: { ...poi.modes },
      enabled: true,
    };
  });
}
