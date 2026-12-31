import type {
  AreaRecord,
  BoroughGeometry,
  FactorId,
  HomeSize,
  StationRecord,
} from "../city/schema";
import type { ConstraintMode, Poi, Weights } from "../state/types";
import { HOME_BEDS } from "../state/types";
import { haversineKm, minDistanceToGeometryKm } from "./geo";
import type { GrocerySummary } from "./grocery";
import type { GraphIndex, Journey, SearchResult } from "./travel";
import { journeyFromPoint, searchFromPoi } from "./travel";

export interface FactorScore {
  id: FactorId;
  raw: number | null;
  normalised: number | null;
  weight: number;
}

export interface PoiJourney {
  poiId: string;
  name: string;
  journey: Journey;
  edgeKm: number;
}

export interface AreaScore {
  kind: "borough" | "station";
  id: string;
  name: string;
  area: AreaRecord;
  station: StationRecord | null;
  score: number;
  excluded: boolean;
  exclusionReasons: string[];
  pareto: boolean;
  factors: FactorScore[];
  poiJourneys: PoiJourney[];
  rentMonthly: number | null;
  rentPerBed: number | null;
  rentPerBedLow: number | null;
  rentPerBedHigh: number | null;
  rentConfidence: "High" | "Medium" | "Low" | null;
  rentLabel: string;
  grocery: GrocerySummary | null;
}

export interface GroceryLimits {
  largeWalkMin: number | null;
  lateWalkMin: number | null;
}

const DECAY_MIN = 20;

function minMax(values: number[], invert: boolean): (value: number) => number {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return (value: number) => {
    if (max === min) return 1;
    const unit = (value - min) / (max - min);
    return invert ? 1 - unit : unit;
  };
}

