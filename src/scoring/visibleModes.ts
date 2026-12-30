import type { Poi, TravelMode } from "../state/types";
import type { Journey } from "./travel";
import type { StreetRoute } from "./streetRoute";

export function displayedMinutes(
  mode: TravelMode,
  journey: Journey,
  street: StreetRoute | undefined,
): number | null {
  const row = journey.modes.find((item) => item.mode === mode);
  if (!row) return null;
  if ((mode === "walk" || mode === "cycle") && street) return street.minutes;
  return row.minutes;
}

export function visibleModes(
  poi: Poi,
  journey: Journey,
  streetRoutes: Record<string, StreetRoute>,
  fastestOnly = false,
): TravelMode[] {
  const candidates = journey.modes
    .map((mode) => {
      const street =
        mode.mode === "walk"
          ? streetRoutes[`${poi.id}:walk`]
          : mode.mode === "cycle"
            ? streetRoutes[`${poi.id}:cycle`]
            : undefined;
      const minutes = displayedMinutes(mode.mode, journey, street);
      return minutes == null ? null : { mode: mode.mode, minutes };
    })
    .filter((item): item is { mode: TravelMode; minutes: number } => item != null);

  const limit = poi.maxTravelMin;
  const allowed =
    limit != null ? candidates.filter((item) => Math.round(item.minutes) <= limit) : candidates;
  if (!allowed.length) return [];
  // The overview shows one route per place. A single place shows every option.
  if (fastestOnly) {
    return [allowed.slice().sort((a, b) => a.minutes - b.minutes)[0].mode];
  }
  return allowed.map((item) => item.mode);
}

export function straightMinutes(km: number, mode: "walk" | "cycle"): number {
  const speed = mode === "cycle" ? 15.5 : 4.8;
  return ((km * 1.25) / speed) * 60;
}

export function clearlyOverLimit(poi: Poi, mode: "walk" | "cycle", straightKm: number): boolean {
  if (poi.maxTravelMin == null) return false;
  // Straight-line time is a lower bound. If even that time is over the limit,
  // the street route cannot be within the limit.
  const speed = mode === "cycle" ? 15.5 : 4.8;
  const lowerBound = (straightKm / speed) * 60;
  return Math.round(lowerBound) > poi.maxTravelMin;
}
