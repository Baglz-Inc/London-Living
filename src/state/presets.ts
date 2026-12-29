import type { Poi, Weights } from "./types";
import { DEFAULT_MODES } from "./types";

export interface Preset {
  id: string;
  name: string;
  summary: string;
  weights: Weights;
  flatSize?: "room" | "oneBed" | "twoBed" | "threeBed" | "fourBed";
  pois?: Array<Omit<Poi, "id">>;
}

export const PRESETS: Preset[] = [
  {
    id: "ally-pally",
    name: "London Bridge + Ally Pally",
    summary: "Work at London Bridge, hockey at Alexandra Palace, and Paddington.",
    weights: {
      proximity: 30,
      affordability: 20,
      wellbeing: 10,
      safety: 15,
      green: 10,
      transit: 15,
    },
    flatSize: "oneBed",
    pois: [
      {
        name: "Work",
        lat: 51.505721,
        lon: -0.088873,
        weight: 1.4,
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
    ],
  },
  {
    id: "balanced",
    name: "Balanced",
    summary: "Give each factor a similar weight.",
    weights: {
      proximity: 20,
      affordability: 20,
      wellbeing: 15,
      safety: 15,
      green: 15,
      transit: 15,
    },
  },
  {
    id: "budget",
    name: "Budget commuter",
    summary: "Favour lower rent per bed and short trips to your pins.",
    weights: {
      proximity: 35,
      affordability: 40,
      wellbeing: 5,
      safety: 5,
      green: 5,
      transit: 10,
    },
    flatSize: "oneBed",
  },
  {
    id: "safety",
    name: "Safety and wellbeing",
    summary: "Favour safer places, higher wellbeing, and green cover.",
    weights: {
      proximity: 15,
      affordability: 10,
      wellbeing: 30,
      safety: 30,
      green: 10,
      transit: 5,
    },
  },
];
