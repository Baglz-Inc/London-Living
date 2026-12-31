import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { GroceryBundle } from "./city/grocerySchema";
import type { BusGraph, EdgeShapes, LineShapes } from "./city/routeSchema";
import type {
  BoroughGeometry,
  CharacterRecord,
  CityBundle,
  GreenAccessRecord,
  HomeSize,
  PlaceRecord,
  ScoreMetricBundle,
  StationsBundle,
  TransitGraph,
  Zone1AccessRecord,
} from "./city/schema";
import LimitInput from "./components/LimitInput";
import MapErrorBoundary from "./components/MapErrorBoundary";
import MapView from "./components/MapView";
import PlaceDetail from "./components/PlaceDetail";
import ModeToggles from "./components/ModeToggles";
import { buildDrawnRoutes } from "./scoring/drawRoutes";
import { emptyFlowMap, type FlowMapResult } from "./scoring/flowMap";
import { HUB_LIST_LIMIT, hubOnLine, type KeyHub } from "./scoring/hubs";
import {
  canonicalTopologyKey,
  hashTopologyKey,
  readTopologyCache,
  readTopologyMemory,
  writeTopologyCache,
} from "./scoring/topologyCache";
import { placeNameMatches } from "./scoring/nameSearch";
import {
  gazetteerIcon,
  gazetteerPlaceLine,
  gazetteerSource,
  searchGazetteer,
  warmGazetteer,
  type GazetteerHit,
} from "./scoring/gazetteer";
import { parsePlacePaste, type ParsedPoint } from "./scoring/mapPaste";
import { haversineKm } from "./scoring/geo";
import { clearlyOverLimit } from "./scoring/visibleModes";
import { summariseGroceries, type GrocerySummary } from "./scoring/grocery";
import {
  decodeListings,
  listingCountsForStation,
  listingsForStationView,
  listingsInRentScope,
  radiusPolygon,
  rentMarkers,
  type RentListing,
  type RentListingBundle,
  type RentSourceInfo,
  type RentViewSize,
} from "./scoring/rentListings";
import {
  decodeCulturePlace,
  type CultureBundle,
} from "./scoring/culture";
import { derivedFactorWeights, moveItem, rocPercent } from "./scoring/priority";
import { activeScoreRange, scoreColour } from "./scoring/colour";
import { applyScoreLimits, scoreAreas, scoreStations, type AreaScore } from "./scoring/score";
import {
  cachedStreetRoute,
  fallbackStreetRoute,
  fetchStreetRoute,
  type StreetRoute,
} from "./scoring/streetRoute";
import { buildGraphIndex, searchFromPoi, transitLegs, type SearchResult } from "./scoring/travel";
import type { ZoneCollection } from "./scoring/zones";
import { PRESETS, resolvePresetPois } from "./state/presets";
import {
  FACTOR_LABELS,
  FACTOR_TOOLTIPS,
  HOME_LABELS,
  type AppState,
  type Poi,
} from "./state/types";
import { DEFAULT_MODES } from "./state/types";
import {
  activePois,
  newPoiId,
  poiIsOn,
  readState,
  starterState,
  withPoiWeights,
  writeState,
} from "./state/urlState";

function money(value: number | null | undefined): string {
  if (value == null) return "Not published";
  return `£${Math.round(value).toLocaleString("en-GB")}`;
}

function placeLocationLabel(
  poi: Poi,
  stations: Array<{ name: string; lat: number; lon: number }>,
): string {
  let bestName = "";
  let bestKm = Infinity;
  for (const station of stations) {
    const km = haversineKm(poi.lon, poi.lat, station.lon, station.lat);
    if (km < bestKm) {
      bestKm = km;
      bestName = station.name;
    }
  }
  if (bestName && bestKm <= 0.08) return bestName;
  return `${poi.lat.toFixed(5)}, ${poi.lon.toFixed(5)}`;
}

