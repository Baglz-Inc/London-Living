import type { FactorId } from "../city/schema";
import type { Poi } from "./types";
import { DEFAULT_MODES, FACTOR_ORDER } from "./types";

export interface Preset {
  id: string;
  name: string;
  summary: string;
  factorOrder: FactorId[];
  factorOff?: FactorId[];
  flatSize?: "room" | "oneBed" | "twoBed" | "threeBed" | "fourBed";
  pois?: Array<Omit<Poi, "id">>;
}

export const PRESETS: Preset[] = [
  {
    id: "ally-pally",
    name: "London Bridge + Ally Pally",
    summary: "Work at London Bridge, hockey at Alexandra Palace, Paddington, and climbing at Westway.",
    factorOrder: [
      "proximity",
      "affordability",
      "grocery",
      "safety",
      "transit",
      "wellbeing",
      "green",
    ],
    flatSize: "twoBed",
    pois: [
      {
        name: "Work",
        lat: 51.505721,
        lon: -0.088873,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 15,
        modes: { ...DEFAULT_MODES },
      },
      {
        name: "Hockey",
        lat: 51.597924,
        lon: -0.120235,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 45,
        modes: { transit: true, walk: true, cycle: false },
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
      {
        // Westway Climbing Centre, 1 Crowthorne Road, W10 6RP
        name: "Climbing",
        lat: 51.515408,
        lon: -0.220747,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 60,
        modes: { ...DEFAULT_MODES },
      },
    ],
  },
  {
    id: "balanced",
    name: "Balanced",
    summary: "Keep commute, rent, and the other factors in a steady order.",
    factorOrder: [...FACTOR_ORDER],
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
    flatSize: "oneBed",
  },
  {
    id: "safety",
    name: "Safety and wellbeing",
    summary: "Put safety and wellbeing first.",
    factorOrder: [
      "safety",
      "wellbeing",
      "green",
      "proximity",
      "affordability",
      "grocery",
      "transit",
    ],
  },
];