function mean(values: number[]): number | null {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function proximityRaw(journeys: PoiJourney[], pois: Poi[]): number | null {
  const active = pois.filter((poi) => poi.weight > 0);
  if (!active.length) return null;
  let weighted = 0;
  let total = 0;
  for (const poi of active) {
    const row = journeys.find((item) => item.poiId === poi.id);
    if (!row?.journey.best) continue;
    const decay = 1 / (1 + row.journey.best.minutes / DECAY_MIN);
    weighted += decay * poi.weight;
    total += poi.weight;
  }
  return total === 0 ? null : weighted / total;
}

function wellbeingRaw(
  area: AreaRecord,
  norms: {
    happiness: (value: number) => number;
    lifeSatisfaction: (value: number) => number;
    worthwhile: (value: number) => number;
    anxiety: (value: number) => number;
  },
): number | null {
  const parts: number[] = [];
  if (area.wellbeing.happiness != null) parts.push(norms.happiness(area.wellbeing.happiness));
  if (area.wellbeing.lifeSatisfaction != null) {
    parts.push(norms.lifeSatisfaction(area.wellbeing.lifeSatisfaction));
  }
  if (area.wellbeing.worthwhile != null) {
    parts.push(norms.worthwhile(area.wellbeing.worthwhile));
  }
  if (area.wellbeing.anxiety != null) parts.push(norms.anxiety(area.wellbeing.anxiety));
  return mean(parts);
}

function compoundScore(factors: FactorScore[]): number {
  const usable = factors.filter((factor) => factor.weight > 0);
  const weightSum = usable.reduce((sum, factor) => sum + factor.weight, 0);
  if (weightSum === 0) return 0;
  const compound =
    usable.reduce(
      (sum, factor) => sum + (factor.normalised ?? 0.5) * factor.weight,
      0,
    ) / weightSum;
  return Math.round(compound * 1000) / 10;
}

// An area passes the rent cap when its lower quartile is within budget.
// The typical estimate is the fallback when no quartile exists, and
// also lets an area pass when it is already under the cap.
function budgetRent(typical: number | null, lowerQuartile: number | null | undefined): number | null {
  if (lowerQuartile == null) return typical;
  return typical == null ? lowerQuartile : Math.min(typical, lowerQuartile);
}

const STRICT_LISTING_MIN = 4;

function listingCountReason(count: number, area: string): string | null {
  if (count >= STRICT_LISTING_MIN) return null;
  const noun = count === 1 ? "listing" : "listings";
  return `Only ${count} ${noun} ${area} (rent needs 4).`;
}

function applyLimits(
  pois: Poi[],
  journeys: PoiJourney[],
  constraintMode: ConstraintMode,
  rentMonthly: number | null,
  rentPerBed: number | null,
  maxRent: number | null,
  maxPerBed: number | null,
  grocery: GrocerySummary | null,
  groceryLimits: GroceryLimits,
): string[] {
  const reasons: string[] = [];
  if (maxRent != null && rentMonthly != null && rentMonthly > maxRent) {
    reasons.push(
      `Lower-end monthly rent is £${Math.round(rentMonthly)} and is above the £${Math.round(maxRent)} cap.`,
    );
  }
  if (maxPerBed != null && rentPerBed != null && rentPerBed > maxPerBed) {
    reasons.push(
      `Lower-end rent per bed is £${Math.round(rentPerBed)} and is above the £${Math.round(maxPerBed)} cap.`,
    );
  }
  for (const poi of pois) {
    const row = journeys.find((item) => item.poiId === poi.id);
    if (!row) continue;
    if (constraintMode === "minutes" && poi.maxTravelMin != null) {
      const minutes = row.journey.best?.minutes;
      if (minutes == null || Math.round(minutes) > poi.maxTravelMin) {
        reasons.push(
          `${poi.name} is more than ${poi.maxTravelMin} min by the allowed modes.`,
        );
      }
    }
    if (constraintMode === "km" && poi.maxDistanceKm != null && row.edgeKm > poi.maxDistanceKm) {
      reasons.push(`${poi.name} is more than ${poi.maxDistanceKm} km from this place.`);
    }
  }
  if (groceryLimits.largeWalkMin != null) {
    const walk = grocery?.largeWalkMin;
    if (walk == null || Math.round(walk) > groceryLimits.largeWalkMin) {
      reasons.push(
        `No large supermarket is within a ${groceryLimits.largeWalkMin} min walk.`,
      );
    }
  }
  if (groceryLimits.lateWalkMin != null) {
    const walk = grocery?.lateWalkMin;
    if (walk == null || Math.round(walk) > groceryLimits.lateWalkMin) {
      reasons.push(
        `No store open until midnight or later is within a ${groceryLimits.lateWalkMin} min walk.`,
      );
    }
  }
  return reasons;
}

function markPareto(rows: AreaScore[]): void {
  const eligible = rows.filter((row) => !row.excluded);
  for (const candidate of eligible) {
    const candidateValues = candidate.factors
      .filter((factor) => factor.weight > 0)
      .map((factor) => factor.normalised ?? 0.5);
    if (!candidateValues.length) continue;
    const dominated = eligible.some((other) => {
      if (other.id === candidate.id) return false;
      const otherValues = other.factors
        .filter((factor) => factor.weight > 0)
        .map((factor) => factor.normalised ?? 0.5);
      if (otherValues.length !== candidateValues.length) return false;
      const betterOrEqual = otherValues.every(
        (value, index) => value >= candidateValues[index] - 1e-9,
      );
      const strictlyBetter = otherValues.some(
        (value, index) => value > candidateValues[index] + 1e-9,
      );
      return betterOrEqual && strictlyBetter;
    });
    candidate.pareto = !dominated;
  }
}

function sortRows(rows: AreaScore[], sortMode: "score" | "rentPerBed"): AreaScore[] {
  return rows.sort((a, b) => {
    if (a.excluded !== b.excluded) return a.excluded ? 1 : -1;
    if (sortMode === "rentPerBed") {
      const left = a.rentPerBed ?? Number.POSITIVE_INFINITY;
      const right = b.rentPerBed ?? Number.POSITIVE_INFINITY;
      if (left !== right) return left - right;
    }
    return b.score - a.score;
  });
}

function buildNorms(areas: AreaRecord[]) {
  const happiness = areas
    .map((area) => area.wellbeing.happiness)
    .filter((value): value is number => value != null);
  const life = areas
    .map((area) => area.wellbeing.lifeSatisfaction)
    .filter((value): value is number => value != null);
  const worthwhile = areas
    .map((area) => area.wellbeing.worthwhile)
    .filter((value): value is number => value != null);
  const anxiety = areas
    .map((area) => area.wellbeing.anxiety)
    .filter((value): value is number => value != null);
  if (!happiness.length || !life.length || !worthwhile.length || !anxiety.length) {
    return null;
  }
  return {
    happiness: minMax(happiness, false),
    lifeSatisfaction: minMax(life, false),
    worthwhile: minMax(worthwhile, false),
    anxiety: minMax(anxiety, true),
  };
}

export function scoreAreas(
  areas: AreaRecord[],
  geometry: BoroughGeometry,
  pois: Poi[],
  weights: Weights,
  flatSize: HomeSize,
  maxRent: number | null,
  maxPerBed: number | null,
  constraintMode: ConstraintMode,
  graph: GraphIndex,
  sortMode: "score" | "rentPerBed",
  groceryById: Map<string, GrocerySummary>,
  groceryLimits: GroceryLimits,
  searches?: SearchResult[],
): AreaScore[] {
  const geometryById = new Map(
    geometry.features.map((feature) => [feature.properties.id, feature.geometry]),
  );
  const resolvedSearches = searches ?? pois.map((poi) => searchFromPoi(poi, graph));
  const beds = HOME_BEDS[flatSize];
  const rents = areas
    .filter((area) => (area.listingRent?.[flatSize]?.listingCount ?? 0) >= STRICT_LISTING_MIN)
    .map((area) => area.listingRent?.[flatSize]?.perBed)
    .filter((value): value is number => value != null);
  const crimeRates = areas.map((area) => area.crime.ratePer1000);
  const green = areas.map((area) => area.greenCoverPct);
  const transit = areas.map((area) => area.ptal.averageIndex);
  const rentNorm = rents.length ? minMax(rents, true) : null;
  const safetyNorm = minMax(crimeRates, true);
  const greenNorm = minMax(green, false);
  const transitNorm = minMax(transit, false);
  const wellbeingNorms = buildNorms(areas);

  const scored = areas.map((area) => {
    const shape = geometryById.get(area.id);
    const poiJourneys = pois.map((poi, index) => ({
      poiId: poi.id,
      name: poi.name,
      journey: journeyFromPoint(
        { lon: area.centroid[0], lat: area.centroid[1], accessMinutes: 0 },
        poi,
        graph,
        resolvedSearches[index],
      ),
      edgeKm: shape
        ? minDistanceToGeometryKm(poi.lon, poi.lat, shape)
        : haversineKm(area.centroid[0], area.centroid[1], poi.lon, poi.lat),
    }));
    const listing = area.listingRent?.[flatSize];
    const rentMonthly = listing?.monthly ?? null;
    const rentPerBed = listing?.perBed ?? null;
    const grocery = groceryById.get(area.id) ?? null;
    const exclusionReasons = applyLimits(
      pois,
      poiJourneys,
      constraintMode,
      budgetRent(
        rentMonthly,
        listing?.perBedQ1 != null ? listing.perBedQ1 * (listing.bedsDivisor || beds) : null,
      ),
      budgetRent(rentPerBed, listing?.perBedQ1),
      maxRent,
      maxPerBed,
      grocery,
      groceryLimits,
    );
    const thinSample = listingCountReason(listing?.listingCount ?? 0, "inside this borough");
    if (thinSample) exclusionReasons.unshift(thinSample);
    const proximity = proximityRaw(poiJourneys, pois);
    const wellbeing = wellbeingNorms ? wellbeingRaw(area, wellbeingNorms) : null;
    const factors: FactorScore[] = [
      { id: "proximity", raw: proximity, normalised: proximity, weight: weights.proximity },
      {
        id: "affordability",
        raw: rentPerBed,
        normalised: rentPerBed != null && rentNorm ? rentNorm(rentPerBed) : null,
        weight: weights.affordability,
      },
      { id: "wellbeing", raw: wellbeing, normalised: wellbeing, weight: weights.wellbeing },
      {
        id: "safety",
        raw: area.crime.ratePer1000,
        normalised: safetyNorm(area.crime.ratePer1000),
        weight: weights.safety,
      },
      {
        id: "green",
        raw: area.greenCoverPct,
        normalised: greenNorm(area.greenCoverPct),
        weight: weights.green,
      },
      {
        id: "transit",
        raw: area.ptal.averageIndex,
        normalised: transitNorm(area.ptal.averageIndex),
        weight: weights.transit,
      },
      {
        id: "grocery",
        raw: grocery?.index ?? null,
        normalised: grocery ? grocery.index / 100 : null,
        weight: weights.grocery,
      },
    ];
    return {
      kind: "borough" as const,
      id: area.id,
      name: area.name,
      area,
      station: null,
      score: compoundScore(factors),
      excluded: exclusionReasons.length > 0,
      exclusionReasons,
      pareto: false,
      factors,
      poiJourneys,
      rentMonthly,
      rentPerBed,
      rentPerBedLow: listing?.perBedQ1 ?? null,
      rentPerBedHigh: listing?.perBedQ3 ?? null,
      rentConfidence: listing?.confidence ?? null,
      rentLabel: listing?.label ?? "Rent is not published for this borough.",
      grocery,
    };
  });

  markPareto(scored);
  return sortRows(scored, sortMode);
}

export function scoreStations(
  stations: StationRecord[],
  areas: AreaRecord[],
  pois: Poi[],
  weights: Weights,
  flatSize: HomeSize,
  maxRent: number | null,
  maxPerBed: number | null,
  constraintMode: ConstraintMode,
  graph: GraphIndex,
  accessMinutes: number,
  sortMode: "score" | "rentPerBed",
  groceryById: Map<string, GrocerySummary>,
  groceryLimits: GroceryLimits,
  searches?: SearchResult[],
  strictRent = false,
): AreaScore[] {
  const areaById = new Map(areas.map((area) => [area.id, area]));
  const resolvedSearches = searches ?? pois.map((poi) => searchFromPoi(poi, graph));
  const perBeds = stations
    .filter((station) => (station.rent[flatSize]?.listingCount ?? 0) >= STRICT_LISTING_MIN)
    .map((station) => station.rent[flatSize]?.perBed)
    .filter((value): value is number => value != null);
  const crimeRates = stations.map((station) => station.crime.ratePer1000);
  const green = stations
    .map((station) => areaById.get(station.boroughId)?.greenCoverPct)
    .filter((value): value is number => value != null);
  const connectivity = stations.map((station) => station.lineCount);
  const rentNorm = perBeds.length ? minMax(perBeds, true) : null;
  const safetyNorm = minMax(crimeRates, true);
  const greenNorm = green.length ? minMax(green, false) : null;
  const transitNorm = minMax(connectivity, false);
  const wellbeingNorms = buildNorms(areas);

  const scored = stations.map((station) => {
    const area = areaById.get(station.boroughId);
    if (!area) {
      throw new Error(`No borough record for ${station.boroughName}`);
    }
    const poiJourneys = pois.map((poi, index) => ({
      poiId: poi.id,
      name: poi.name,
      journey: journeyFromPoint(
        {
          lon: station.lon,
          lat: station.lat,
          accessMinutes,
          nodeId: station.id,
        },
        poi,
        graph,
        resolvedSearches[index],
      ),
      edgeKm: haversineKm(station.lon, station.lat, poi.lon, poi.lat),
    }));
    const rent = station.rent[flatSize];
    const rentMonthly = rent?.monthly ?? null;
    const rentPerBed = rent?.perBed ?? null;
    const grocery = groceryById.get(station.id) ?? null;
    const exclusionReasons = applyLimits(
      pois,
      poiJourneys,
      constraintMode,
      budgetRent(
        rentMonthly,
        rent?.perBedQ1 != null ? rent.perBedQ1 * (rent.bedsDivisor || 1) : null,
      ),
      budgetRent(rentPerBed, rent?.perBedQ1),
      maxRent,
      maxPerBed,
      grocery,
      groceryLimits,
    );
    const thinSample = listingCountReason(
      rent?.listingCount ?? 0,
      strictRent ? "inside this zone" : "within 800 m",
    );
    if (thinSample) exclusionReasons.unshift(thinSample);
    const proximity = proximityRaw(poiJourneys, pois);
    const wellbeing = wellbeingNorms ? wellbeingRaw(area, wellbeingNorms) : null;
    const factors: FactorScore[] = [
      { id: "proximity", raw: proximity, normalised: proximity, weight: weights.proximity },
      {
        id: "affordability",
        raw: rentPerBed,
        normalised: rentPerBed != null && rentNorm ? rentNorm(rentPerBed) : null,
        weight: weights.affordability,
      },
      { id: "wellbeing", raw: wellbeing, normalised: wellbeing, weight: weights.wellbeing },
      {
        id: "safety",
        raw: station.crime.ratePer1000,
        normalised: safetyNorm(station.crime.ratePer1000),
        weight: weights.safety,
      },
      {
        id: "green",
        raw: area.greenCoverPct,
        normalised: greenNorm ? greenNorm(area.greenCoverPct) : null,
        weight: weights.green,
      },
      {
        id: "transit",
        raw: station.lineCount,
        normalised: transitNorm(station.lineCount),
        weight: weights.transit,
      },
      {
        id: "grocery",
        raw: grocery?.index ?? null,
        normalised: grocery ? grocery.index / 100 : null,
        weight: weights.grocery,
      },
    ];
    return {
      kind: "station" as const,
      id: station.id,
      name: station.name,
      area,
      station,
      score: compoundScore(factors),
      excluded: exclusionReasons.length > 0,
      exclusionReasons,
      pareto: false,
      factors,
      poiJourneys,
      rentMonthly,
      rentPerBed,
      rentPerBedLow: rent?.perBedQ1 ?? null,
      rentPerBedHigh: rent?.perBedQ3 ?? null,
      rentConfidence: rent?.confidence ?? null,
      rentLabel: rent?.label ?? "Rent is not published for this station.",
      grocery,
    };
  });

  markPareto(scored);
  return sortRows(scored, sortMode);
}

export function applyScoreLimits(
  rows: AreaScore[],
  pois: Poi[],
  flatSize: HomeSize,
  maxPerBed: number | null,
  constraintMode: ConstraintMode,
  groceryLimits: GroceryLimits,
  sortMode: "score" | "rentPerBed",
  strictRent = false,
): AreaScore[] {
  const beds = HOME_BEDS[flatSize];
  const next = rows.map((row) => {
    const rent = row.station
      ? row.station.rent[flatSize]
      : row.area.listingRent?.[flatSize];
    const quartile = rent?.perBedQ1;
    const monthlyQuartile =
      rent?.perBedQ1 != null ? rent.perBedQ1 * (rent.bedsDivisor || beds) : null;
    const exclusionReasons = applyLimits(
      pois,
      row.poiJourneys,
      constraintMode,
      budgetRent(row.rentMonthly, monthlyQuartile),
      budgetRent(row.rentPerBed, quartile),
      null,
      maxPerBed,
      row.grocery,
      groceryLimits,
    );
    const thinSample = listingCountReason(
      rent?.listingCount ?? 0,
      row.station
        ? strictRent
          ? "inside this zone"
          : "within 800 m"
        : "inside this borough",
    );
    if (thinSample) exclusionReasons.unshift(thinSample);
    return {
      ...row,
      poiJourneys: row.poiJourneys.map((journey) => ({
        ...journey,
        name: pois.find((poi) => poi.id === journey.poiId)?.name ?? journey.name,
      })),
      excluded: exclusionReasons.length > 0,
      exclusionReasons,
      pareto: false,
    };
  });
  markPareto(next);
  return sortRows(next, sortMode);
}

export { scoreColour } from "./colour";