function RankModeIcon({ mode }: { mode: "transit" | "walk" | "cycle" }) {
  if (mode === "transit") {
    return (
      <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
        <rect x="6" y="3" width="12" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M8 17.5 6.5 21M16 17.5 17.5 21M8 8h8" fill="none" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    );
  }
  if (mode === "walk") {
    return (
      <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
        <circle cx="13" cy="5" r="2" fill="currentColor" />
        <path d="M10 21l2-6 2 2 2 4M8 13l3-4 3 2 3-1" fill="none" stroke="currentColor" strokeWidth="1.8" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">
      <circle cx="6.5" cy="16.5" r="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="17.5" cy="16.5" r="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M6.5 16.5 10 8h4l3.5 8.5M10 8l2 4h5" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

function rentRangeLabel(row: AreaScore): string {
  if (row.rentPerBedLow != null && row.rentPerBedHigh != null) {
    return `${money(row.rentPerBedLow)}–${money(row.rentPerBedHigh)}/bed`;
  }
  return `${money(row.rentPerBed)}/bed`;
}

export default function App() {
  const [city, setCity] = useState<CityBundle | null>(null);
  const [geometry, setGeometry] = useState<BoroughGeometry | null>(null);
  const [zones, setZones] = useState<ZoneCollection | null>(null);
  const [stationsBundle, setStationsBundle] = useState<StationsBundle | null>(null);
  const [graphData, setGraphData] = useState<TransitGraph | null>(null);
  const [groceries, setGroceries] = useState<GroceryBundle | null>(null);
  const [lineShapes, setLineShapes] = useState<LineShapes | null>(null);
  const [edgeShapes, setEdgeShapes] = useState<EdgeShapes | null>(null);
  const [busGraph, setBusGraph] = useState<BusGraph | null>(null);
  const [greenAccess, setGreenAccess] = useState<ScoreMetricBundle<GreenAccessRecord> | null>(null);
  const [zone1Access, setZone1Access] = useState<ScoreMetricBundle<Zone1AccessRecord> | null>(null);
  const [character, setCharacter] = useState<ScoreMetricBundle<CharacterRecord> | null>(null);
  const [streetRoutes, setStreetRoutes] = useState<Record<string, StreetRoute>>({});
  const [detailTab, setDetailTab] = useState<"routes" | "groceries" | "score" | "culture" | "rent">(
    "routes",
  );
  const [cultureBundle, setCultureBundle] = useState<CultureBundle | null>(null);
  const [cultureError, setCultureError] = useState<string | null>(null);
  const [selectedCultureId, setSelectedCultureId] = useState<number | null>(null);
  const [hoverCultureId, setHoverCultureId] = useState<number | null>(null);
  const [cultureFocusNonce, setCultureFocusNonce] = useState(0);
  const [commuteScoreMode, setCommuteScoreMode] = useState<"compound" | "individual">("compound");
  const [commuteScorePoiId, setCommuteScorePoiId] = useState<string | null>(null);
  const [rentListings, setRentListings] = useState<RentListing[] | null>(null);
  const [rentRadiusKm, setRentRadiusKm] = useState(0.8);
  const [rentListingError, setRentListingError] = useState<string | null>(null);
  const [rentSources, setRentSources] = useState<RentSourceInfo[]>([]);
  const [rentView, setRentView] = useState<RentViewSize>("threeBed");
  const [postcodeDistricts, setPostcodeDistricts] = useState<GeoJSON.FeatureCollection | null>(null);
  const [postcodeRents, setPostcodeRents] = useState<Record<
    string,
    Record<HomeSize, { listingCount: number; perBed: number | null; perBedQ1: number | null; perBedQ3: number | null }>
  > | null>(null);
  const [postcodeSize, setPostcodeSize] = useState<HomeSize>("threeBed");
  const [showPostcodeZones, setShowPostcodeZones] = useState(true);
  const [selectedRentMarkerId, setSelectedRentMarkerId] = useState<string | null>(null);
  const [hoverRentMarkerId, setHoverRentMarkerId] = useState<string | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [hoverStoreId, setHoverStoreId] = useState<string | null>(null);
  const [routePoiId, setRoutePoiId] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<AppState | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [query, setQuery] = useState("");
  const [gazetteerHits, setGazetteerHits] = useState<GazetteerHit[]>([]);
  const [gazetteerBusy, setGazetteerBusy] = useState(false);
  const [pastePoint, setPastePoint] = useState<ParsedPoint | null>(null);
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const [mapCenter, setMapCenter] = useState({ lat: 51.5074, lon: -0.1278 });
  const gazetteerRequest = useRef(0);
  const [copied, setCopied] = useState(false);
  const [focusMode, setFocusMode] = useState<"results" | "london">("results");
  const [focusNonce, setFocusNonce] = useState(0);
  const [dragPoi, setDragPoi] = useState<number | null>(null);
  const [dragFactor, setDragFactor] = useState<number | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const tabPanelRef = useRef<HTMLDivElement | null>(null);
  const tabScroll = useRef<Record<string, number>>({});
  const hadSelection = useRef(false);
  const [sidebarTab, setSidebarTab] = useState<
    "candidates" | "places" | "priorities" | "rent" | "lines" | "presets"
  >("candidates");
  const aboutRef = useRef<HTMLDialogElement | null>(null);
  const [flowScope, setFlowScope] = useState<"candidates" | "all">("candidates");
  const [flowWeightScore, setFlowWeightScore] = useState(false);
  const [flowPoiId, setFlowPoiId] = useState<string | null>(null);
  const [highlightLine, setHighlightLine] = useState<string | null>(null);
  const [hoverLine, setHoverLine] = useState<string | null>(null);
  const [highlightHub, setHighlightHub] = useState<string | null>(null);
  const [topologyTab, setTopologyTab] = useState<"lines" | "hubs" | "stats">("lines");
  const [flowMap, setFlowMap] = useState<FlowMapResult>(emptyFlowMap);
  const [flowLoading, setFlowLoading] = useState(false);
  const topologyKeyRef = useRef("");
  const [candidateQuery, setCandidateQuery] = useState("");
  const [keyHubs, setKeyHubs] = useState<KeyHub[]>([]);
  const [hubsLoading, setHubsLoading] = useState(false);
  const hubWorker = useRef<Worker | null>(null);
  const hubRequest = useRef(0);
  const topologyTiming = useRef<{ key: string; source: string; ms: number } | null>(null);
  const poiSearchCache = useRef(new Map<string, { key: string; result: SearchResult }>());

  const rememberSidebar = () => {
    if (tabPanelRef.current) {
      tabScroll.current[sidebarTab] = tabPanelRef.current.scrollTop;
    }
  };

  useEffect(() => {
    Promise.all([
      fetch("/data/london/city.json").then((response) => {
        if (!response.ok) throw new Error("The London data file did not load.");
        return response.json() as Promise<CityBundle>;
      }),
      fetch("/data/london/boroughs.geojson").then((response) => {
        if (!response.ok) throw new Error("The borough map file did not load.");
        return response.json() as Promise<BoroughGeometry>;
      }),
      fetch("/data/london/zones.json").then((response) => {
        if (!response.ok) throw new Error("The station zone file did not load.");
        return response.json() as Promise<ZoneCollection>;
      }),
      fetch("/data/london/stations.json").then((response) => {
        if (!response.ok) throw new Error("The station file did not load.");
        return response.json() as Promise<StationsBundle>;
      }),
      fetch("/data/london/transit-graph.json").then((response) => {
        if (!response.ok) throw new Error("The transit graph did not load.");
        return response.json() as Promise<TransitGraph>;
      }),
      fetch("/data/london/groceries.json").then((response) => {
        if (!response.ok) throw new Error("The grocery file did not load.");
        return response.json() as Promise<GroceryBundle>;
      }),
      fetch("/data/london/line-shapes.json").then((response) =>
        response.ok ? (response.json() as Promise<LineShapes>) : null,
      ),
      fetch("/data/london/edge-shapes.json").then((response) =>
        response.ok ? (response.json() as Promise<EdgeShapes>) : null,
      ),
      fetch("/data/london/bus-graph.json").then((response) =>
        response.ok ? (response.json() as Promise<BusGraph>) : null,
      ),
      fetch("/data/london/green-access.json").then((response) => {
        if (!response.ok) throw new Error("The green cover file did not load.");
        return response.json() as Promise<ScoreMetricBundle<GreenAccessRecord>>;
      }),
      fetch("/data/london/zone1-access.json").then((response) => {
        if (!response.ok) throw new Error("The Zone 1 access file did not load.");
        return response.json() as Promise<ScoreMetricBundle<Zone1AccessRecord>>;
      }),
      fetch("/data/london/character.json").then((response) => {
        if (!response.ok) throw new Error("The character and scenery file did not load.");
        return response.json() as Promise<ScoreMetricBundle<CharacterRecord>>;
      }),
    ])
      .then(([nextCity, nextGeometry, nextZones, nextStations, nextGraph, nextGroceries, nextShapes, nextEdgeShapes, nextBuses, nextGreen, nextZone1, nextCharacter]) => {
        setCity(nextCity);
        setGeometry(nextGeometry);
        setZones(nextZones);
        setStationsBundle(nextStations);
        setGraphData(nextGraph);
        setGroceries(nextGroceries);
        setLineShapes(nextShapes);
        setEdgeShapes(nextEdgeShapes);
        setBusGraph(nextBuses);
        setGreenAccess(nextGreen);
        setZone1Access(nextZone1);
        setCharacter(nextCharacter);
        setState(readState(nextCity, nextStations.stations));
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    if (state) writeState(state);
  }, [state]);

  const graph = useMemo(() => {
    if (!stationsBundle || !graphData) return null;
    return buildGraphIndex(stationsBundle.stations, graphData, busGraph);
  }, [stationsBundle, graphData, busGraph]);

  const weights = useMemo(() => {
    if (!state) return null;
    return derivedFactorWeights(state.factorOrder, state.factorOff);
  }, [state]);

  const groceryById = useMemo(() => {
    const map = new Map<string, GrocerySummary>();
    if (!groceries || !stationsBundle || !city) return map;
    for (const station of stationsBundle.stations) {
      map.set(station.id, summariseGroceries(station.lon, station.lat, groceries));
    }
    for (const area of city.areas) {
      map.set(area.id, summariseGroceries(area.centroid[0], area.centroid[1], groceries));
    }
    return map;
  }, [groceries, stationsBundle, city]);

  const poiTravelKey = state
    ? state.pois
        .map(
          (poi) =>
            `${poi.id}:${poi.lat.toFixed(5)}:${poi.lon.toFixed(5)}:${poi.modes.transit}${poi.modes.walk}${poi.modes.cycle}`,
        )
        .join("|")
    : "";

  const enabledPoiKey = state
    ? state.pois.map((poi) => `${poi.id}:${poiIsOn(poi) ? 1 : 0}`).join("|")
    : "";

  const scoredPois = useMemo(() => (state ? activePois(state.pois) : []), [state?.pois, enabledPoiKey]);

  const poiSearchById = useMemo(() => {
    const map = new Map<string, SearchResult>();
    if (!graph || !state) return map;
    const live = new Set<string>();
    for (const poi of state.pois) {
      live.add(poi.id);
      const key = `${poi.lat.toFixed(5)}:${poi.lon.toFixed(5)}:${poi.modes.transit}${poi.modes.walk}${poi.modes.cycle}`;
      const cached = poiSearchCache.current.get(poi.id);
      if (cached && cached.key === key) {
        map.set(poi.id, cached.result);
        continue;
      }
      const result = searchFromPoi(poi, graph);
      poiSearchCache.current.set(poi.id, { key, result });
      map.set(poi.id, result);
    }
    for (const id of [...poiSearchCache.current.keys()]) {
      if (!live.has(id)) poiSearchCache.current.delete(id);
    }
    return map;
  }, [graph, poiTravelKey, state?.pois]);

  const poiSearches = useMemo(
    () => scoredPois.map((poi) => poiSearchById.get(poi.id)).filter((item): item is SearchResult => Boolean(item)),
    [scoredPois, poiSearchById],
  );

  const scoredStations = useMemo(() => {
    if (!stationsBundle) return [];
    if (!state?.strictRent) return stationsBundle.stations;
    return stationsBundle.stations.map((station) =>
      station.rentStrict ? { ...station, rent: station.rentStrict } : station,
    );
  }, [stationsBundle, state?.strictRent]);

  const stationBase = useMemo(() => {
    if (!city || !state || !stationsBundle || !graph || !graphData || !weights || !greenAccess || !zone1Access || !character) {
      return [];
    }
    return scoreStations(
      scoredStations,
      city.areas,
      scoredPois,
      weights,
      state.flatSize,
      null,
      null,
      "minutes",
      graph,
      graphData.assumptions.stationAccessMinutes,
      "score",
      groceryById,
      { largeWalkMin: null, lateWalkMin: null },
      poiSearches,
      Boolean(state.strictRent),
      new Map(Object.entries(greenAccess.stations)),
      new Map(Object.entries(zone1Access.stations)),
      new Map(Object.entries(character.stations)),
    );
  }, [city, stationsBundle, scoredStations, graph, graphData, weights, groceryById, poiTravelKey, enabledPoiKey, state?.flatSize, state?.strictRent, scoredPois, poiSearches, greenAccess, zone1Access, character]);

  const stationScores = useMemo(() => {
    if (!state) return [];
    return applyScoreLimits(
      stationBase,
      scoredPois,
      state.flatSize,
      state.maxPerBed,
      state.constraintMode,
      { largeWalkMin: state.largeWalkMin, lateWalkMin: state.lateWalkMin },
      state.sortMode,
      Boolean(state.strictRent),
    );
  }, [
    stationBase,
    scoredPois,
    state?.flatSize,
    state?.maxPerBed,
    state?.constraintMode,
    state?.largeWalkMin,
    state?.lateWalkMin,
    state?.sortMode,
    state?.strictRent,
  ]);

  const boroughBase = useMemo(() => {
    if (!city || !geometry || !state || !graph || !weights || !greenAccess || !zone1Access || !character) {
      return [];
    }
    return scoreAreas(
      city.areas,
      geometry,
      scoredPois,
      weights,
      state.flatSize,
      null,
      null,
      "minutes",
      graph,
      "score",
      groceryById,
      { largeWalkMin: null, lateWalkMin: null },
      poiSearches,
      new Map(Object.entries(greenAccess.boroughs)),
      new Map(Object.entries(zone1Access.boroughs)),
      new Map(Object.entries(character.boroughs)),
    );
  }, [city, geometry, graph, weights, groceryById, poiTravelKey, enabledPoiKey, state?.flatSize, scoredPois, poiSearches, greenAccess, zone1Access, character]);

  const scores = useMemo(() => {
    if (!state) return [];
    if (state.view !== "boroughs") return stationScores;
    return applyScoreLimits(
      boroughBase,
      scoredPois,
      state.flatSize,
      state.maxPerBed,
      state.constraintMode,
      { largeWalkMin: state.largeWalkMin, lateWalkMin: state.lateWalkMin },
      state.sortMode,
    );
  }, [
    boroughBase,
    stationScores,
    state?.view,
    scoredPois,
    state?.flatSize,
    state?.maxPerBed,
    state?.constraintMode,
    state?.largeWalkMin,
    state?.lateWalkMin,
    state?.sortMode,
  ]);

  const selected = scores.find((row) => row.id === state?.selectedId) ?? null;
  const groceryOverlay = Boolean(selected && detailTab === "groceries");
  const rentOverlay = Boolean(selected?.station && detailTab === "rent");
  const cultureOverlay = Boolean(selected && detailTab === "culture");

  useEffect(() => {
    setSelectedStoreId(null);
    setHoverStoreId(null);
    setSelectedRentMarkerId(null);
    setHoverRentMarkerId(null);
    setSelectedCultureId(null);
    setHoverCultureId(null);
    if (state?.flatSize) setRentView(state.flatSize);
  }, [state?.selectedId, state?.flatSize]);

  useEffect(() => {
    if (detailTab !== "culture" || cultureBundle || cultureError) return;
    let cancelled = false;
    fetch("/data/london/culture.json")
      .then((response) => {
        if (!response.ok) throw new Error("The culture file did not load.");
        return response.json() as Promise<CultureBundle>;
      })
      .then((bundle) => {
        if (!cancelled) setCultureBundle(bundle);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setCultureError(reason instanceof Error ? reason.message : "The culture file did not load.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cultureBundle, cultureError, detailTab]);

  useEffect(() => {
    if (state?.flatSize) setPostcodeSize(state.flatSize);
  }, [state?.flatSize, state?.view]);

  useEffect(() => {
    if (state?.view !== "postcodes" || postcodeDistricts) return;
    let cancelled = false;
    Promise.all([
      fetch("/data/london/postcode-districts.geojson").then((response) => {
        if (!response.ok) throw new Error("The postcode district file did not load.");
        return response.json() as Promise<GeoJSON.FeatureCollection>;
      }),
      fetch("/data/london/postcode-rents.json").then((response) => {
        if (!response.ok) throw new Error("The postcode rent file did not load.");
        return response.json() as Promise<{
          districts: Record<
            string,
            Record<HomeSize, { listingCount: number; perBed: number | null; perBedQ1: number | null; perBedQ3: number | null }>
          >;
        }>;
      }),
    ])
      .then(([districts, rents]) => {
        if (cancelled) return;
        setPostcodeDistricts(districts);
        setPostcodeRents(rents.districts);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [state?.view, postcodeDistricts]);

  useEffect(() => {
    if (detailTab !== "rent" || rentListings || rentListingError) return;
    let cancelled = false;
    fetch("/data/london/rent-listings.json")
      .then((response) => {
        if (!response.ok) throw new Error("The rent listing file did not load.");
        return response.json() as Promise<RentListingBundle>;
      })
      .then((bundle) => {
        if (cancelled) return;
        setRentRadiusKm(bundle.radiusKm || 0.8);
        setRentListings(decodeListings(bundle));
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setRentListingError(reason instanceof Error ? reason.message : "The rent listing file did not load.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [detailTab, rentListings, rentListingError]);

  useEffect(() => {
    if (detailTab !== "rent" || rentSources.length) return;
    let cancelled = false;
    fetch("/data/london/rent-sources.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { sources?: RentSourceInfo[] } | null) => {
        if (!cancelled && payload?.sources) setRentSources(payload.sources);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [detailTab, rentSources.length]);

  const stationRentCounts = useMemo(() => {
    if (!selected?.station || !rentListings) {
      return { room: 0, oneBed: 0, twoBed: 0, threeBed: 0, fourBed: 0, all: 0 };
    }
    return listingCountsForStation(
      listingsInRentScope(rentListings, selected.station.id, Boolean(state?.strictRent)),
      selected.station.lon,
      selected.station.lat,
      state?.strictRent ? null : rentRadiusKm,
    );
  }, [rentListings, rentRadiusKm, selected, state?.strictRent]);

  const stationRentListings = useMemo(() => {
    if (!rentOverlay || !selected?.station || !rentListings) return [];
    return listingsForStationView(
      listingsInRentScope(rentListings, selected.station.id, Boolean(state?.strictRent)),
      selected.station.lon,
      selected.station.lat,
      rentView,
      state?.strictRent ? null : rentRadiusKm,
    );
  }, [rentListings, rentOverlay, rentRadiusKm, rentView, selected, state?.strictRent]);

  const stationRentMarkers = useMemo(
    () => (rentOverlay ? rentMarkers(stationRentListings, rentSources) : []),
    [rentOverlay, rentSources, stationRentListings],
  );

  const stationRentRadius = useMemo(() => {
    if (!rentOverlay || !selected?.station || state?.strictRent) return null;
    return radiusPolygon(selected.station.lon, selected.station.lat, rentRadiusKm);
  }, [rentOverlay, rentRadiusKm, selected, state?.strictRent]);

  const culturePlace = useMemo(() => {
    if (!selected || !cultureBundle) return { buildings: [], areas: [] };
    const row = selected.station
      ? cultureBundle.stations[selected.station.id]
      : cultureBundle.boroughs[selected.area.id];
    return decodeCulturePlace(row, cultureBundle.catalog);
  }, [cultureBundle, selected]);

  const cultureOutline = useMemo<GeoJSON.FeatureCollection | null>(() => {
    if (!cultureOverlay || !selected || !zones || !geometry) return null;
    if (selected.station) {
      const feature = zones.features.find((item) => String(item.properties.id) === selected.station?.id);
      return feature
        ? ({ type: "FeatureCollection", features: [feature] } as GeoJSON.FeatureCollection)
        : null;
    }
    const feature = geometry.features.find((item) => item.properties.id === selected.area.id);
    return feature
      ? ({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { id: feature.properties.id, name: feature.properties.name },
              geometry: feature.geometry,
            },
          ],
        } as GeoJSON.FeatureCollection)
      : null;
  }, [cultureOverlay, geometry, selected, zones]);

  const scenicRange = useMemo(() => {
    const values = Object.values(character?.stations ?? {})
      .map((row) => row.scenicScore)
      .filter((value): value is number => value != null);
    if (!values.length) return { min: 0, max: 1 };
    return { min: Math.min(...values), max: Math.max(...values) };
  }, [character]);
  const compareRows = scores.filter((row) => state?.compareIds.includes(row.id));

  const focusSignature = state
    ? [
        state.presetId ?? "",
        state.constraintMode,
        state.flatSize,
        state.maxPerBed ?? "",
        state.largeWalkMin ?? "",
        state.lateWalkMin ?? "",
        state.pois
          .map(
            (poi) =>
              `${poi.id}:${poi.lat.toFixed(5)}:${poi.lon.toFixed(5)}:${poi.maxTravelMin ?? ""}:${poi.maxDistanceKm ?? ""}:${poi.modes.transit}${poi.modes.walk}${poi.modes.cycle}:${poiIsOn(poi) ? 1 : 0}`,
          )
          .join("|"),
      ].join(";")
    : "";

  useEffect(() => {
    if (!focusSignature) return;
    setFocusMode("results");
    setFocusNonce((value) => value + 1);
  }, [focusSignature]);

  const drawSearches = poiSearches;

  const flowStationInputs = useMemo(
    () =>
      stationScores
        .filter((row) => row.kind === "station" && (flowScope === "all" || !row.excluded))
        .map((row) => ({
          id: row.id,
          name: row.name,
          score: row.score,
          lon: row.station?.lon ?? 0,
          lat: row.station?.lat ?? 0,
        })),
    [stationScores, flowScope],
  );

  const topologyDataVersion = [
    stationsBundle?.schemaVersion ?? "",
    stationsBundle?.builtAt ?? "",
    state?.strictRent ? "strict" : "open",
    graphData?.schemaVersion ?? "",
    graphData?.builtAt ?? "",
    busGraph?.schemaVersion ?? "",
    busGraph?.builtAt ?? "",
    lineShapes?.schemaVersion ?? "",
    lineShapes?.builtAt ?? "",
    edgeShapes?.schemaVersion ?? "",
    edgeShapes?.builtAt ?? "",
  ].join(":");

  const topologyKey = useMemo(() => {
    if (!state || !stationsBundle || !graphData) return "";
    return canonicalTopologyKey({
      dataVersion: topologyDataVersion,
      pois: scoredPois.map((poi) => ({
        id: poi.id,
        lat: poi.lat,
        lon: poi.lon,
        weight: poi.weight,
        transit: poi.modes.transit,
        walk: poi.modes.walk,
        cycle: poi.modes.cycle,
      })),
      scope: flowScope,
      originIds: flowStationInputs.map((station) => station.id),
      poiId: (() => {
        const focused = scoredPois.find((poi) => poi.id === flowPoiId);
        return focused
          ? `${focused.name}|${focused.lat.toFixed(5)}|${focused.lon.toFixed(5)}`
          : null;
      })(),
      weightByScore: flowWeightScore,
      scores: flowWeightScore
        ? flowStationInputs.map((station) => [station.id, Number(station.score.toFixed(3))])
        : undefined,
    });
  }, [
    state,
    stationsBundle,
    graphData,
    topologyDataVersion,
    scoredPois,
    flowScope,
    flowStationInputs,
    flowPoiId,
    flowWeightScore,
  ]);

  const flowBounds = useMemo(() => {
    let bounds: [number, number, number, number] | null = null;
    for (const feature of flowMap.geojson.features) {
      if (feature.geometry.type !== "LineString") continue;
      for (const point of feature.geometry.coordinates) {
        const lon = point[0];
        const lat = point[1];
        bounds = bounds
          ? [
              Math.min(bounds[0], lon),
              Math.min(bounds[1], lat),
              Math.max(bounds[2], lon),
              Math.max(bounds[3], lat),
            ]
          : [lon, lat, lon, lat];
      }
    }
    return bounds;
  }, [flowMap]);

  const hubScopeStations = useMemo(() => {
    const rows = stationScores
      .filter((row) => row.kind === "station" && (flowScope === "all" || !row.excluded))
      .sort((a, b) => b.score - a.score);
    return rows.map((row, index) => ({
      id: row.id,
      name: row.name,
      rank: index + 1,
      score: row.score,
    }));
  }, [stationScores, flowScope]);

  const selectedHub = highlightHub ? (keyHubs.find((hub) => hub.id === highlightHub) ?? null) : null;
  const selectedLineStations = (
    highlightHub
      ? (selectedHub?.dependents ?? [])
      : highlightLine
        ? (flowMap.lineStations[highlightLine] ?? [])
        : []
  ).map((station) => {
    const current = hubScopeStations.find((row) => row.id === station.id);
    return current ? { ...station, rank: current.rank, score: current.score } : station;
  });
  const listedLineStations =
    flowScope === "all" ? selectedLineStations.slice(0, 20) : selectedLineStations;
  const flowStations = useMemo<GeoJSON.FeatureCollection>(() => {
    const rows = highlightHub
      ? (keyHubs.find((hub) => hub.id === highlightHub)?.dependents ?? [])
      : highlightLine
        ? (flowMap.lineStations[highlightLine] ?? [])
        : [];
    return {
      type: "FeatureCollection",
      features: rows.map((station) => ({
        type: "Feature",
        properties: {
          id: station.id,
          name: station.name,
          rank: station.rank,
          score: station.score,
        },
        geometry: { type: "Point", coordinates: [station.lon, station.lat] },
      })),
    };
  }, [flowMap, highlightLine, highlightHub, keyHubs]);

  const flowHubs = useMemo<GeoJSON.FeatureCollection>(() => {
    const shown = keyHubs.slice(0, HUB_LIST_LIMIT);
    const activeLine = hoverLine ?? highlightLine;
    return {
      type: "FeatureCollection",
      features: (() => {
        const labelled: Array<{ lon: number; lat: number }> = [];
        return shown.map((hub) => {
        const onLine = activeLine ? hubOnLine(hub, activeLine) : true;
        const selected = highlightHub === hub.id;
        const farEnough = labelled.every(
          (point) => haversineKm(point.lon, point.lat, hub.lon, hub.lat) >= 1.15,
        );
        const label = labelled.length < 4 && farEnough && (selected || onLine || !activeLine);
        if (label) labelled.push({ lon: hub.lon, lat: hub.lat });
        return {
          type: "Feature",
          properties: {
            id: hub.id,
            name: hub.name,
            throughShare: hub.throughShare,
            radius: 11 + 16 * (hub.throughShare / Math.max(shown[0]?.throughShare ?? 1, 1e-6)),
            opacity: selected || onLine ? 0.95 : 0.22,
            label,
            selected,
          },
          geometry: { type: "Point", coordinates: [hub.lon, hub.lat] },
        };
        });
      })(),
    };
  }, [keyHubs, hoverLine, highlightLine, highlightHub]);

  const drawnRoutes = useMemo(() => {
    const empty = {
      lines: { type: "FeatureCollection" as const, features: [] },
      changes: { type: "FeatureCollection" as const, features: [] },
      bounds: null,
    };
    if (!selected || !graph || !state) return empty;
    const origin = selected.station
      ? {
          id: selected.station.id,
          lon: selected.station.lon,
          lat: selected.station.lat,
          nodeId: selected.station.id,
        }
      : {
          id: selected.id,
          lon: selected.area.centroid[0],
          lat: selected.area.centroid[1],
        };
    return buildDrawnRoutes({
      origin,
      pois: scoredPois,
      journeys: new Map(selected.poiJourneys.map((item) => [item.poiId, item.journey])),
      graph,
      searches: drawSearches,
      edgeShapes,
      street: new Map(Object.entries(streetRoutes)),
      streetRecord: streetRoutes,
      focusPoiId: routePoiId === "all" ? null : routePoiId,
    });
  }, [selected, graph, state, scoredPois, drawSearches, edgeShapes, streetRoutes, routePoiId]);

  useEffect(() => {
    setDetailTab("routes");
    setRoutePoiId("all");
    setStreetRoutes({});
  }, [state?.selectedId]);

  useEffect(() => {
    if (!stationsBundle || !graphData) return;
    const worker = new Worker(new URL("./scoring/topologyWorker.ts", import.meta.url), { type: "module" });
    hubWorker.current = worker;
    worker.postMessage({
      type: "init",
      stations: stationsBundle.stations,
      graph: graphData,
      buses: busGraph,
      shapes: lineShapes,
      edgeShapes,
    });
    worker.onmessage = (
      event: MessageEvent<{
        type: string;
        requestId: number;
        flow: FlowMapResult;
        hubs: KeyHub[];
        flowMs: number;
        hubMs: number;
        totalMs: number;
      }>,
    ) => {
      if (event.data.type !== "result" || event.data.requestId !== hubRequest.current) return;
      const key = topologyKeyRef.current;
      const hash = hashTopologyKey(key);
      setFlowMap(event.data.flow);
      setKeyHubs(event.data.hubs);
      setFlowLoading(false);
      setHubsLoading(false);
      topologyTiming.current = { key, source: "compute", ms: event.data.totalMs };
      console.info(
        `Topology compute ${event.data.totalMs.toFixed(0)} ms (flow ${event.data.flowMs.toFixed(0)} ms, hubs ${event.data.hubMs.toFixed(0)} ms)`,
      );
      void writeTopologyCache("flow", hash, event.data.flow);
      void writeTopologyCache("hubs", hash, event.data.hubs);
    };
    return () => {
      worker.terminate();
      hubWorker.current = null;
    };
  }, [stationsBundle, graphData, busGraph, lineShapes, edgeShapes]);

  useEffect(() => {
    if (sidebarTab !== "lines" || !state || !topologyKey || !hubWorker.current) {
      if (sidebarTab !== "lines") {
        setFlowLoading(false);
        setHubsLoading(false);
      }
      return;
    }
    if (topologyKeyRef.current === topologyKey && flowMap.geojson.features.length > 0) return;
    let cancelled = false;
    const hash = hashTopologyKey(topologyKey);
    const started = performance.now();
    setFlowLoading(true);
    setHubsLoading(true);

    const applyCached = (flow: FlowMapResult, hubs: KeyHub[], source: string) => {
      if (cancelled) return;
      topologyKeyRef.current = topologyKey;
      setFlowMap(flow);
      setKeyHubs(hubs);
      setFlowLoading(false);
      setHubsLoading(false);
      const ms = performance.now() - started;
      topologyTiming.current = { key: topologyKey, source, ms };
      console.info(`Topology ${source} ${ms.toFixed(0)} ms`);
    };

    const memoryFlow = readTopologyMemory<FlowMapResult>("flow", hash);
    const memoryHubs = readTopologyMemory<KeyHub[]>("hubs", hash);
    if (memoryFlow && memoryHubs) {
      applyCached(memoryFlow, memoryHubs, "memory cache");
      return () => {
        cancelled = true;
      };
    }

    void (async () => {
      const [storedFlow, storedHubs] = await Promise.all([
        readTopologyCache<FlowMapResult>("flow", hash),
        readTopologyCache<KeyHub[]>("hubs", hash),
      ]);
      if (cancelled) return;
      if (storedFlow && storedHubs) {
        applyCached(storedFlow, storedHubs, "stored cache");
        return;
      }
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      if (cancelled || !hubWorker.current) return;
      const requestId = hubRequest.current + 1;
      hubRequest.current = requestId;
      topologyKeyRef.current = topologyKey;
      hubWorker.current.postMessage({
        type: "compute",
        requestId,
        pois: scoredPois,
        searches: scoredPois.map((poi) => poiSearchById.get(poi.id) ?? null),
        flowStations: flowStationInputs,
        hubStations: hubScopeStations,
        weightByScore: flowWeightScore,
        poiId: flowPoiId,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [
    sidebarTab,
    state,
    topologyKey,
    scoredPois,
    poiSearchById,
    flowStationInputs,
    hubScopeStations,
    flowWeightScore,
    flowPoiId,
    flowMap.geojson.features.length,
  ]);

  useEffect(() => {
    if (!flowPoiId || !state) return;
    const poi = state.pois.find((item) => item.id === flowPoiId);
    if (!poi || !poiIsOn(poi)) setFlowPoiId(null);
  }, [flowPoiId, state?.pois]);

  useEffect(() => {
    if (state?.selectedId && !hadSelection.current) {
      hadSelection.current = true;
      if (sidebarRef.current) sidebarRef.current.scrollTop = 0;
    } else if (!state?.selectedId && hadSelection.current) {
      hadSelection.current = false;
      if (tabPanelRef.current) {
        tabPanelRef.current.scrollTop = tabScroll.current[sidebarTab] ?? 0;
      }
    }
  }, [state?.selectedId, sidebarTab]);

  useEffect(() => {
    if (state?.selectedId || !tabPanelRef.current) return;
    tabPanelRef.current.scrollTop = tabScroll.current[sidebarTab] ?? 0;
  }, [sidebarTab, state?.selectedId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !state?.selectedId || aboutRef.current?.open) return;
      setState((current) => (current ? { ...current, selectedId: null } : current));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state?.selectedId]);

  useEffect(() => {
    if (!selected || !graph || !state) return;
    const origin = selected.station
      ? { lon: selected.station.lon, lat: selected.station.lat, nodeId: selected.station.id }
      : { lon: selected.area.centroid[0], lat: selected.area.centroid[1] };
    const pois = scoredPois;
    let cancelled = false;
    const jobs: Array<Promise<void>> = [];

    const remember = (key: string, route: StreetRoute) => {
      if (cancelled) return;
      setStreetRoutes((current) => ({ ...current, [key]: route }));
    };

    pois.forEach((poi, index) => {
      const straightKm = haversineKm(origin.lon, origin.lat, poi.lon, poi.lat);
      if (poi.modes.walk && !clearlyOverLimit(poi, "walk", straightKm)) {
        const key = `${poi.id}:walk`;
        const cached = cachedStreetRoute(origin, poi, "walk");
        if (cached) remember(key, cached);
        else {
          remember(key, fallbackStreetRoute(origin, poi, "walk"));
          jobs.push(fetchStreetRoute(origin, poi, "walk").then((route) => remember(key, route)));
        }
      }
      if (poi.modes.cycle && !clearlyOverLimit(poi, "cycle", straightKm)) {
        const key = `${poi.id}:cycle`;
        const cached = cachedStreetRoute(origin, poi, "cycle");
        if (cached) remember(key, cached);
        else {
          remember(key, fallbackStreetRoute(origin, poi, "cycle"));
          jobs.push(fetchStreetRoute(origin, poi, "cycle").then((route) => remember(key, route)));
        }
      }
      const transitMinutes = selected.poiJourneys.find((item) => item.poiId === poi.id)?.journey.modes.find((mode) => mode.mode === "transit")?.minutes;
      const transitOver =
        poi.maxTravelMin != null &&
        transitMinutes != null &&
        Math.round(transitMinutes) > poi.maxTravelMin;
      if (poi.modes.transit && !transitOver) {
        const search = drawSearches[index];
        const nodeId =
          "nodeId" in origin && origin.nodeId
            ? origin.nodeId
            : graph.stationList
                .map((station) => ({
                  station,
                  km: Math.hypot(station.lon - origin.lon, station.lat - origin.lat),
                }))
                .sort((a, b) => a.km - b.km)[0]?.station.id;
        const path = nodeId && search ? transitLegs(nodeId, search) : null;
        const alight = path ? graph.nodes.get(path.alightId) : null;
        if (alight) {
          const key = `${poi.id}:transit-walk`;
          const from = { lon: alight.lon, lat: alight.lat };
          const cached = cachedStreetRoute(from, poi, "walk");
          if (cached) remember(key, cached);
          else {
            remember(key, fallbackStreetRoute(from, poi, "walk"));
            jobs.push(fetchStreetRoute(from, poi, "walk").then((route) => remember(key, route)));
          }
        }
      }
    });

    void Promise.all(jobs);
    return () => {
      cancelled = true;
    };
  }, [selected, graph, state, scoredPois, drawSearches]);

  const stationMatches = useMemo(() => {
    if (!city || !stationsBundle || query.trim().length < 2) return [];
    const needle = query.trim().toLowerCase();
    const stationPlaces: PlaceRecord[] = stationsBundle.stations.map((station) => ({
      id: station.id,
      name: station.name,
      kind: "station",
      lon: station.lon,
      lat: station.lat,
      borough: station.boroughName,
    }));
    return [...stationPlaces, ...city.places]
      .filter((place) => place.name.toLowerCase().includes(needle))
      .slice(0, 8);
  }, [city, stationsBundle, query]);

  useEffect(() => {
    const parsed = parsePlacePaste(query);
    if (parsed.point || parsed.hint || parsed.error) {
      setPastePoint(parsed.point ?? null);
      setPasteNote(parsed.hint ?? parsed.error ?? null);
      setGazetteerHits([]);
      setGazetteerBusy(false);
      return;
    }
    setPastePoint(null);
    setPasteNote(null);
    if (query.trim().length < 2) {
      setGazetteerHits([]);
      setGazetteerBusy(false);
      return;
    }
    const request = ++gazetteerRequest.current;
    setGazetteerBusy(true);
    const timer = window.setTimeout(() => {
      void searchGazetteer(query, mapCenter, 12).then((result) => {
        if (gazetteerRequest.current !== request) return;
        setGazetteerHits(result.hits);
        setGazetteerBusy(false);
      });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [query, mapCenter]);

  if (error) {
    return (
      <main className="app">
        <p className="lede">{error}</p>
      </main>
    );
  }
  if (!city || !geometry || !zones || !stationsBundle || !graphData || !groceries || !state || !weights) {
    return (
      <main className="app">
        <p className="lede">Load London data…</p>
      </main>
    );
  }

  const update = (patch: Partial<AppState>) => {
    setState((current) =>
      current ? { ...current, ...patch, presetId: patch.presetId ?? null } : current,
    );
  };

  const setPoi = (id: string, patch: Partial<Poi>) => {
    setState((current) =>
      current
        ? {
            ...current,
            presetId: null,
            pois: withPoiWeights(
              current.pois.map((poi) => (poi.id === id ? { ...poi, ...patch } : poi)),
            ),
          }
        : current,
    );
  };

  const addPoi = (place: { name: string; lat: number; lon: number }) => {
    const poi: Poi = {
      id: newPoiId(),
      name: place.name,
      lat: place.lat,
      lon: place.lon,
      weight: 1,
      maxDistanceKm: null,
      maxTravelMin: null,
      modes: { ...DEFAULT_MODES },
      enabled: true,
    };
    setState((current) =>
      current
        ? { ...current, pois: withPoiWeights([...current.pois, poi]), presetId: null }
        : current,
    );
    setQuery("");
    setPlacing(false);
  };

  const applyPreset = (id: string) => {
    const preset = PRESETS.find((item) => item.id === id);
    if (!preset) return;
    setSidebarTab("candidates");
    tabScroll.current.candidates = 0;
    setState((current) => {
      if (!current) return current;
      const pois = preset.pois
        ? resolvePresetPois(preset, stationsBundle.stations)
        : current.pois;
      return {
        ...current,
        factorOrder: [...preset.factorOrder],
        factorOff: [...(preset.factorOff ?? [])],
        flatSize: preset.flatSize ?? current.flatSize,
        maxRent: null,
        maxPerBed: preset.maxPerBed ?? null,
        largeWalkMin: preset.largeWalkMin ?? null,
        lateWalkMin: preset.lateWalkMin ?? null,
        pois: withPoiWeights(pois),
        presetId: preset.id,
        view: "stations",
        constraintMode: "minutes",
        sortMode: "score",
        dimension: "2d",
        showStationDots: true,
        strictRent: false,
        selectedId: null,
        compareIds: [],
      };
    });
  };

  const toggleCompare = (id: string) => {
    setState((current) => {
      if (!current) return current;
      const exists = current.compareIds.includes(id);
      const compareIds = exists
        ? current.compareIds.filter((item) => item !== id)
        : [...current.compareIds, id].slice(-3);
      return { ...current, compareIds };
    });
  };

  const reorderPois = (from: number, to: number) => {
    setState((current) => {
      if (!current || from === to) return current;
      const pois = current.pois.slice();
      const [item] = pois.splice(from, 1);
      pois.splice(to, 0, item);
      return { ...current, pois: withPoiWeights(pois), presetId: null };
    });
  };

  const reorderFactors = (from: number, to: number) => {
    setState((current) => {
      if (!current || from === to) return current;
      const factorOrder = current.factorOrder.slice();
      const [item] = factorOrder.splice(from, 1);
      factorOrder.splice(to, 0, item);
      return { ...current, factorOrder, presetId: null };
    });
  };

  const openRanked = scores.filter((row) => !row.excluded);
  const candidateScoreRange = activeScoreRange(scores);
  const rankOf = (id: string) => {
    const index = openRanked.findIndex((row) => row.id === id);
    return index < 0 ? null : index + 1;
  };
  const searchActive = candidateQuery.trim().length > 0;
  const candidateRows = (() => {
    if (!searchActive) {
      return scores
        .slice(0, state.view === "boroughs" ? scores.length : 80)
        .map((row) => ({ row, rank: rankOf(row.id) }));
    }
    const matches = scores.filter((row) => placeNameMatches(row.name, candidateQuery));
    return [
      ...matches.filter((row) => !row.excluded).map((row) => ({ row, rank: rankOf(row.id) })),
      ...matches.filter((row) => row.excluded).map((row) => ({ row, rank: null as number | null })),
    ];
  })();

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="mark">L</div>
          <div>
            <h1>Where should I live?</h1>
            <p className="lede">
              Score London station hubs and boroughs from commute, rent per bed, groceries,
              safety, character and scenery, green cover, and Zone 1 access. The site uses local public data only.
            </p>
          </div>
        </div>
        <div className="top-actions">
          <button
            className="ghost"
            type="button"
            onClick={() => {
              if (!city || !stationsBundle) return;
              setState(starterState(city, stationsBundle.stations));
              setSidebarTab("candidates");
            }}
          >
            Reset
          </button>
          <button
            className="ghost"
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(window.location.href);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            }}
          >
            {copied ? "Link copied" : "Copy share link"}
          </button>
          <button
            className="info-button"
            type="button"
            aria-label="About the data and method"
            title="About the data and method"
            onClick={() => aboutRef.current?.showModal()}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 11v6" />
              <path d="M12 7h.01" />
            </svg>
          </button>
        </div>
      </header>

      <div className="layout">
        <section className="map-wrap">
          <MapErrorBoundary>
            <MapView
              city={city}
              geometry={geometry}
              zones={zones}
              stations={stationsBundle.stations}
              stores={groceries.stores}
              scores={scores}
              pois={state.pois}
              selectedId={state.selectedId}
              hoverId={hoverId}
              placing={placing}
              view={state.view}
              postcodeDistricts={postcodeDistricts}
              postcodeRents={postcodeRents}
              postcodeSize={postcodeSize}
              showPostcodeZones={showPostcodeZones}
              showBoundaries
              showStationDots={state.showStationDots}
              showGroceries={groceryOverlay}
              strictRent={Boolean(state.strictRent)}
              rentLegend={rentOverlay}
              rentMarkers={stationRentMarkers}
              hoverRentMarkerId={hoverRentMarkerId}
              selectedRentMarkerId={selectedRentMarkerId}
              rentRadius={stationRentRadius}
              cultureLegend={cultureOverlay}
              cultureBuildings={cultureOverlay ? culturePlace.buildings : []}
              cultureAreas={cultureOverlay ? culturePlace.areas : []}
              cultureOutline={cultureOutline}
              selectedCultureId={selectedCultureId}
              hoverCultureId={hoverCultureId}
              cultureFocusNonce={cultureFocusNonce}
              overlayFitKey={
                groceryOverlay
                  ? `grocery:${selected?.id ?? ""}`
                  : rentOverlay
                    ? `rent:${selected?.id ?? ""}:${rentView}:${state.strictRent ? "strict" : "open"}`
                    : cultureOverlay
                      ? `culture:${selected?.id ?? ""}:${cultureBundle ? "1" : "0"}`
                      : ""
              }
              selectedStoreId={selectedStoreId}
              hoverStoreId={hoverStoreId}
              onSelectStore={(id) => {
                setDetailTab("groceries");
                setSelectedStoreId(id);
              }}
              onHoverStore={setHoverStoreId}
              onSelectRentMarker={setSelectedRentMarkerId}
              onHoverRentMarker={setHoverRentMarkerId}
              onSelectCulture={setSelectedCultureId}
              onHoverCulture={setHoverCultureId}
              dimension={state.dimension}
              focusMode={focusMode}
              focusNonce={focusNonce}
              routes={drawnRoutes.lines}
              routeChanges={drawnRoutes.changes}
              routeBounds={drawnRoutes.bounds}
              routeFitKey={`${state.selectedId ?? ""}:${routePoiId}:${detailTab}:${Object.keys(streetRoutes).length}`}
              fitPlace={detailTab !== "routes"}
              flowMode={sidebarTab === "lines" && !state.selectedId}
              flowEdges={flowMap.geojson}
              flowBase={flowMap.baseGeojson}
              flowStations={flowStations}
              flowHubs={flowHubs}
              flowBounds={flowBounds}
              flowFitKey={`${flowScope}:${flowPoiId ?? "all"}:${flowWeightScore}:${flowMap.tripCount}:${flowMap.geojson.features.length}`}
              highlightLine={hoverLine ?? highlightLine}
              topologyLoading={flowLoading || hubsLoading}
              topologyLoadLabel={hubsLoading && !flowLoading ? "Computing hubs…" : "Computing flow…"}
              onHighlightLine={(id) => {
                setHighlightHub(null);
                setHighlightLine((current) => {
                  const next = current === id ? null : id;
                  if (next) setTopologyTab("lines");
                  return next;
                });
              }}
              onHoverLine={setHoverLine}
              onSelectHub={(id) => {
                setHighlightLine(null);
                setHighlightHub((current) => {
                  const next = current === id ? null : id;
                  if (next) setTopologyTab("hubs");
                  return next;
                });
              }}
              onSelect={(id) => {
                rememberSidebar();
                setState((current) => (current ? { ...current, selectedId: id } : current));
              }}
              onHover={setHoverId}
              onPlace={(lat, lon) => addPoi({ name: "Dropped pin", lat, lon })}
              onMovePoi={(id, lat, lon) => setPoi(id, { lat, lon })}
              onViewCenter={(lat, lon) => setMapCenter({ lat, lon })}
            />
          </MapErrorBoundary>
          <div className="map-controls">
            <div className="segmented">
              <button
                type="button"
                className={state.view === "stations" ? "active" : ""}
                onClick={() => update({ view: "stations", selectedId: null, presetId: state.presetId })}
              >
                Stations
              </button>
              <button
                type="button"
                className={state.view === "boroughs" ? "active" : ""}
                onClick={() => update({ view: "boroughs", selectedId: null, presetId: state.presetId })}
              >
                Boroughs
              </button>
              <button
                type="button"
                className={state.view === "postcodes" ? "active" : ""}
                onClick={() => update({ view: "postcodes", selectedId: null, presetId: state.presetId })}
              >
                Postcodes
              </button>
            </div>
            <div className="segmented">
              <button
                type="button"
                className={state.dimension === "2d" ? "active" : ""}
                onClick={() => update({ dimension: "2d", presetId: state.presetId })}
              >
                2D
              </button>
              <button
                type="button"
                className={state.dimension === "3d" ? "active" : ""}
                onClick={() => update({ dimension: "3d", presetId: state.presetId })}
              >
                3D
              </button>
            </div>
            <button
              className="ghost map-chip"
              type="button"
              onClick={() => {
                setFocusMode("results");
                setFocusNonce((value) => value + 1);
              }}
            >
              Focus results
            </button>
            <button
              className="ghost map-chip"
              type="button"
              onClick={() => {
                setFocusMode("london");
                setFocusNonce((value) => value + 1);
              }}
            >
              All London
            </button>
            {state.view === "stations" && (
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={state.showStationDots}
                  onChange={(event) =>
                    update({ showStationDots: event.target.checked, presetId: state.presetId })
                  }
                />
                Station dots
              </label>
            )}
            {state.view === "postcodes" ? (
              <>
                <div className="segmented" role="tablist" aria-label="Postcode home size">
                  {(
                    [
                      ["room", "Room"],
                      ["oneBed", "1"],
                      ["twoBed", "2"],
                      ["threeBed", "3"],
                      ["fourBed", "4+"],
                    ] as Array<[HomeSize, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={postcodeSize === id ? "active" : ""}
                      onClick={() => setPostcodeSize(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={showPostcodeZones}
                    onChange={(event) => setShowPostcodeZones(event.target.checked)}
                  />
                  Zone outlines
                </label>
              </>
            ) : (
              <label
                className="toggle"
                title="Use listings inside this station's zone. A station needs at least 4 listings."
              >
                <input
                  type="checkbox"
                  checked={state.strictRent}
                  onChange={(event) =>
                    update({ strictRent: event.target.checked, presetId: state.presetId })
                  }
                />
                Strict rent
              </label>
            )}
          </div>
        </section>

        <aside
          className={`sidebar ${selected ? "detail-open" : "tabs-open"}`}
          ref={sidebarRef}
        >
          {selected ? (
            <PlaceDetail
              row={selected}
              scores={stationScores}
              rank={rankOf(selected.id)}
              openCount={openRanked.length}
              flatSize={state.flatSize}
              pois={scoredPois}
              weights={weights}
              sources={[...city.sources, ...groceries.sources].filter(
                (source) => source.id !== "ons-london-rent-2026q1",
              )}
              stations={stationsBundle.stations}
              groceryBuiltAt={groceries.builtAt}
              groceryStores={groceries.stores}
              rentView={rentView}
              strictRent={Boolean(state.strictRent)}
              rentCounts={stationRentCounts}
              rentListings={stationRentListings}
              rentSources={rentSources}
              rentReady={Boolean(rentListings) || Boolean(rentListingError)}
              rentMarkers={stationRentMarkers}
              selectedRentMarkerId={selectedRentMarkerId}
              hoverRentMarkerId={hoverRentMarkerId}
              onRentView={(view) => {
                setRentView(view);
                setSelectedRentMarkerId(null);
                setHoverRentMarkerId(null);
              }}
              onSelectRentMarker={setSelectedRentMarkerId}
              onHoverRentMarker={setHoverRentMarkerId}
              cultureReady={Boolean(cultureBundle) || Boolean(cultureError)}
              cultureBuildings={culturePlace.buildings}
              selectedCultureId={selectedCultureId}
              hoverCultureId={hoverCultureId}
              onSelectCulture={setSelectedCultureId}
              onFocusCulture={(entry) => {
                setSelectedCultureId(entry);
                setCultureFocusNonce((value) => value + 1);
              }}
              onHoverCulture={setHoverCultureId}
              scenicMin={scenicRange.min}
              scenicMax={scenicRange.max}
              commuteScoreMode={commuteScoreMode}
              commuteScorePoiId={commuteScorePoiId}
              onCommuteScoreMode={setCommuteScoreMode}
              onCommuteScorePoiId={setCommuteScorePoiId}
              selectedStoreId={selectedStoreId}
              hoverStoreId={hoverStoreId}
              onSelectStore={setSelectedStoreId}
              onHoverStore={setHoverStoreId}
              compareIds={state.compareIds}
              viewRows={scores}
              tab={detailTab}
              routePoiId={routePoiId}
              streetRoutes={streetRoutes}
              graph={graph ?? buildGraphIndex(stationsBundle.stations, graphData, busGraph)}
              searches={poiSearchById}
              accessMinutes={selected.station ? (graphData?.assumptions.stationAccessMinutes ?? 6) : 0}
              onHoverStation={setHoverId}
              onTab={setDetailTab}
              onRoutePoi={setRoutePoiId}
              onClose={() => update({ selectedId: null, presetId: state.presetId })}
              onSelect={(id) =>
                update({
                  selectedId: id,
                  view: stationsBundle.stations.some((station) => station.id === id)
                    ? "stations"
                    : state.view,
                  presetId: state.presetId,
                })
              }
              onToggleCompare={() => toggleCompare(selected.id)}
            />
          ) : (
          <>
          <div className="detail-tabs sidebar-tabs" role="tablist" aria-label="Sidebar sections">
            {(
              [
                ["candidates", `Candidates (${openRanked.length})`],
                ["places", "Places"],
                ["priorities", "Priorities"],
                ["rent", "Rent"],
                ["lines", "Topology"],
                ["presets", "Presets"],
              ] as Array<[typeof sidebarTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={sidebarTab === id}
                className={sidebarTab === id ? "active" : ""}
                onClick={() => {
                  rememberSidebar();
                  setSidebarTab(id);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="sidebar-tab-panel" ref={tabPanelRef}>
          {sidebarTab === "presets" && (
          <section className="card">
            <h2>Presets</h2>
            <div className="presets">
              {PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset ${state.presetId === preset.id ? "active" : ""}`}
                  onClick={() => applyPreset(preset.id)}
                >
                  <span className="preset-icon" aria-hidden="true">
                    {preset.icon}
                  </span>
                  <span>
                    <strong>{preset.name}</strong>
                    <small>{preset.summary}</small>
                  </span>
                </button>
              ))}
            </div>
          </section>
          )}

          {sidebarTab === "places" && (
          <section className="card">
            <h2>Places and travel limits</h2>
            <p className="muted">
              Drag a place, or use the arrows, to set its priority. The first place has the
              highest weight. The score uses the fastest allowed mode.
            </p>
            <div className="segmented">
              <button
                type="button"
                className={state.constraintMode === "minutes" ? "active" : ""}
                onClick={() => update({ constraintMode: "minutes", presetId: state.presetId })}
              >
                Minutes
              </button>
              <button
                type="button"
                className={state.constraintMode === "km" ? "active" : ""}
                onClick={() => update({ constraintMode: "km", presetId: state.presetId })}
              >
                Km
              </button>
            </div>
            <label className="field">
              Search places
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onFocus={() => warmGazetteer()}
                placeholder="Castle Climbing, Dishoom, SW9 9, or a map link"
              />
            </label>
            {pasteNote ? <p className="hint">{pasteNote}</p> : null}
            {pastePoint ? (
              <div className="paste-confirm">
                <p>
                  {pastePoint.name}
                  <span className="muted">
                    {" "}
                    · {pastePoint.lat.toFixed(5)}, {pastePoint.lon.toFixed(5)}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => addPoi({ name: pastePoint.name, lat: pastePoint.lat, lon: pastePoint.lon })}
                >
                  Add this point
                </button>
              </div>
            ) : null}
            {gazetteerHits.length > 0 && (
              <div className="search-results">
                {gazetteerHits.map((place) => (
                  <button
                    key={`${place.source}-${place.kind}-${place.name}-${place.lat}-${place.lon}`}
                    type="button"
                    onClick={() => addPoi({ name: place.name, lat: place.lat, lon: place.lon })}
                  >
                    <span className="search-icon" aria-hidden="true">
                      {gazetteerIcon(place.kind)}
                    </span>
                    <span className="search-copy">
                      <strong>{place.name}</strong>
                      <span className="muted">
                        {[gazetteerPlaceLine(place), gazetteerSource(place.source)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            {gazetteerHits.length === 0 && stationMatches.length > 0 && !pastePoint && !pasteNote && (
              <div className="search-results">
                {stationMatches.map((place) => (
                  <button
                    key={`${place.kind}-${place.id}`}
                    type="button"
                    onClick={() => addPoi({ name: place.name, lat: place.lat, lon: place.lon })}
                  >
                    {place.name}
                    <span className="muted">
                      {" "}
                      · {place.kind}
                      {place.borough ? ` · ${place.borough}` : ""}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {gazetteerBusy && query.trim().length >= 2 && gazetteerHits.length === 0 && !pastePoint ? (
              <p className="hint">Search the London place index…</p>
            ) : null}
            <div className="row" style={{ marginTop: 8 }}>
              <button className="ghost" type="button" onClick={() => setPlacing((value) => !value)}>
                {placing ? "Cancel map click" : "Place pin on map"}
              </button>
            </div>
            {placing ? (
              <label className="field">
                Paste a map link or coordinates
                <input
                  placeholder="51.5074, -0.1278 or a Google Maps URL"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
            ) : null}
            {state.pois.every((poi) => !poiIsOn(poi)) ? (
              <p className="hint">All places are off. The score uses the other factors. Turn a place on to use commute again.</p>
            ) : null}
            {state.pois.map((poi, index) => (
              <div
                className={`poi${poiIsOn(poi) ? "" : " off"}`}
                key={poi.id}
                draggable
                onDragStart={() => setDragPoi(index)}
                onDragOver={(event: DragEvent) => event.preventDefault()}
                onDrop={() => {
                  if (dragPoi != null) reorderPois(dragPoi, index);
                  setDragPoi(null);
                }}
              >
                <div className="poi-body">
                <div className="priority-head">
                  <span className="priority-rank">{index + 1}</span>
                  <label className="field">
                    Name
                    <input
                      value={poi.name}
                      aria-label="Pin name"
                      onChange={(event) => setPoi(poi.id, { name: event.target.value })}
                    />
                  </label>
                  <div className="nudge">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Move ${poi.name} up`}
                      title={`Move ${poi.name} up`}
                      onClick={() =>
                        setState((current) =>
                          current
                            ? {
                                ...current,
                                presetId: null,
                                pois: withPoiWeights(moveItem(current.pois, index, -1)),
                              }
                            : current,
                        )
                      }
                    >
                      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                        <path d="M6 14l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Move ${poi.name} down`}
                      title={`Move ${poi.name} down`}
                      onClick={() =>
                        setState((current) =>
                          current
                            ? {
                                ...current,
                                presetId: null,
                                pois: withPoiWeights(moveItem(current.pois, index, 1)),
                              }
                            : current,
                        )
                      }
                    >
                      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                        <path d="M6 10l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" />
                      </svg>
                    </button>
                  </div>
                </div>
                <p className="place-location">{placeLocationLabel(poi, stationsBundle.stations)}</p>
                <p className="weight-note">
                  {poiIsOn(poi)
                    ? `${rocPercent(
                        state.pois.filter(poiIsOn).length,
                        state.pois.filter(poiIsOn).findIndex((item) => item.id === poi.id),
                      )}% of the commute score`
                    : "Off. This place stays in the list and does not affect the score."}
                </p>
                <div className="poi-tools">
                  <ModeToggles
                    modes={poi.modes}
                    onChange={(modes) => setPoi(poi.id, { modes })}
                  />
                  <label className="field minutes-field">
                    {state.constraintMode === "minutes" ? "Max minutes" : "Max km"}
                    <LimitInput
                      min={0}
                      step={state.constraintMode === "minutes" ? 1 : 0.5}
                      placeholder="Any"
                      value={
                        state.constraintMode === "minutes"
                          ? poi.maxTravelMin
                          : poi.maxDistanceKm
                      }
                      ariaLabel="Maximum travel limit"
                      onApply={(value) => {
                        if (state.constraintMode === "minutes") {
                          setPoi(poi.id, { maxTravelMin: value });
                        } else {
                          setPoi(poi.id, { maxDistanceKm: value });
                        }
                      }}
                    />
                  </label>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`Remove ${poi.name}`}
                    title={`Remove ${poi.name}`}
                    onClick={() =>
                      setState((current) =>
                        current
                          ? {
                              ...current,
                              pois: withPoiWeights(
                                current.pois.filter((item) => item.id !== poi.id),
                              ),
                            }
                          : current,
                      )
                    }
                  >
                    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2" />
                    </svg>
                  </button>
                </div>
                </div>
                <button
                  type="button"
                  className="poi-check"
                  role="switch"
                  aria-checked={poiIsOn(poi)}
                  aria-label={`${poiIsOn(poi) ? "Turn off" : "Turn on"} ${poi.name}`}
                  title={poiIsOn(poi) ? `${poi.name} is on` : `${poi.name} is off`}
                  onClick={() => setPoi(poi.id, { enabled: !poiIsOn(poi) })}
                >
                  {poiIsOn(poi) ? (
                    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                      <path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" strokeWidth="2.6" />
                    </svg>
                  ) : null}
                </button>
              </div>
            ))}
          </section>
          )}

          {sidebarTab === "priorities" && (
          <section className="card">
            <h2>Score priority</h2>
            <p className="muted">
              Drag a factor, or use the arrows. Rank-order centroid weights set the percent.
              Turn a factor off to leave it out of the score.
            </p>
            {state.factorOrder.map((factorId, index) => {
              const off = state.factorOff.includes(factorId);
              const activeIndex = state.factorOrder
                .filter((id) => !state.factorOff.includes(id))
                .indexOf(factorId);
              const activeCount = state.factorOrder.length - state.factorOff.length;
              return (
                <div
                  className={`priority-row ${off ? "off" : ""}`}
                  key={factorId}
                  draggable
                  onDragStart={() => setDragFactor(index)}
                  onDragOver={(event: DragEvent) => event.preventDefault()}
                  onDrop={() => {
                    if (dragFactor != null) reorderFactors(dragFactor, index);
                    setDragFactor(null);
                  }}
                >
                  <span className="priority-rank">{index + 1}</span>
                  <div>
                    <strong title={FACTOR_TOOLTIPS[factorId]}>{FACTOR_LABELS[factorId]}</strong>
                    <div className="weight-note">
                      {off ? "Off" : `${rocPercent(activeCount, activeIndex)}%`}
                    </div>
                  </div>
                  <div className="nudge">
                    <button
                      type="button"
                      className="ghost"
                      aria-label={`Move ${FACTOR_LABELS[factorId]} up`}
                      onClick={() =>
                        update({
                          factorOrder: moveItem(state.factorOrder, index, -1),
                          presetId: null,
                        })
                      }
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      aria-label={`Move ${FACTOR_LABELS[factorId]} down`}
                      onClick={() =>
                        update({
                          factorOrder: moveItem(state.factorOrder, index, 1),
                          presetId: null,
                        })
                      }
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() =>
                        update({
                          factorOff: off
                            ? state.factorOff.filter((id) => id !== factorId)
                            : [...state.factorOff, factorId],
                          presetId: null,
                        })
                      }
                    >
                      {off ? "Use" : "Off"}
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
          )}

          {sidebarTab === "rent" && (
          <section className="card rent-card">
            <h2>Home size and rent</h2>
            <label className="rent-row">
              <span className="rent-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18">
                  <path
                    fill="currentColor"
                    d="M4 11h16v8H4zm1-4h3v3H5zm5 0h4v3h-4zm6 0h3v3h-3zM7 4h10v2H7z"
                  />
                </svg>
              </span>
              <span className="rent-label">Home size</span>
              <select
                value={state.flatSize}
                onChange={(event) => update({ flatSize: event.target.value as HomeSize })}
              >
                {Object.entries(HOME_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="rent-row">
              <span className="rent-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18">
                  <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2" />
                  <path
                    fill="currentColor"
                    d="M12.8 7.2h-1.5v1.1c-1.3.2-2.2 1-2.2 2.2 0 1.4 1.1 2 2.5 2.4 1 .3 1.4.6 1.4 1.1 0 .6-.5.9-1.3.9-.9 0-1.5-.4-1.8-1.1l-1.4.6c.4 1.1 1.4 1.8 2.8 2v1.2h1.5v-1.2c1.4-.2 2.4-1.1 2.4-2.4 0-1.5-1.1-2.1-2.6-2.5-.9-.2-1.3-.5-1.3-1 0-.5.4-.8 1.1-.8.7 0 1.2.3 1.5.9l1.3-.6c-.4-.9-1.2-1.5-2.4-1.7z"
                  />
                </svg>
              </span>
              <span className="rent-label">
                Max per bed
                <button
                  className="info-dot"
                  type="button"
                  title="A place stays open when the lower of its typical rent per bed and its lower quartile is within this cap. The lower quartile is the cheaper quarter of the listings."
                  aria-label="How the rent cap works"
                >
                  i
                </button>
              </span>
              <LimitInput
                min={0}
                value={state.maxPerBed}
                ariaLabel="Maximum rent per bed"
                suffix="/mo"
                onApply={(value) => update({ maxPerBed: value })}
              />
            </label>
            <label className="rent-row">
              <span className="rent-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18">
                  <path
                    fill="currentColor"
                    d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM3 4h2l1 2h13l-2 8H8L6.2 6H3zm6.2 8h6.9l1.2-5H8.1z"
                  />
                </svg>
              </span>
              <span className="rent-label">
                Big supermarket
                <button
                  className="info-dot"
                  type="button"
                  title="Keep a place only when a large supermarket is within this walk."
                  aria-label="How the supermarket limit works"
                >
                  i
                </button>
              </span>
              <LimitInput
                min={1}
                value={state.largeWalkMin}
                ariaLabel="Big supermarket walk minutes"
                suffix="min walk"
                onApply={(value) => update({ largeWalkMin: value })}
              />
            </label>
            <label className="rent-row">
              <span className="rent-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18">
                  <path
                    fill="currentColor"
                    d="M14.5 3.1A8.5 8.5 0 1 0 21 14.2 7 7 0 0 1 14.5 3.1z"
                  />
                </svg>
              </span>
              <span className="rent-label">
                Open late
                <button
                  className="info-dot"
                  type="button"
                  title="Keep a place only when a store that stays open until midnight or 24 hours is within this walk."
                  aria-label="How the late store limit works"
                >
                  i
                </button>
              </span>
              <LimitInput
                min={1}
                value={state.lateWalkMin}
                ariaLabel="Late store walk minutes"
                suffix="min walk"
                onApply={(value) => update({ lateWalkMin: value })}
              />
            </label>
          </section>
          )}

          {sidebarTab === "candidates" && (
          <>
          <section className="card">
            <h2>{state.view === "boroughs" ? "Ranked boroughs" : "Ranked stations"}</h2>
            {state.view === "postcodes" ? (
              <p className="hint">Postcodes shows listing rents. It does not change this ranking.</p>
            ) : null}
            <label className="field candidate-search">
              {state.view === "boroughs" ? "Search boroughs" : "Search stations"}
              <input
                value={candidateQuery}
                onChange={(event) => setCandidateQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setCandidateQuery("");
                    return;
                  }
                  if (event.key !== "Enter") return;
                  const top = candidateRows[0]?.row;
                  if (!top) return;
                  rememberSidebar();
                  setState((current) =>
                    current ? { ...current, selectedId: top.id } : current,
                  );
                }}
                placeholder={state.view === "boroughs" ? "Camden, Hackney…" : "Oval, King's Cross…"}
                aria-label={state.view === "boroughs" ? "Search boroughs" : "Search stations"}
              />
            </label>
            <div className="poi-chips place-toggles" role="group" aria-label="Place switches">
              {state.pois.map((poi) => (
                <button
                  key={poi.id}
                  type="button"
                  className={poiIsOn(poi) ? "active" : "off"}
                  aria-pressed={poiIsOn(poi)}
                  onClick={() => setPoi(poi.id, { enabled: !poiIsOn(poi) })}
                >
                  {poi.name}
                </button>
              ))}
            </div>
            {scoredPois.length === 0 ? (
              <p className="hint">All places are off. Turn a place on to use commute limits and routes.</p>
            ) : null}
            <label className="field">
              Sort
              <select
                value={state.sortMode}
                onChange={(event) =>
                  update({
                    sortMode: event.target.value === "rentPerBed" ? "rentPerBed" : "score",
                    presetId: state.presetId,
                  })
                }
              >
                <option value="score">Score</option>
                <option value="rentPerBed">Price per bed</option>
              </select>
            </label>
            <p className="muted">
              Muted rows fail a hard limit. A Pareto mark means no other open place is better on
              every active factor.
              {state.view !== "boroughs" && !searchActive ? " The list shows the first 80 rows." : ""}
              {searchActive ? " Search looks through every place and keeps the original rank." : ""}
            </p>
            <div className="rank">
              {searchActive && candidateRows.length === 0 ? (
                <p className="hint">No matches</p>
              ) : null}
              {candidateRows.map(({ row, rank }) => (
                <button
                  key={row.id}
                  type="button"
                  className={`rank-item ${row.excluded ? "excluded" : ""} ${
                    state.selectedId === row.id || hoverId === row.id ? "active" : ""
                  }`}
                  onMouseEnter={() => setHoverId(row.id)}
                  onMouseLeave={() => setHoverId(null)}
                  onClick={() => {
                    rememberSidebar();
                    setState((current) =>
                      current ? { ...current, selectedId: row.id } : current,
                    );
                  }}
                >
                  <span className="rank-index">{rank ?? "–"}</span>
                  <span className="rank-body">
                    <span className="rank-title">
                      <span className="rank-name" title={row.name}>
                        {row.name}
                      </span>
                      {row.pareto ? <span className="badge">Pareto</span> : null}
                    </span>
                    {row.excluded ? (
                      <small className="muted">{row.exclusionReasons[0] ?? "Excluded"}</small>
                    ) : (
                      <>
                        <span className="rank-rent">
                          <span className="rank-rent-value">{rentRangeLabel(row)}</span>
                          {row.rentConfidence ? (
                            <span className={`badge confidence-${row.rentConfidence.toLowerCase()}`}>
                              {row.rentConfidence}
                            </span>
                          ) : null}
                        </span>
                        <span className="rank-places">
                          {scoredPois.map((poi) => {
                            const journey = row.poiJourneys.find((item) => item.poiId === poi.id);
                            const best = journey?.journey.best ?? null;
                            const over =
                              best != null &&
                              ((state.constraintMode === "minutes" &&
                                poi.maxTravelMin != null &&
                                best.minutes > poi.maxTravelMin) ||
                                (state.constraintMode === "km" &&
                                  poi.maxDistanceKm != null &&
                                  (journey?.edgeKm ?? 0) > poi.maxDistanceKm));
                            return (
                              <span
                                key={poi.id}
                                className={`rank-place ${over ? "over" : ""}`}
                                title={`${poi.name}: ${best ? `${Math.round(best.minutes)} min` : "no time"}`}
                              >
                                <span className="rank-place-name">{poi.name}</span>
                                <span className="rank-minutes">{best ? `${Math.round(best.minutes)} min` : "—"}</span>
                                {best ? (
                                  <span className="rank-mode" title={best.mode}>
                                    <RankModeIcon mode={best.mode} />
                                  </span>
                                ) : (
                                  <span className="rank-mode" />
                                )}
                              </span>
                            );
                          })}
                        </span>
                      </>
                    )}
                  </span>
                  <span
                    className="score-pill"
                    style={
                      row.excluded
                        ? undefined
                        : {
                            color: scoreColour(row.score, false, candidateScoreRange),
                            background: `color-mix(in srgb, ${scoreColour(row.score, false, candidateScoreRange)} 16%, white)`,
                          }
                    }
                  >
                    {row.excluded ? "Out" : row.score.toFixed(1)}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {compareRows.length >= 2 && <ComparePanel rows={compareRows} />}
          </>
          )}

          {sidebarTab === "lines" && (
          <section className="card">
            <h2>Network topology</h2>
            <p className="hint">Fastest transit paths from each station to the pins. Colour shows how much each edge is used.</p>
            <div className="segmented" role="group" aria-label="Station scope">
              <button
                type="button"
                className={flowScope === "candidates" ? "active" : ""}
                onClick={() => setFlowScope("candidates")}
              >
                Candidates
              </button>
              <button
                type="button"
                className={flowScope === "all" ? "active" : ""}
                onClick={() => setFlowScope("all")}
              >
                All London
              </button>
            </div>
            <label className="toggle flow-toggle">
              <input
                type="checkbox"
                checked={flowWeightScore}
                onChange={(event) => setFlowWeightScore(event.target.checked)}
              />
              Weight by score
            </label>
            <div className="poi-chips" role="group" aria-label="Place filter">
              <button
                type="button"
                className={flowPoiId ? "" : "active"}
                onClick={() => setFlowPoiId(null)}
              >
                All
              </button>
              {state.pois.filter(poiIsOn).map((poi) => (
                <button
                  key={poi.id}
                  type="button"
                  className={flowPoiId === poi.id ? "active" : ""}
                  onClick={() => setFlowPoiId(poi.id)}
                >
                  {poi.name}
                </button>
              ))}
            </div>
            <p className="hint">
              {flowScope === "candidates"
                ? `${stationScores.filter((row) => !row.excluded).length} stations, ${flowMap.tripCount} trips`
                : `${stationScores.length} stations, ${flowMap.tripCount} trips`}
            </p>
            <div className="segmented topology-subtabs" role="tablist" aria-label="Topology sections">
              {(
                [
                  ["lines", "Lines"],
                  ["hubs", "Hubs"],
                  ["stats", "Stats"],
                ] as Array<[typeof topologyTab, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={topologyTab === id}
                  className={topologyTab === id ? "active" : ""}
                  onClick={() => setTopologyTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            {flowLoading || hubsLoading ? (
              <p className="topology-loading" role="status">
                <span className="spinner" aria-hidden="true" />
                {hubsLoading ? "Computing hubs…" : "Computing flow…"}
              </p>
            ) : null}
            {topologyTab === "lines" && !flowLoading ? (
              <>
                <h3>Ranked lines</h3>
                <div className="flow-list">
                  {flowMap.lines.map((line) => (
                    <button
                      key={line.id}
                      type="button"
                      className={`flow-row${(hoverLine ?? highlightLine) === line.id ? " active" : ""}`}
                      onMouseEnter={() => setHoverLine(line.id)}
                      onMouseLeave={() => setHoverLine(null)}
                      onClick={() => {
                        setHighlightHub(null);
                        setHighlightLine((current) => (current === line.id ? null : line.id));
                      }}
                    >
                      <i className="flow-swatch" style={{ background: line.colour }} />
                      <span className="flow-main">
                        <strong>{line.name}</strong>
                        <span className="flow-bar">
                          <i style={{ width: `${Math.max(line.share * 100, 2)}%`, background: line.colour }} />
                        </span>
                      </span>
                      <span className="flow-share">{Math.round(line.share * 100)}%</span>
                    </button>
                  ))}
                </div>
                {highlightLine ? (
                  <div className="hub-dependents">
                    <h3>Stations that use this line</h3>
                    {listedLineStations.length ? (
                      <div className="flow-list">
                        {listedLineStations.map((station) => (
                          <button
                            key={station.id}
                            type="button"
                            className="flow-station-row"
                            onClick={() => {
                              rememberSidebar();
                              setState((current) =>
                                current ? { ...current, selectedId: station.id } : current,
                              );
                            }}
                          >
                            <span className="flow-main">
                              <strong>{station.name}</strong>
                              <span>
                                Rank {station.rank} · {station.score.toFixed(1)}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="hint">No station in this view uses this line.</p>
                    )}
                    {flowScope === "all" && selectedLineStations.length > listedLineStations.length ? (
                      <p className="hint">
                        Showing {listedLineStations.length} of {selectedLineStations.length} stations.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}
            {topologyTab === "hubs" && !hubsLoading ? (
              <>
                <h3>Key hubs</h3>
                {!hubsLoading && keyHubs.length === 0 ? (
                  <p className="hint">No trip changes in this view.</p>
                ) : null}
                <div className="flow-list">
                  {keyHubs.slice(0, HUB_LIST_LIMIT).map((hub) => (
                    <div key={hub.id} className="hub-block">
                      <button
                        type="button"
                        className={`flow-hub-row${highlightHub === hub.id ? " active" : ""}${
                          (hoverLine ?? highlightLine) && !hubOnLine(hub, hoverLine ?? highlightLine ?? "")
                            ? " dim"
                            : ""
                        }`}
                        onClick={() => {
                          setHighlightLine(null);
                          setHighlightHub((current) => (current === hub.id ? null : hub.id));
                        }}
                      >
                        <span className="flow-main">
                          <strong>{hub.name}</strong>
                          <span>
                            {hub.lineNames.join(", ") || "No listed lines"}
                            {" · "}
                            {Math.round(hub.throughShare * 100)}% of trips change here
                          </span>
                        </span>
                      </button>
                      {highlightHub === hub.id ? (
                        <div className="hub-dependents">
                          <h3>Stations that depend on this hub</h3>
                          {listedLineStations.length ? (
                            <div className="flow-list">
                              {listedLineStations.map((station) => (
                                <button
                                  key={station.id}
                                  type="button"
                                  className="flow-station-row"
                                  onClick={() => {
                                    rememberSidebar();
                                    setState((current) =>
                                      current ? { ...current, selectedId: station.id } : current,
                                    );
                                  }}
                                >
                                  <span className="flow-main">
                                    <strong>{station.name}</strong>
                                    <span>
                                      Rank {station.rank} · {station.score.toFixed(1)}
                                    </span>
                                  </span>
                                </button>
                              ))}
                            </div>
                          ) : (
                            <p className="hint">No station in this view depends on this hub.</p>
                          )}
                          {flowScope === "all" && selectedLineStations.length > listedLineStations.length ? (
                            <p className="hint">
                              Showing {listedLineStations.length} of {selectedLineStations.length} stations.
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
            {topologyTab === "stats" && !flowLoading ? (
              <>
                {flowMap.busRoutes.length ? (
                  <>
                    <h3>Top bus routes</h3>
                    <ul className="flow-plain">
                      {flowMap.busRoutes.map((line) => (
                        <li key={line.id}>
                          {line.name} · {Math.round(line.share * 100)}%
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
                <h3>Busiest corridors</h3>
                <ul className="flow-plain">
                  {flowMap.corridors.map((corridor) => (
                    <li key={`${corridor.line}:${corridor.fromName}:${corridor.toName}`}>
                      {corridor.name}, {corridor.fromName} to {corridor.toName}
                      {" · "}
                      {Math.round(corridor.share * 100)}% peak
                    </li>
                  ))}
                </ul>
                <h3>Interchanges</h3>
                <ul className="flow-plain">
                  {flowMap.interchanges.map((stop) => (
                    <li key={stop.id}>
                      {stop.name} · {Math.round(stop.share * 100)}%
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
          )}

          </div>
          </>
          )}
        </aside>
      </div>
      <dialog
        ref={aboutRef}
        className="about-dialog sources"
        aria-labelledby="about-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) aboutRef.current?.close();
        }}
      >
        <div className="about-body">
            <div className="about-head">
              <h2 id="about-title">Sources and method</h2>
              <button type="button" className="ghost" onClick={() => aboutRef.current?.close()}>
                Close
              </button>
            </div>
            <p>
              The compound score is a weighted mean of factor scores, scaled from 0 to 100.
              Factor weights and place weights use rank-order centroid weights from the priority
              lists. Proximity uses the fastest allowed mode and a decay of 1 / (1 + minutes / 20).
              Walking uses 4.8 km/h. Cycling uses 15.5 km/h. Both multiply straight-line distance
              by 1.25. Transit uses the bundled station graph.
              Green cover uses the green share of the station zone and the walk to the nearest sizeable public park.
              Zone 1 access uses the average transit time to Zone 1 stations and the share of those stations within 30 minutes.
              Character and scenery combines listed-building density, conservation-area cover, and predicted scenicness.
              The Topology tab adds the fastest transit path from each station to each pin.
              It weights each trip by the pin priority. It can also weight each trip by the station score.
            </p>
            <p>
              The grocery index uses Geolytix store points and OpenStreetMap hours. A missing OSM
              hour uses labelled typical brand hours. The index gives the largest weight to the
              walk to the nearest large store.
            </p>
            <p>
              Rent is the median of the trimmed asking rents for the chosen home size. The build
              moves older asking rents to November 2026 with the ONS London private rent price
              index. A station uses listings within 800 m. When Strict rent is on, a station uses
              listings inside its zone. A borough uses listings inside the borough. A place needs
              at least 4 listings of that size. The rent check uses the lower of the typical rent
              and the lower quartile.
            </p>
            <p>
              The Postcodes view colours each postcode district by the median rent per bed of the
              listings inside that district. A district with fewer than 4 listings stays grey.
              This view does not change scores, commutes, or the ranking. District outlines come
              from Wikipedia, via the missinglink/uk-postcode-polygons GeoJSON dump, under the
              Creative Commons Attribution-ShareAlike 3.0 licence.
            </p>
            <ul>
              {[...city.sources, ...groceries.sources]
                .filter((source) => source.id !== "ons-london-rent-2026q1")
                .map((source) => (
                <li key={source.id}>
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.title}
                  </a>
                  {" · "}
                  {source.vintage}. {source.notes}
                </li>
              ))}
            </ul>
            <p>
              The Places search uses a curated local London index. The app loads the index when you
              focus the search box. The search does not call an online geocoder. The build keeps
              stations, areas, roads, postcodes, and the categories that people search for when they
              choose a place. It ranks a place higher when the place has a Wikipedia or Wikidata
              link, a high Overture confidence, or a match in more than one source.
            </p>
            <ul>
              <li>TfL station names and coordinates, from the bundled station file.</li>
              <li>OS Open Names, Open Government Licence v3.0. Contains OS data © Crown copyright and database right 2026.</li>
              <li>OS Code-Point Open postcodes and districts, Open Government Licence v3.0. Contains OS data © Crown copyright and database right 2026.</li>
              <li>OpenStreetMap named places in Greater London, Open Database Licence. © OpenStreetMap contributors.</li>
              <li>Overture Maps Places release 2026-12-16.0, CDLA-Permissive-2.0. © Overture Maps Foundation.</li>
              <li>Foursquare Open Source Places, Apache License 2.0. The local extract uses the public 2025-02-06 release.</li>
            </ul>
            <p>Grocery build date: {groceries.builtAt}.</p>
          </div>
      </dialog>
    </div>
  );
}


function ComparePanel({ rows }: { rows: AreaScore[] }) {
  return (
    <section className="card compare">
      <h2>Compare places</h2>
      <table>
        <thead>
          <tr>
            <th>Measure</th>
            {rows.map((row) => (
              <th key={row.id}>{row.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Score</td>
            {rows.map((row) => (
              <td key={row.id}>{row.excluded ? "Excluded" : row.score.toFixed(1)}</td>
            ))}
          </tr>
          <tr>
            <td>£/bed/mo</td>
            {rows.map((row) => (
              <td key={row.id}>{money(row.rentPerBed)}</td>
            ))}
          </tr>
          <tr>
            <td>Grocery index</td>
            {rows.map((row) => (
              <td key={row.id}>{row.grocery ? row.grocery.index.toFixed(1) : "—"}</td>
            ))}
          </tr>
        </tbody>
      </table>
    </section>
  );
}
