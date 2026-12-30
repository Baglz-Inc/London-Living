import type { GroceryBundle, GroceryStore } from "../city/grocerySchema";
import { haversineKm } from "./geo";

export interface NearbyStore {
  store: GroceryStore;
  metres: number;
  walkMin: number;
  ring: "400 m" | "800 m" | "1.2 km";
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

const LONDON = "Europe/London";

export function londonParts(now = new Date()): {
  weekday: number;
  minutes: number;
} {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const weekdayName = parts.find((part) => part.type === "weekday")?.value ?? "Mon";
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekdayName);
  return { weekday: weekday < 0 ? 0 : weekday, minutes: hour * 60 + minute };
}

function closeMinute(open: number, close: number): number {
  if (close === 0 && open > 0) return 24 * 60;
  if (close < open) return close + 24 * 60;
  return close;
}

export function todayHours(store: GroceryStore, now = new Date()): string {
  const day = store.week[londonParts(now).weekday];
  if (store.open24h) return "Open 24 hours";
  if (!day || day.closed) return "Closed today";
  return day.label;
}

export interface HourSegment {
  start: number;
  end: number;
}

export function todayOpenSegments(store: GroceryStore, now = new Date()): HourSegment[] {
  if (store.open24h) return [{ start: 0, end: 24 * 60 }];
  const { weekday } = londonParts(now);
  const segments: HourSegment[] = [];
  const yesterday = store.week[(weekday + 6) % 7];
  if (yesterday && !yesterday.closed && yesterday.open != null && yesterday.close != null) {
    const end = closeMinute(yesterday.open, yesterday.close);
    if (end > 24 * 60) segments.push({ start: 0, end: Math.min(24 * 60, end - 24 * 60) });
  }
  const today = store.week[weekday];
  if (today && !today.closed && today.open != null && today.close != null) {
    const end = closeMinute(today.open, today.close);
    segments.push({ start: today.open, end: Math.min(24 * 60, end) });
  }
  return segments.filter((segment) => segment.end > segment.start);
}

export type CloseBand = "h24" | "midnight" | "late11" | "late10" | "early" | "closed";

export const CLOSE_COLOURS: Record<CloseBand, string> = {
  h24: "#14532d",
  midnight: "#16a34a",
  late11: "#84cc16",
  late10: "#f59e0b",
  early: "#dc2626",
  closed: "#94a3b8",
};

export function todayCloseMinutes(store: GroceryStore, now = new Date()): number | null {
  if (store.open24h) return 24 * 60;
  const day = store.week[londonParts(now).weekday];
  if (!day || day.closed || day.close == null) return null;
  return day.close;
}

export function closeBand(store: GroceryStore, now = new Date()): CloseBand {
  if (store.open24h) return "h24";
  const day = store.week[londonParts(now).weekday];
  if (!day || day.closed || day.close == null || day.open == null) return "closed";
  if (day.close > 24 * 60 || day.close < day.open) return "midnight";
  if (day.close >= 23 * 60) return "late11";
  if (day.close >= 22 * 60) return "late10";
  return "early";
}

export function closeTimeLabel(store: GroceryStore, now = new Date()): string {
  if (store.open24h) return "Open 24 hours";
  const close = todayCloseMinutes(store, now);
  if (close == null) return "Closed today";
  const minutes = close % (24 * 60);
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const stamp = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return close > 24 * 60 || close < (store.week[londonParts(now).weekday]?.open ?? 0)
    ? `Closes ${stamp} after midnight`
    : `Closes ${stamp}`;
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
