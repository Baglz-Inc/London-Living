import type { CityBundle, FactorId, StationRecord } from "../city/schema";
import type { AppState, Poi, PoiModes } from "./types";
import { DEFAULT_MODES, FACTOR_ORDER, PREVIOUS_DEFAULT_FACTOR_ORDER, STATE_VERSION } from "./types";
import { rocWeights } from "../scoring/priority";
import { PRESETS, resolvePresetPois } from "./presets";

function uid(): string {
  return Math.random().toString(36).slice(2, 9);
}

function isFactorId(value: string): value is FactorId {
  return (FACTOR_ORDER as string[]).includes(value);
}

function normaliseOrder(raw: string[] | null, fallback: FactorId[]): FactorId[] {
  const seen = new Set<FactorId>();
  const order: FactorId[] = [];
  for (const item of raw ?? []) {
    if (isFactorId(item) && !seen.has(item)) {
      seen.add(item);
      order.push(item);
    }
  }
  for (const item of fallback) {
    if (!seen.has(item)) order.push(item);
  }
  return order;
}

const KINGS_CROSS_FALLBACK = { lat: 51.53156, lon: -0.12503 };

function kingsCrossState(
  stations: Array<Pick<StationRecord, "name" | "lat" | "lon">> = [],
): AppState {
  const station = stations.find((item) => item.name === "King's Cross St Pancras");
  const lat = station?.lat ?? KINGS_CROSS_FALLBACK.lat;
  const lon = station?.lon ?? KINGS_CROSS_FALLBACK.lon;
  return {
    flatSize: "threeBed",
    maxRent: null,
    maxPerBed: 1200,
    factorOrder: [...FACTOR_ORDER],
    factorOff: [],
    pois: [
      {
        id: "default-work",
        name: "Work",
        lat,
        lon,
        weight: 1,
        maxDistanceKm: null,
        maxTravelMin: 20,
        modes: { ...DEFAULT_MODES },
        enabled: true,
      },
    ],
    selectedId: null,
    compareIds: [],
    presetId: null,
    view: "stations",
    constraintMode: "minutes",
    showBoundaries: true,
    showStationDots: true,
    showGroceries: false,
    strictRent: false,
    largeWalkMin: null,
    lateWalkMin: null,
    sortMode: "score",
    dimension: "2d",
  };
}

export function starterState(
  _city: CityBundle,
  stations: Array<Pick<StationRecord, "name" | "lat" | "lon">> = [],
): AppState {
  const nurse = PRESETS.find((item) => item.id === "nurse-st-thomas");
  if (!nurse?.pois?.length) return kingsCrossState(stations);
  return {
    flatSize: nurse.flatSize ?? "threeBed",
    maxRent: null,
    maxPerBed: nurse.maxPerBed ?? 1100,
    factorOrder: [...nurse.factorOrder],
    factorOff: [...(nurse.factorOff ?? [])],
    pois: resolvePresetPois(nurse, stations),
    selectedId: null,
    compareIds: [],
    presetId: nurse.id,
    view: "stations",
    constraintMode: "minutes",
    showBoundaries: true,
    showStationDots: true,
    showGroceries: false,
    strictRent: false,
    largeWalkMin: nurse.largeWalkMin ?? null,
    lateWalkMin: nurse.lateWalkMin ?? null,
    sortMode: "score",
    dimension: "2d",
  };
}

function encodeName(name: string): string {
  return name.replaceAll("%", "%25").replaceAll("~", "%7E").replaceAll("|", "%7C");
}

function decodeName(name: string): string {
  return name.replaceAll("%7C", "|").replaceAll("%7E", "~").replaceAll("%25", "%");
}

function encodeModes(modes: PoiModes): string {
  return `${modes.transit ? "t" : ""}${modes.walk ? "w" : ""}${modes.cycle ? "c" : ""}`;
}

function decodeModes(raw: string | undefined): PoiModes {
  if (!raw) return { ...DEFAULT_MODES };
  return {
    transit: raw.includes("t"),
    walk: raw.includes("w"),
    cycle: raw.includes("c"),
  };
}

function encodePoi(poi: Poi): string {
  const km = poi.maxDistanceKm == null ? "" : String(poi.maxDistanceKm);
  const mins = poi.maxTravelMin == null ? "" : String(poi.maxTravelMin);
  return [
    encodeName(poi.name),
    poi.lat.toFixed(5),
    poi.lon.toFixed(5),
    poi.weight,
    km,
    mins,
    encodeModes(poi.modes),
    poi.enabled === false ? "0" : "1",
  ].join("~");
}

function decodePoi(raw: string): Poi | null {
  const parts = raw.split("~");
  if (parts.length < 4) return null;
  const lat = Number(parts[1]);
  const lon = Number(parts[2]);
  const weight = Number(parts[3]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(weight)) {
    return null;
  }
  const km = parts[4] ? Number(parts[4]) : null;
  const mins = parts[5] ? Number(parts[5]) : null;
  return {
    id: uid(),
    name: decodeName(parts[0] || "Pin"),
    lat,
    lon,
    weight,
    maxDistanceKm: km != null && Number.isFinite(km) ? km : null,
    maxTravelMin: mins != null && Number.isFinite(mins) ? mins : null,
    modes: decodeModes(parts[6]),
    enabled: parts[7] !== "0",
  };
}

