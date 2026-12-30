import type { GroceryBundle, GroceryStore } from "../city/grocerySchema";
import { haversineKm } from "./geo";

export interface NearbyStore {
  store: GroceryStore;
  metres: number;
  walkMin: number;
  ring: "400 m" | "800 m";
}

export interface GrocerySummary {
  index: number;
  largeWalkMin: number | null;
  discounterWalkMin: number | null;
  lateWalkMin: number | null;
  storeCount: number;
  fasciaCount: number;
  largeScore: number;
  discounterScore: number;
  varietyScore: number;
  lateScore: number;
  stores: NearbyStore[];
}

export function walkMinutes(metres: number, kmh = 4.8, routeFactor = 1.25): number {
  return ((metres / 1000) * routeFactor * 60) / kmh;
}

function decay(minutes: number | null, scale: number): number {
  if (minutes == null) return 0;
  return 1 / (1 + minutes / scale);
}

export function todayHours(store: GroceryStore, now = new Date()): string {
  const mondayIndex = (now.getDay() + 6) % 7;
  const day = store.week[mondayIndex];
  if (!day || day.closed) return "Closed today";
  return day.label;
}

export function summariseGroceries(
  lon: number,
  lat: number,
  bundle: GroceryBundle,
): GrocerySummary {
  const nearLimit = bundle.walk.farMetres;
  const searchLimit = 1600;
  const nearby: NearbyStore[] = [];
  let nearestLarge: number | null = null;
  let nearestDiscount: number | null = null;
  let nearestLate: number | null = null;

  for (const store of bundle.stores) {
    const metres = haversineKm(lon, lat, store.lon, store.lat) * 1000;
    if (metres > searchLimit) continue;
    const walkMin = walkMinutes(metres, bundle.walk.kmh, bundle.walk.routeFactor);
    if (store.sizeClass === "large" && (nearestLarge == null || walkMin < nearestLarge)) {
      nearestLarge = walkMin;
    }
    if (store.discounter && (nearestDiscount == null || walkMin < nearestDiscount)) {
      nearestDiscount = walkMin;
    }
    if (store.lateNight && (nearestLate == null || walkMin < nearestLate)) {
      nearestLate = walkMin;
    }
    if (metres <= nearLimit) {
      nearby.push({
        store,
        metres,
        walkMin,
        ring: metres <= bundle.walk.nearMetres ? "400 m" : "800 m",
      });
    }
  }

  nearby.sort((a, b) => a.metres - b.metres);
  const fasciaCount = new Set(nearby.map((item) => item.store.fascia)).size;
  const largeScore = decay(nearestLarge, 8);
  const discounterScore = decay(nearestDiscount, 10);
  const varietyScore = Math.min(1, fasciaCount / 6) * 0.7 + Math.min(1, nearby.length / 8) * 0.3;
  const lateScore = decay(nearestLate, 10);
  const index =
    Math.round(
      (0.45 * largeScore + 0.2 * discounterScore + 0.15 * varietyScore + 0.2 * lateScore) * 1000,
    ) / 10;

  return {
    index,
    largeWalkMin: nearestLarge,
    discounterWalkMin: nearestDiscount,
    lateWalkMin: nearestLate,
    storeCount: nearby.length,
    fasciaCount,
    largeScore,
    discounterScore,
    varietyScore,
    lateScore,
    stores: nearby,
  };
}
