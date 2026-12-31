export type HomeSize = "room" | "oneBed" | "twoBed" | "threeBed" | "fourBed";

export type FactorId =
  | "proximity"
  | "affordability"
  | "wellbeing"
  | "safety"
  | "green"
  | "transit"
  | "grocery";

export interface DataSource {
  id: string;
  title: string;
  vintage: string;
  url: string;
  licence: string;
  notes: string;
}

export interface RentBand {
  median: number | null;
  count: number | null;
  lowerQuartile: number | null;
  upperQuartile: number | null;
}

export interface AreaRecord {
  id: string;
  name: string;
  centroid: [number, number];
  population: number;
  rent: Record<HomeSize, RentBand>;
  listingRent?: Record<HomeSize, StationRent>;
  crime: {
    offences: number;
    ratePer1000: number;
    period: string;
    sourceId: string;
    note: string;
  };
  greenCoverPct?: number;
  ptal?: {
    averageIndex: number;
    band: string;
  };
}

export interface GreenAccessRecord {
  id: string;
  greenSharePct: number | null;
  parkName: string | null;
  parkWalkMin: number | null;
  parkAccess: number | null;
  raw: number | null;
}

export interface Zone1AccessRecord {
  id: string;
  meanMinutes: number | null;
  reachable30: number | null;
  zone1Count: number;
  meanChanges: number | null;
  raw: number | null;
}

export interface CharacterRecord {
  id: string;
  listedWeighted: number | null;
  listedGradeI: number | null;
  listedGradeIIStar: number | null;
  listedGradeII: number | null;
  heritageDensity: number | null;
  conservationPct: number | null;
  conservationName: string | null;
  scenicScore: number | null;
  scenicPoints: number | null;
  scenicFallback: boolean;
  raw: number | null;
}

export interface ScoreMetricBundle<T> {
  builtAt: string;
  stations: Record<string, T>;
  boroughs: Record<string, T>;
}

export interface PlaceRecord {
  id: string;
  name: string;
  kind: "borough" | "neighbourhood" | "station" | "landmark";
  lon: number;
  lat: number;
  borough?: string;
  modes?: string[];
  detail?: string;
}

export interface CityBundle {
  schemaVersion: 1 | 2;
  city: {
    id: string;
    name: string;
    country: string;
    center: [number, number];
    bounds: [[number, number], [number, number]];
    defaultZoom: number;
    areaUnitLabel: string;
    areaUnitLabelPlural: string;
  };
  builtAt: string;
  sources: DataSource[];
  areas: AreaRecord[];
  places: PlaceRecord[];
  defaults: {
    flatSize: HomeSize;
    starterPoi: {
      name: string;
      placeName: string;
      lat: number;
      lon: number;
      weight: number;
      maxDistanceKm: number | null;
    };
  };
}

export interface BoroughGeometry {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties: { id: string; name: string; lon: number; lat: number };
    geometry: GeoJSON.Geometry;
  }>;
}

export type RentConfidence = "High" | "Medium" | "Low";

export interface StationRent {
  monthly: number | null;
  perBed: number | null;
  bedsDivisor: number;
  source: string | null;
  label: string | null;
  listingCount: number;
  listingMedian: number | null;
  listingPerBedMedian?: number | null;
  perBedQ1?: number | null;
  perBedQ3?: number | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  listingSources?: string[];
  confidence?: RentConfidence;
  pointPrecisionShare?: number | null;
  districtMedian: number | null;
  districtCount: number | null;
  boroughMedian: number | null;
  msoaScaled: number | null;
  msoaRatio: number | null;
  msoaPriceBasis: string | null;
  baselineMonthly?: number | null;
  blendWeight?: number | null;
}

export interface StationRecord {
  id: string;
  name: string;
  lat: number;
  lon: number;
  boroughId: string;
  boroughName: string;
  lines: string[];
  modes: string[];
  wardCode: string | null;
  wardName: string | null;
  msoaCode: string | null;
  msoaName: string | null;
  msoaKm: number | null;
  postcodeDistrict: string | null;
  nearestPostcode: string | null;
  lineCount: number;
  crime: {
    offences: number;
    population: number;
    ratePer1000: number;
    granularity: "ward" | "borough";
    period: string;
    note: string;
  };
  rent: Record<HomeSize, StationRent>;
  rentStrict?: Record<HomeSize, StationRent>;
  listingsWithin800m?: number;
  listingsStrict?: number;
}

export interface StationsBundle {
  schemaVersion: 2;
  builtAt: string;
  listingSearch: {
    radiusKm: number;
    minCount: number;
    listingRowsUsed: number;
    stationsWithListingMedian: number;
    sourceUrl: string;
    sourceNote: string;
    stationsWithFiveListingsBefore?: number;
    stationsWithFiveListingsAfter?: number;
    stationsWithFiveOneBedBefore?: number;
    stationsWithFiveOneBedAfter?: number;
  };
  stations: StationRecord[];
}

export interface TransitGraph {
  schemaVersion: 2;
  builtAt: string;
  assumptions: {
    interchangeMinutes: number;
    boardingMinutes: number;
    stationAccessMinutes: number;
    walkKmh: number;
    cycleKmh: number;
    routeFactor: number;
    walkTransferKm: number;
    notes: string[];
  };
  lines: Array<{ id: string; name: string; mode: string }>;
  edges: Array<{
    from: string;
    to: string;
    line: string;
    minutes: number;
    km: number;
    source: string;
    pattern?: string;
    waitMinutes?: number;
    via?: string[];
    directed?: boolean;
  }>;
  walks: Array<{ from: string; to: string; minutes: number; km: number }>;
}
