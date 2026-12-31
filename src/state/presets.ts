import type { FactorId, HomeSize, StationRecord } from "../city/schema";
import type { Poi } from "./types";
import { rocWeights } from "../scoring/priority";
import { DEFAULT_MODES, FACTOR_ORDER } from "./types";

export interface Preset {
  id: string;
  name: string;
  icon: string;
  summary: string;
  factorOrder: FactorId[];
  factorOff?: FactorId[];
  flatSize?: HomeSize;
  maxRent?: number | null;
  maxPerBed?: number | null;
  largeWalkMin?: number | null;
  lateWalkMin?: number | null;
  pois?: Array<Omit<Poi, "id" | "enabled"> & { enabled?: boolean; stationName?: string }>;
}

export const PRESETS: Preset[] = [
  {
    id: "generic-kings-cross",
    name: "Generic · Work @ King's Cross",
    icon: "🚉",
    summary: "One work trip, a 3-bed share, and a £1,200 rent cap.",
    factorOrder: [...FACTOR_ORDER],
    factorOff: [],
    flatSize: "threeBed",
    maxRent: null,
    maxPerBed: 1200,
    largeWalkMin: null,
    lateWalkMin: null,
    pois: [
      {
        name: "Work",
        stationName: "King's Cross St Pancras",
        lat: 51.53156,
        lon: -0.12503,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 20,
        modes: { ...DEFAULT_MODES },
      },
    ],
  },
  {
    id: "engineer-kings-cross",
    name: "Software engineer @ King's Cross",
    icon: "💻",
    summary: "Rides to King's Cross, then climbs at the Castle after work.",
    factorOrder: [
      "proximity",
      "affordability",
      "grocery",
      "green",
      "wellbeing",
      "safety",
      "transit",
    ],
    factorOff: [],
    flatSize: "threeBed",
    maxRent: null,
    maxPerBed: 1300,
    largeWalkMin: null,
    lateWalkMin: null,
    pois: [
      {
        name: "Work",
        stationName: "King's Cross St Pancras",
        lat: 51.53156,
        lon: -0.12503,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 30,
        modes: { ...DEFAULT_MODES },
      },
      {
        name: "Climbing",
        lat: 51.56531,
        lon: -0.09256,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 40,
        modes: { ...DEFAULT_MODES },
      },
    ],
  },
  {
    id: "banker-city",
    name: "Banker @ the City",
    icon: "🏦",
    summary: "Works at Bank, rows from Putney, and puts commute and safety first.",
    factorOrder: [
      "proximity",
      "safety",
      "affordability",
      "transit",
      "grocery",
      "wellbeing",
      "green",
    ],
    factorOff: [],
    flatSize: "twoBed",
    maxRent: null,
    maxPerBed: 2000,
    largeWalkMin: null,
    lateWalkMin: null,
    pois: [
      {
        name: "Work",
        stationName: "Bank",
        lat: 51.51333,
        lon: -0.0888,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 30,
        modes: { ...DEFAULT_MODES },
      },
      {
        name: "Rowing",
        lat: 51.46875,
        lon: -0.21944,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 50,
        modes: { transit: true, walk: true, cycle: true },
      },
    ],
  },
  {
    id: "climber-rider-kings-cross",
    name: "Climber and rider @ King's Cross",
    icon: "🧗",
    summary: "Works at King's Cross, climbs at the Castle, and rides from Paddington.",
    factorOrder: [
      "proximity",
      "affordability",
      "green",
      "grocery",
      "wellbeing",
      "safety",
      "transit",
    ],
    factorOff: [],
    flatSize: "threeBed",
    maxRent: null,
    maxPerBed: 1300,
    largeWalkMin: null,
    lateWalkMin: null,
    pois: [
      {
        name: "Work",
        stationName: "King's Cross St Pancras",
        lat: 51.53156,
        lon: -0.12503,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 30,
        modes: { ...DEFAULT_MODES },
      },
      {
        name: "Climbing",
        lat: 51.56531,
        lon: -0.09256,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 40,
        modes: { ...DEFAULT_MODES },
      },
      {
        name: "Biking",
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
    id: "nurse-st-thomas",
    name: "Nurse @ St Thomas'",
    icon: "🩺",
    summary: "Night shifts at St Thomas', with groceries and a late shop first.",
    factorOrder: [
      "grocery",
      "proximity",
      "safety",
      "affordability",
      "transit",
      "wellbeing",
      "green",
    ],
    factorOff: [],
    flatSize: "twoBed",
    maxRent: null,
    maxPerBed: 1400,
    largeWalkMin: null,
    lateWalkMin: 15,
    pois: [
      {
        name: "Work",
        lat: 51.4991,
        lon: -0.11891,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 30,
        modes: { ...DEFAULT_MODES },
      },
    ],
  },
  {
    id: "ally-pally",
    name: "Liam's setup",
    icon: "📌",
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
];

export function resolvePresetPois(
  preset: Preset,
  stations: Array<Pick<StationRecord, "name" | "lat" | "lon">> = [],
): Poi[] {
  if (!preset.pois) return [];
  const weights = rocWeights(preset.pois.length);
  return preset.pois.map((poi, index) => {
    const station = poi.stationName
      ? stations.find((item) => item.name === poi.stationName)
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