export function poiIsOn(poi: Poi): boolean {
  return poi.enabled !== false;
}

export function withPoiWeights(pois: Poi[]): Poi[] {
  const enabled = pois.filter(poiIsOn);
  const weights = rocWeights(enabled.length);
  let cursor = 0;
  return pois.map((poi) => {
    if (!poiIsOn(poi)) return { ...poi, enabled: false, weight: 0 };
    const weight = weights[cursor] ?? 0;
    cursor += 1;
    return { ...poi, enabled: true, weight };
  });
}

export function activePois(pois: Poi[]): Poi[] {
  return withPoiWeights(pois).filter(poiIsOn);
}

export function readState(
  city: CityBundle,
  stations: Array<Pick<StationRecord, "name" | "lat" | "lon">> = [],
): AppState {
  const params = new URLSearchParams(window.location.search);
  if (![...params.keys()].length) return starterState(city, stations);
  const fallback = kingsCrossState(stations);

  const pois = withPoiWeights(
    (params.get("pois") || "")
      .split("|")
      .map(decodePoi)
      .filter((poi): poi is Poi => poi != null),
  );

  const flat = params.get("flat");
  const maxPerBedRaw = params.get("bed");
  const selected = params.get("area");
  const compare = (params.get("cmp") || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 3);
  const view = params.get("view");
  const constraint = params.get("limit");
  const sort = params.get("sort");
  const largeRaw = params.get("grocLarge");
  const lateRaw = params.get("grocLate");
  const rawOrder = (params.get("factors") || "").split(",").filter(Boolean);
  let order = normaliseOrder(rawOrder, fallback.factorOrder);
  const oldDefault =
    rawOrder.length === PREVIOUS_DEFAULT_FACTOR_ORDER.length &&
    rawOrder.every((item, index) => item === PREVIOUS_DEFAULT_FACTOR_ORDER[index]);
  if (params.get("sv") !== STATE_VERSION && oldDefault) {
    order = [...fallback.factorOrder];
  }
  const off = (params.get("off") || "")
    .split(",")
    .filter(isFactorId);

  return {
    flatSize:
      flat === "room" ||
      flat === "oneBed" ||
      flat === "twoBed" ||
      flat === "threeBed" ||
      flat === "fourBed"
        ? flat
        : fallback.flatSize,
    maxRent: null,
    maxPerBed:
      maxPerBedRaw && Number.isFinite(Number(maxPerBedRaw))
        ? Number(maxPerBedRaw)
        : null,
    factorOrder: order,
    factorOff: off,
    pois: pois.length ? pois : fallback.pois,
    selectedId: selected,
    compareIds: compare,
    presetId: params.get("preset"),
    view: view === "boroughs" || view === "postcodes" ? view : "stations",
    constraintMode: constraint === "km" ? "km" : "minutes",
    showBoundaries: true,
    showStationDots: params.get("dots") !== "0",
    showGroceries: false,
    strictRent: params.get("strict") === "1",
    largeWalkMin:
      largeRaw && Number.isFinite(Number(largeRaw)) ? Number(largeRaw) : null,
    lateWalkMin: lateRaw && Number.isFinite(Number(lateRaw)) ? Number(lateRaw) : null,
    sortMode: sort === "rentPerBed" ? "rentPerBed" : "score",
    dimension: params.get("dim") === "3d" ? "3d" : "2d",
  };
}

export function writeState(state: AppState): void {
  const params = new URLSearchParams();
  params.set("sv", STATE_VERSION);
  params.set("flat", state.flatSize);
  if (state.maxPerBed != null) params.set("bed", String(state.maxPerBed));
  params.set("factors", state.factorOrder.join(","));
  if (state.factorOff.length) params.set("off", state.factorOff.join(","));
  params.set("pois", state.pois.map(encodePoi).join("|"));
  if (state.selectedId) params.set("area", state.selectedId);
  if (state.compareIds.length) params.set("cmp", state.compareIds.join(","));
  if (state.presetId) params.set("preset", state.presetId);
  params.set("view", state.view);
  params.set("limit", state.constraintMode);
  params.set("sort", state.sortMode);
  if (!state.showStationDots) params.set("dots", "0");
  if (state.strictRent) params.set("strict", "1");
  if (state.largeWalkMin != null) params.set("grocLarge", String(state.largeWalkMin));
  if (state.lateWalkMin != null) params.set("grocLate", String(state.lateWalkMin));
  params.set("dim", state.dimension);
  const next = `${window.location.pathname}?${params.toString()}`;
  window.history.replaceState(null, "", next);
}

export function newPoiId(): string {
  return uid();
}
