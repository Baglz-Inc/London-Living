import { useEffect, useMemo, useRef, useState } from "react";
import {
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  type GeoJSONSource,
  type MapLayerMouseEvent,
} from "maplibre-gl";
import type { GroceryStore } from "../city/grocerySchema";
import type { BoroughGeometry, CityBundle, HomeSize, StationRecord } from "../city/schema";
import { activeScoreRange, formatScore, scoreColour, scoreHeight } from "../scoring/colour";
import { todayHours } from "../scoring/grocery";
import { GROCERY_BRAND_ORDER, brandById, groceryBrand } from "../scoring/groceryBrand";
import type { RentMarker } from "../scoring/rentListings";
import {
  areaCentroid,
  clusterBlendColour,
  cultureMarkerKind,
  listEntryUrl,
  MAP_GRADE_COLOUR,
  readableBuildingName,
  walkDistanceLabel,
  type CultureArea,
  type CultureBuilding,
  type ListedGrade,
} from "../scoring/culture";
import { haversineKm } from "../scoring/geo";
import { buildRims } from "../scoring/rims";
import type { AreaScore } from "../scoring/score";
import { nearestOpenStation, paintZones, type ZoneCollection } from "../scoring/zones";
import type { DimensionMode, Poi, ViewMode } from "../state/types";

interface MapViewProps {
  city: CityBundle;
  geometry: BoroughGeometry;
  zones: ZoneCollection;
  stations: StationRecord[];
  stores: GroceryStore[];
  scores: AreaScore[];
  pois: Poi[];
  selectedId: string | null;
  hoverId: string | null;
  placing: boolean;
  view: ViewMode;
  postcodeDistricts: GeoJSON.FeatureCollection | null;
  postcodeRents: Record<
    string,
    Record<HomeSize, { listingCount: number; perBed: number | null; perBedQ1: number | null; perBedQ3: number | null }>
  > | null;
  postcodeSize: HomeSize;
  showPostcodeZones: boolean;
  showBoundaries: boolean;
  showStationDots: boolean;
  showGroceries: boolean;
  strictRent: boolean;
  rentLegend: boolean;
  rentMarkers: RentMarker[];
  hoverRentMarkerId: string | null;
  selectedRentMarkerId: string | null;
  rentRadius: GeoJSON.FeatureCollection | null;
  cultureLegend: boolean;
  cultureBuildings: CultureBuilding[];
  cultureAreas: CultureArea[];
  cultureOutline: GeoJSON.FeatureCollection | null;
  selectedCultureId: number | null;
  hoverCultureId: number | null;
  cultureFocusNonce: number;
  overlayFitKey: string;
  selectedStoreId: string | null;
  hoverStoreId: string | null;
  dimension: DimensionMode;
  focusMode: "results" | "london";
  focusNonce: number;
  routes: GeoJSON.FeatureCollection;
  routeChanges: GeoJSON.FeatureCollection;
  routeBounds: [number, number, number, number] | null;
  routeFitKey: string;
  fitPlace: boolean;
  flowMode: boolean;
  flowEdges: GeoJSON.FeatureCollection;
  flowBase: GeoJSON.FeatureCollection;
  flowStations: GeoJSON.FeatureCollection;
  flowHubs: GeoJSON.FeatureCollection;
  flowBounds: [number, number, number, number] | null;
  flowFitKey: string;
  highlightLine: string | null;
  topologyLoading: boolean;
  topologyLoadLabel: string;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  onPlace: (lat: number, lon: number) => void;
  onMovePoi: (id: string, lat: number, lon: number) => void;
  onHighlightLine: (id: string | null) => void;
  onHoverLine: (id: string | null) => void;
  onSelectHub: (id: string | null) => void;
  onSelectStore: (id: string) => void;
  onHoverStore: (id: string | null) => void;
  onSelectRentMarker: (id: string) => void;
  onHoverRentMarker: (id: string | null) => void;
  onSelectCulture: (entry: number | null) => void;
  onHoverCulture: (entry: number | null) => void;
  onViewCenter?: (lat: number, lon: number) => void;
}

function rentColour(value: number, low: number, high: number): string {
  const span = high - low;
  const t = span <= 1 ? 0.5 : Math.max(0, Math.min(1, (value - low) / span));
  const stops = [
    [22, 163, 74],
    [234, 179, 8],
    [220, 38, 38],
  ];
  const scaled = t * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(scaled));
  const local = scaled - index;
  const a = stops[index];
  const b = stops[index + 1];
  const rgb = a.map((channel, i) => Math.round(channel + (b[i] - channel) * local));
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

function cultureGlyph(kind: "church" | "house" | "landmark" | "pin" | "column", star = false): string {
  if (kind === "church") {
    return `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M12 2v3M10.5 3.5h3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M12 5.2 7.2 9.2V20h9.6V9.2L12 5.2Z" fill="currentColor"/><path d="M10.4 20v-4.2h3.2V20" fill="#fffaf4"/></svg>`;
  }
  if (kind === "house") {
    return `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M4.5 11.2 12 5l7.5 6.2V20H4.5v-8.8Z" fill="currentColor"/><path d="M10 20v-5h4v5" fill="#fffaf4"/></svg>`;
  }
  if (kind === "landmark" || kind === "column") {
    return `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M5 8.2 12 4l7 4.2H5Z" fill="currentColor"/><path d="M7 9.4h2.1V18H7zm3.9 0h2.2V18h-2.2zm4 0H17V18h-2.1zM5.4 18.2h13.2V20H5.4z" fill="currentColor"/></svg>`;
  }
  if (star) {
    return `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M12 21s6.4-6.6 6.4-11A6.4 6.4 0 0 0 5.6 10c0 4.4 6.4 11 6.4 11Z" fill="currentColor"/><path d="m12 7.1.7 1.5 1.6.2-1.2 1.1.3 1.6L12 10.7l-1.4.8.3-1.6-1.2-1.1 1.6-.2.7-1.5Z" fill="#fffaf4"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M12 21s6.4-6.6 6.4-11A6.4 6.4 0 0 0 5.6 10c0 4.4 6.4 11 6.4 11Z" fill="currentColor"/><circle cx="12" cy="10" r="2.2" fill="#fffaf4"/></svg>`;
}

function gradeChipClass(grade: string): string {
  if (grade === "I") return "grade-i";
  if (grade === "II*") return "grade-iis";
  return "grade-ii";
}

function cultureWalkLine(walkM: number): string {
  const minutes = Math.max(1, Math.round(walkM / 80));
  return `${walkDistanceLabel(walkM)} · ${minutes} min walk`;
}

function buildingPopupHtml(building: CultureBuilding): string {
  const grade = building.grade;
  const star = grade === "I" ? "★ " : grade === "II*" ? "✦ " : "";
  return `<article class="culture-popup-card"><span class="grade-chip ${gradeChipClass(grade)}">${star}Grade ${escapeHtml(grade)}</span><h3>${escapeHtml(readableBuildingName(building.name))}</h3><p class="culture-popup-walk">${escapeHtml(cultureWalkLine(building.walkM))}</p><a class="culture-popup-link" href="${listEntryUrl(building.entry)}" target="_blank" rel="noreferrer">View on Historic England</a></article>`;
}

function areaPopupHtml(name: string): string {
  return `<article class="culture-popup-card"><span class="grade-chip conservation">Conservation area</span><h3>${escapeHtml(name)}</h3></article>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function postcodePopup(props: GeoJSON.GeoJsonProperties): string {
  const code = String(props?.code ?? "");
  const count = Number(props?.listingCount ?? 0);
  const median = props?.perBed == null || props.perBed === "" ? null : Number(props.perBed);
  const q1 = props?.perBedQ1 == null || props.perBedQ1 === "" ? null : Number(props.perBedQ1);
  const q3 = props?.perBedQ3 == null || props.perBedQ3 === "" ? null : Number(props.perBedQ3);
  const stations = String(props?.stations ?? "");
  const money = (value: number | null) =>
    value == null || !Number.isFinite(value) ? "none" : `£${Math.round(value).toLocaleString("en-GB")}`;
  const iqr = q1 == null || q3 == null ? "none" : `${money(q1)} to ${money(q3)}`;
  return `<strong>${code}</strong><br/>Median ${money(median)}/bed<br/>IQR ${iqr}<br/>Listings ${count}<br/>Stations: ${stations || "none"}`;
}

const BASE_STYLE = {
  version: 8 as const,
  glyphs: "https://fonts.openmaptiles.org/{fontstack}/{range}.pbf",
  sources: {
    base: {
      type: "raster" as const,
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 16,
      attribution: "Esri, HERE, Garmin, © OpenStreetMap contributors",
    },
    labels: {
      type: "raster" as const,
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 16,
    },
    "dark-base": {
      type: "raster" as const,
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 16,
      attribution: "Esri, HERE, Garmin, © OpenStreetMap contributors",
    },
    "dark-labels": {
      type: "raster" as const,
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 16,
    },
  },
  layers: [
    { id: "base", type: "raster" as const, source: "base" },
    { id: "labels", type: "raster" as const, source: "labels" },
    {
      id: "dark-base",
      type: "raster" as const,
      source: "dark-base",
      layout: { visibility: "none" as const },
    },
    {
      id: "dark-labels",
      type: "raster" as const,
      source: "dark-labels",
      layout: { visibility: "none" as const },
    },
  ],
};

function emptyCollection(): GeoJSON.FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

function setSource(map: MapLibreMap, id: string, data: GeoJSON.GeoJSON) {
  const source = map.getSource(id) as GeoJSONSource | undefined;
  source?.setData(data);
}

function geometryBounds(
  geometry: ZoneCollection["features"][number]["geometry"],
): [[number, number], [number, number]] | null {
  const points: Array<[number, number]> = [];
  const walk = (value: unknown) => {
    if (!Array.isArray(value) || !value.length) return;
    if (typeof value[0] === "number" && typeof value[1] === "number") {
      points.push([value[0], value[1]]);
      return;
    }
    for (const item of value) walk(item);
  };
  walk(geometry.coordinates);
  if (!points.length) return null;
  let west = points[0][0];
  let south = points[0][1];
  let east = points[0][0];
  let north = points[0][1];
  for (const [lon, lat] of points) {
    west = Math.min(west, lon);
    south = Math.min(south, lat);
    east = Math.max(east, lon);
    north = Math.max(north, lat);
  }
  return [
    [west, south],
    [east, north],
  ];
}

function setVisible(map: MapLibreMap, id: string, visible: boolean) {
  if (!map.getLayer(id)) return;
  map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
}

export default function MapView({
  city,
  geometry,
  zones,
  stations,
  stores,
  scores,
  pois,
  selectedId,
  hoverId,
  placing,
  view,
  postcodeDistricts,
  postcodeRents,
  postcodeSize,
  showPostcodeZones,
  showBoundaries,
  showStationDots,
  showGroceries,
  strictRent,
  rentLegend,
  rentMarkers,
  hoverRentMarkerId,
  selectedRentMarkerId,
  rentRadius,
  cultureLegend,
  cultureBuildings,
  cultureAreas,
  cultureOutline,
  selectedCultureId,
  hoverCultureId,
  cultureFocusNonce,
  overlayFitKey,
  selectedStoreId,
  hoverStoreId,
  dimension,
  focusMode,
  focusNonce,
  routes,
  routeChanges,
  routeBounds,
  routeFitKey,
  fitPlace,
  flowMode,
  flowEdges,
  flowBase,
  flowStations,
  flowHubs,
  flowBounds,
  flowFitKey,
  highlightLine,
  topologyLoading,
  topologyLoadLabel,
  onSelect,
  onHover,
  onPlace,
  onMovePoi,
  onHighlightLine,
  onHoverLine,
  onSelectHub,
  onSelectStore,
  onHoverStore,
  onSelectRentMarker,
  onHoverRentMarker,
  onSelectCulture,
  onHoverCulture,
  onViewCenter,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const groceryMarkersRef = useRef<Marker[]>([]);
  const rentMarkersRef = useRef<Marker[]>([]);
  const cultureMarkersRef = useRef<Marker[]>([]);
  const cultureLabelMarkersRef = useRef<Marker[]>([]);
  const cultureBuildingsRef = useRef(cultureBuildings);
  const rentPopupRef = useRef<Popup | null>(null);
  const culturePopupRef = useRef<Popup | null>(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(city.city.defaultZoom);
  const [bounds, setBounds] = useState<[number, number, number, number] | null>(null);
  const placingRef = useRef(placing);
  const viewRef = useRef(view);
  const stationsRef = useRef(stations);
  const scoresRef = useRef(scores);
  const callbacks = useRef({
    onSelect,
    onHover,
    onPlace,
    onMovePoi,
    onHighlightLine,
    onHoverLine,
    onSelectHub,
    onSelectStore,
    onHoverStore,
    onSelectRentMarker,
    onHoverRentMarker,
    onSelectCulture,
    onHoverCulture,
    onViewCenter,
  });

  const flowModeRef = useRef(flowMode);
  const cultureLegendRef = useRef(cultureLegend);

  placingRef.current = placing;
  viewRef.current = view;
  stationsRef.current = stations;
  scoresRef.current = scores;
  flowModeRef.current = flowMode;
  cultureLegendRef.current = cultureLegend;
  cultureBuildingsRef.current = cultureBuildings;
  callbacks.current = {
    onSelect,
    onHover,
    onPlace,
    onMovePoi,
    onHighlightLine,
    onHoverLine,
    onSelectHub,
    onSelectStore,
    onHoverStore,
    onSelectRentMarker,
    onHoverRentMarker,
    onSelectCulture,
    onHoverCulture,
    onViewCenter,
  };

  const range = useMemo(() => activeScoreRange(scores), [scores]);
  const scoreById = useMemo(() => new Map(scores.map((row) => [row.id, row])), [scores]);
  const paintedZones = useMemo(() => {
    const painted = paintZones(zones, scoreById, range, selectedId, hoverId);
    if (!selectedId || view !== "stations") return painted;
    return {
      ...painted,
      features: painted.features.filter((feature) => feature.properties.id === selectedId),
    };
  }, [zones, scoreById, range, selectedId, hoverId, view]);

  const boroughData = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: "FeatureCollection",
      features: geometry.features
        .filter((feature) => view !== "boroughs" || !selectedId || feature.properties.id === selectedId)
        .map((feature) => {
        const row = scoreById.get(feature.properties.id);
        const excluded = Boolean(row?.excluded);
        const score = row?.score ?? 0;
        return {
          type: "Feature",
          properties: {
            id: feature.properties.id,
            name: feature.properties.name,
            score,
            excluded,
            color: scoreColour(score, excluded, range),
            height: scoreHeight(score, excluded, range),
            active: feature.properties.id === selectedId,
          },
          geometry: feature.geometry,
        };
      }),
    };
  }, [geometry, scoreById, range, view, selectedId]);

  const rimData = useMemo<GeoJSON.FeatureCollection>(() => {
    if (dimension === "2d") return emptyCollection();
    if (view === "boroughs") return buildRims(boroughData, 60);
    const painted = paintZones(zones, scoreById, range, selectedId, null);
    const shown = selectedId
      ? painted.features.filter((feature) => feature.properties.id === selectedId)
      : painted.features;
    return buildRims({ type: "FeatureCollection", features: shown } as unknown as GeoJSON.FeatureCollection, 35);
  }, [dimension, view, boroughData, zones, scoreById, range, selectedId]);

  const stationData = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: "FeatureCollection",
      features: stations
        .filter((station) => {
          if (station.id === selectedId || station.id === hoverId) return true;
          if (selectedId) return false;
          const row = scoreById.get(station.id);
          return Boolean(row && !row.excluded);
        })
        .map((station) => {
        const row = scoreById.get(station.id);
        const excluded = Boolean(row?.excluded);
        const score = row?.score ?? 0;
        return {
          type: "Feature",
          properties: {
            id: station.id,
            name: station.name,
            score,
            excluded,
            color: scoreColour(score, excluded, range),
            active: station.id === selectedId || station.id === hoverId,
          },
          geometry: { type: "Point", coordinates: [station.lon, station.lat] },
        };
        }),
    };
  }, [stations, scoreById, range, selectedId, hoverId]);

  const postcodeRange = useMemo(() => {
    const values = Object.values(postcodeRents ?? {})
      .map((row) => row[postcodeSize])
      .filter((row) => row.listingCount >= 4 && row.perBed != null)
      .map((row) => row.perBed as number);
    if (!values.length) return { min: 0, max: 1 };
    return { min: Math.min(...values), max: Math.max(...values) };
  }, [postcodeRents, postcodeSize]);

  const postcodeData = useMemo<GeoJSON.FeatureCollection>(() => {
    if (!postcodeDistricts) return emptyCollection();
    return {
      type: "FeatureCollection",
      features: postcodeDistricts.features.map((feature) => {
        const code = String(feature.properties?.code ?? "");
        const rent = postcodeRents?.[code]?.[postcodeSize];
        const count = rent?.listingCount ?? 0;
        const thin = count < 4 || rent?.perBed == null;
        return {
          ...feature,
          properties: {
            ...feature.properties,
            code,
            listingCount: count,
            perBed: rent?.perBed ?? null,
            perBedQ1: rent?.perBedQ1 ?? null,
            perBedQ3: rent?.perBedQ3 ?? null,
            stations: Array.isArray(feature.properties?.stations)
              ? feature.properties.stations.join(", ")
              : "",
            thin,
            color: thin ? "#c5ced3" : rentColour(rent?.perBed ?? 0, postcodeRange.min, postcodeRange.max),
          },
        };
      }),
    };
  }, [postcodeDistricts, postcodeRents, postcodeSize, postcodeRange]);

  const postcodeLabels = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: "FeatureCollection",
      features: postcodeData.features.map((feature) => ({
        type: "Feature",
        properties: { code: feature.properties?.code ?? "" },
        geometry: {
          type: "Point",
          coordinates: [
            Number(feature.properties?.labelLon ?? 0),
            Number(feature.properties?.labelLat ?? 0),
          ],
        },
      })),
    };
  }, [postcodeData]);

  const groceryData = useMemo<GeoJSON.FeatureCollection>(() => {
    const selected = scores.find((row) => row.id === selectedId);
    const origin = selected?.station
      ? { lon: selected.station.lon, lat: selected.station.lat }
      : selected
        ? { lon: selected.area.centroid[0], lat: selected.area.centroid[1] }
        : null;
    const zoomedIn = zoom >= 12.8;
    if (!showGroceries || (!origin && !zoomedIn)) {
      return emptyCollection();
    }
    const features = stores
      .filter((store) => {
        if (origin && haversineKm(origin.lon, origin.lat, store.lon, store.lat) <= 1.2) {
          return true;
        }
        if (!zoomedIn || origin || !bounds) return false;
        return (
          store.lon >= bounds[0] &&
          store.lon <= bounds[2] &&
          store.lat >= bounds[1] &&
          store.lat <= bounds[3]
        );
      })
      .map((store) => ({
        type: "Feature" as const,
        properties: {
          id: store.id,
          name: store.name,
          sizeClass: store.sizeClass,
          lateNight: store.lateNight,
          open24h: store.open24h,
          hours: todayHours(store),
          estimated: store.hoursEstimated,
          fascia: store.fascia,
          retailer: store.retailer,
          brandId: groceryBrand(store.fascia, store.retailer).id,
        },
        geometry: { type: "Point" as const, coordinates: [store.lon, store.lat] },
      }));
    return { type: "FeatureCollection", features };
  }, [bounds, scores, selectedId, showGroceries, stores, zoom]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new MapLibreMap({
      container: containerRef.current,
      style: BASE_STYLE,
      center: [city.city.center[0], city.city.center[1]],
      zoom: city.city.defaultZoom,
      maxPitch: 70,
      dragRotate: true,
      pitchWithRotate: true,
      attributionControl: { compact: true },
    });
    map.addControl(new NavigationControl({ visualizePitch: true }), "top-right");
    mapRef.current = map;
    popupRef.current = new Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 12,
    });
    rentPopupRef.current = new Popup({
      closeButton: true,
      closeOnClick: true,
      offset: 22,
      maxWidth: "280px",
      className: "rent-popup",
    });

    const pickId = (event: MapLayerMouseEvent): string | null => {
      const feature = event.features?.[0];
      if (!feature) return null;
      const id = feature.properties?.id;
      if (typeof id === "string") return id;
      const nearest = nearestOpenStation(
        event.lngLat.lng,
        event.lngLat.lat,
        stationsRef.current,
        new Map(scoresRef.current.map((row) => [row.id, row])),
      );
      return nearest?.id ?? null;
    };

    const onClick = (event: MapLayerMouseEvent) => {
      if (placingRef.current) {
        callbacks.current.onPlace(event.lngLat.lat, event.lngLat.lng);
        return;
      }
      const groceryHits = map.queryRenderedFeatures(event.point, { layers: ["grocery-dots"] });
      if (groceryHits.length) return;
      const cultureHits = map.queryRenderedFeatures(event.point, {
        layers: ["culture-points", "culture-clusters", "culture-areas"].filter((id) => map.getLayer(id)),
      });
      if (cultureHits.length) return;
      if (flowModeRef.current) {
        const hubHits = map.queryRenderedFeatures(event.point, {
          layers: ["flow-hubs", "flow-hub-glow"],
        });
        if (hubHits.length) return;
      }
      if (viewRef.current === "postcodes") return;
      const id = pickId(event);
      if (id) callbacks.current.onSelect(id);
    };

    map.on("load", () => {
      map.addSource("boroughs", { type: "geojson", data: emptyCollection() });
      map.addSource("postcodes", { type: "geojson", data: emptyCollection() });
      map.addSource("postcode-labels", { type: "geojson", data: emptyCollection() });
      map.addSource("zones", { type: "geojson", data: emptyCollection() });
      map.addSource("stations", { type: "geojson", data: emptyCollection() });
      map.addSource("groceries", { type: "geojson", data: emptyCollection() });
      map.addSource("rent-radius", { type: "geojson", data: emptyCollection() });
      map.addSource("culture-areas", { type: "geojson", data: emptyCollection() });
      map.addSource("culture-outline", { type: "geojson", data: emptyCollection() });
      map.addSource("culture-buildings", {
        type: "geojson",
        data: emptyCollection(),
        cluster: true,
        clusterRadius: 46,
        clusterMaxZoom: 15,
        clusterProperties: {
          gradeI: ["+", ["case", ["==", ["get", "grade"], "I"], 1, 0]],
          gradeIIs: ["+", ["case", ["==", ["get", "grade"], "II*"], 1, 0]],
          gradeII: ["+", ["case", ["==", ["get", "grade"], "II"], 1, 0]],
        },
      });
      map.addSource("routes", { type: "geojson", data: emptyCollection() });
      map.addSource("route-changes", { type: "geojson", data: emptyCollection() });
      map.addSource("flow-base", { type: "geojson", data: emptyCollection() });
      map.addSource("flow-edges", { type: "geojson", data: emptyCollection() });
      map.addSource("flow-stations", { type: "geojson", data: emptyCollection() });
      map.addSource("flow-hubs", { type: "geojson", data: emptyCollection() });

      map.addLayer({
        id: "borough-fill",
        type: "fill",
        source: "boroughs",
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": ["case", ["get", "active"], 0.28, 0.72],
        },
      });
      map.addLayer({
        id: "borough-extrusion",
        type: "fill-extrusion",
        source: "boroughs",
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-opacity": ["case", ["get", "active"], 0.35, 0.88],
        },
      });
      map.addLayer({
        id: "postcode-fill",
        type: "fill",
        source: "postcodes",
        layout: { visibility: "none" },
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": 0.72,
        },
      });
      map.addLayer({
        id: "postcode-line",
        type: "line",
        source: "postcodes",
        layout: { visibility: "none" },
        paint: {
          "line-color": "#334155",
          "line-width": 0.8,
          "line-opacity": 0.7,
        },
      });
      map.addLayer({
        id: "borough-line",
        type: "line",
        source: "boroughs",
        paint: {
          "line-color": "#8b98a3",
          "line-width": 0.8,
          "line-opacity": 0.55,
        },
      });
      map.addLayer({
        id: "zone-fill",
        type: "fill",
        source: "zones",
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": [
            "case",
            ["get", "active"],
            0.28,
            ["get", "excluded"],
            0.42,
            ["get", "lowConfidence"],
            0.48,
            0.78,
          ],
        },
      });
      map.addLayer({
        id: "zone-extrusion",
        type: "fill-extrusion",
        source: "zones",
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": [
            "case",
            ["get", "active"],
            0.35,
            ["get", "lowConfidence"],
            0.55,
            0.9,
          ],
        },
      });
      map.addLayer({
        id: "zone-line",
        type: "line",
        source: "zones",
        paint: {
          "line-color": ["case", ["get", "active"], "#163038", "#f8fafc"],
          "line-width": ["case", ["get", "active"], 2.2, 1],
        },
      });
      map.addLayer({
        id: "postcode-labels",
        type: "symbol",
        source: "postcode-labels",
        layout: {
          visibility: "none",
          "text-field": ["get", "code"],
          "text-size": 11,
          "text-font": ["Open Sans Regular"],
          "text-allow-overlap": false,
          "text-ignore-placement": false,
        },
        paint: {
          "text-color": "#0f172a",
          "text-halo-color": "#f8fafc",
          "text-halo-width": 1.4,
        },
      });
      map.addSource("rims", { type: "geojson", data: emptyCollection() });
      map.addLayer({
        id: "rims",
        type: "fill-extrusion",
        source: "rims",
        layout: { visibility: "none" },
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-base": ["get", "base"],
          "fill-extrusion-height": ["get", "top"],
          "fill-extrusion-opacity": 1,
          "fill-extrusion-vertical-gradient": false,
        },
      });
      map.addLayer({
        id: "flow-base",
        type: "line",
        source: "flow-base",
        layout: { visibility: "none" },
        paint: {
          "line-color": "#c5ced3",
          "line-width": 1.1,
          "line-opacity": 0.55,
        },
      });
      map.addLayer({
        id: "flow-glow",
        type: "line",
        source: "flow-edges",
        layout: {
          visibility: "none",
          "line-cap": "round",
          "line-join": "round",
          "line-sort-key": ["get", "usage"],
        },
        paint: {
          "line-color": ["get", "colour"],
          "line-width": ["*", ["get", "width"], 2.4],
          "line-opacity": ["*", ["get", "opacity"], 0.45],
          "line-blur": 4.5,
        },
      });
      map.addLayer({
        id: "flow-edges",
        type: "line",
        source: "flow-edges",
        layout: {
          visibility: "none",
          "line-cap": "round",
          "line-join": "round",
          "line-sort-key": ["get", "usage"],
        },
        paint: {
          "line-color": ["get", "colour"],
          "line-width": ["get", "width"],
          "line-opacity": ["get", "opacity"],
        },
      });
      map.addLayer({
        id: "route-casing",
        type: "line",
        source: "routes",
        filter: ["==", ["get", "dashed"], false],
        paint: {
          "line-color": "#ffffff",
          "line-width": 8,
          "line-opacity": 0.95,
          "line-offset": ["get", "offset"],
        },
      });
      map.addLayer({
        id: "route-solid",
        type: "line",
        source: "routes",
        filter: ["==", ["get", "dashed"], false],
        paint: {
          "line-color": ["get", "color"],
          "line-width": 4.5,
          "line-opacity": 0.96,
          "line-offset": ["get", "offset"],
        },
      });
      map.addLayer({
        id: "route-labels",
        type: "symbol",
        source: "routes",
        filter: ["==", ["get", "dashed"], false],
        layout: {
          "symbol-placement": "line",
          "text-field": ["get", "label"],
          "text-size": 11,
          "text-font": ["Open Sans Regular"],
          "text-offset": [0, 0.8],
        },
        paint: {
          "text-color": "#163038",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.4,
        },
      });
      map.addLayer({
        id: "route-dash",
        type: "line",
        source: "routes",
        filter: ["==", ["get", "dashed"], true],
        paint: {
          "line-color": ["get", "color"],
          "line-width": 3,
          "line-opacity": 0.9,
          "line-dasharray": [1.4, 1.2],
        },
      });
      map.addLayer({
        id: "route-changes",
        type: "circle",
        source: "route-changes",
        paint: {
          "circle-radius": 5,
          "circle-color": "#ffffff",
          "circle-stroke-color": "#10262c",
          "circle-stroke-width": 2,
        },
      });
      map.addLayer({
        id: "culture-areas",
        type: "fill",
        source: "culture-areas",
        layout: { visibility: "none" },
        paint: {
          "fill-color": "#e8d7b8",
          "fill-opacity": 0.42,
        },
      });
      map.addLayer({
        id: "culture-area-line",
        type: "line",
        source: "culture-areas",
        layout: { visibility: "none" },
        paint: {
          "line-color": "#c4a574",
          "line-width": 1.4,
          "line-opacity": 0.7,
          "line-dasharray": [1.6, 1.4],
        },
      });
      map.addLayer({
        id: "culture-outline",
        type: "line",
        source: "culture-outline",
        layout: { visibility: "none" },
        paint: {
          "line-color": "#163038",
          "line-width": 2.6,
        },
      });
      map.addLayer({
        id: "culture-clusters",
        type: "circle",
        source: "culture-buildings",
        filter: ["has", "point_count"],
        layout: { visibility: "none" },
        paint: {
          "circle-color": "#e0a06a",
          "circle-radius": ["step", ["get", "point_count"], 14, 12, 18, 40, 22],
          "circle-opacity": 0,
          "circle-stroke-opacity": 0,
        },
      });
      map.addLayer({
        id: "culture-cluster-count",
        type: "symbol",
        source: "culture-buildings",
        filter: ["has", "point_count"],
        layout: {
          visibility: "none",
          "text-field": ["get", "point_count_abbreviated"],
          "text-size": 11,
          "text-font": ["Open Sans Regular"],
        },
        paint: { "text-color": "#fff7ed", "text-opacity": 0 },
      });
      map.addLayer({
        id: "culture-points",
        type: "circle",
        source: "culture-buildings",
        filter: ["!", ["has", "point_count"]],
        layout: { visibility: "none" },
        paint: {
          "circle-color": [
            "match",
            ["get", "grade"],
            "I",
            MAP_GRADE_COLOUR.I,
            "II*",
            MAP_GRADE_COLOUR["II*"],
            MAP_GRADE_COLOUR.II,
          ],
          "circle-radius": [
            "case",
            ["==", ["get", "grade"], "I"],
            10,
            ["==", ["get", "grade"], "II*"],
            9,
            8,
          ],
          "circle-opacity": 0,
          "circle-stroke-opacity": 0,
        },
      });
      map.addLayer({
        id: "station-dots",
        type: "circle",
        source: "stations",
        paint: {
          "circle-radius": ["case", ["get", "active"], 7, ["get", "excluded"], 3.5, 5],
          "circle-color": ["get", "color"],
          "circle-stroke-color": ["case", ["get", "active"], "#10262c", "#ffffff"],
          "circle-stroke-width": ["case", ["get", "active"], 2, 1],
          "circle-opacity": ["case", ["get", "excluded"], 0.45, 0.95],
        },
      });
      map.addLayer({
        id: "flow-station-glow",
        type: "circle",
        source: "flow-stations",
        layout: { visibility: "none" },
        paint: {
          "circle-radius": 16,
          "circle-color": "#fbbf24",
          "circle-opacity": 0.28,
          "circle-blur": 0.7,
        },
      });
      map.addLayer({
        id: "flow-stations",
        type: "circle",
        source: "flow-stations",
        layout: { visibility: "none" },
        paint: {
          "circle-radius": 6,
          "circle-color": "#fde68a",
          "circle-stroke-color": "#fff7d6",
          "circle-stroke-width": 1.6,
          "circle-opacity": 0.95,
        },
      });
      map.addLayer({
        id: "flow-hub-glow",
        type: "circle",
        source: "flow-hubs",
        layout: { visibility: "none" },
        paint: {
          "circle-radius": ["+", ["get", "radius"], 8],
          "circle-color": "#f59e0b",
          "circle-opacity": ["*", ["get", "opacity"], 0.28],
          "circle-blur": 0.65,
        },
      });
      map.addLayer({
        id: "flow-hubs",
        type: "circle",
        source: "flow-hubs",
        layout: { visibility: "none" },
        paint: {
          "circle-radius": ["get", "radius"],
          "circle-color": "rgba(0,0,0,0)",
          "circle-stroke-color": ["case", ["get", "selected"], "#fde68a", "#fbbf24"],
          "circle-stroke-width": ["case", ["get", "selected"], 3.4, 2.4],
          "circle-opacity": 0,
          "circle-stroke-opacity": ["get", "opacity"],
        },
      });
      map.addLayer({
        id: "flow-hub-labels",
        type: "symbol",
        source: "flow-hubs",
        filter: ["==", ["get", "label"], true],
        layout: {
          visibility: "none",
          "text-field": ["get", "name"],
          "text-size": 12,
          "text-font": ["Open Sans Regular"],
          "text-offset": [0, 1.35],
          "text-anchor": "top",
          "text-allow-overlap": false,
          "text-ignore-placement": false,
          "text-optional": true,
        },
        paint: {
          "text-color": "#f8fafc",
          "text-halo-color": "#0f172a",
          "text-halo-width": 1.5,
          "text-opacity": ["get", "opacity"],
        },
      });
      map.addLayer({
        id: "rent-radius-line",
        type: "line",
        source: "rent-radius",
        layout: { visibility: "none" },
        paint: {
          "line-color": "#1f6f7a",
          "line-width": 2,
          "line-opacity": 0.7,
          "line-dasharray": [2, 1.5],
        },
      });
      map.addLayer({
        id: "grocery-dots",
        type: "circle",
        source: "groceries",
        layout: { visibility: "none" },
        paint: {
          "circle-radius": 1,
          "circle-opacity": 0,
        },
      });

      map.on("click", "postcode-fill", (event: MapLayerMouseEvent) => {
        if (viewRef.current !== "postcodes" || !popupRef.current) return;
        const feature = event.features?.[0];
        if (!feature) return;
        popupRef.current
          .setLngLat(event.lngLat)
          .setHTML(postcodePopup(feature.properties))
          .addTo(map);
      });
      map.on("mousemove", "postcode-fill", (event: MapLayerMouseEvent) => {
        if (viewRef.current !== "postcodes" || !popupRef.current) return;
        const feature = event.features?.[0];
        if (!feature) return;
        map.getCanvas().style.cursor = "pointer";
        popupRef.current
          .setLngLat(event.lngLat)
          .setHTML(postcodePopup(feature.properties))
          .addTo(map);
      });
      map.on("mouseleave", "postcode-fill", () => {
        if (viewRef.current !== "postcodes") return;
        map.getCanvas().style.cursor = "";
        popupRef.current?.remove();
      });

      const interactive = [
        "borough-fill",
        "borough-extrusion",
        "zone-fill",
        "zone-extrusion",
        "station-dots",
      ];
      for (const layer of interactive) {
        map.on("click", layer, onClick);
        map.on("mousemove", layer, (event) => {
          if (flowModeRef.current) {
            callbacks.current.onHover(null);
            popupRef.current?.remove();
            return;
          }
          if (cultureLegendRef.current) {
            const cultureHits = map.queryRenderedFeatures(event.point, {
              layers: ["culture-points", "culture-clusters", "culture-areas"].filter((id) =>
                map.getLayer(id),
              ),
            });
            if (cultureHits.length) {
              popupRef.current?.remove();
              return;
            }
          }
          const id = pickId(event);
          callbacks.current.onHover(id);
          const row = scoresRef.current.find((item) => item.id === id);
          if (!row || !popupRef.current) return;
          map.getCanvas().style.cursor = "pointer";
          popupRef.current
            .setLngLat(event.lngLat)
            .setHTML(
              `<strong>${row.name}</strong><br/>${
                row.excluded ? "Excluded" : `${row.score.toFixed(1)} / 100`
              }`,
            )
            .addTo(map);
        });
        map.on("mouseleave", layer, () => {
          callbacks.current.onHover(null);
          map.getCanvas().style.cursor = "";
          popupRef.current?.remove();
        });
      }
      map.on("mousemove", "flow-edges", (event: MapLayerMouseEvent) => {
        if (!flowModeRef.current) return;
        const stationHits = map.queryRenderedFeatures(event.point, {
          layers: ["flow-stations", "flow-hubs"],
        });
        if (stationHits.length) return;
        const feature = event.features?.[0];
        if (!feature || !popupRef.current) return;
        const props = feature.properties ?? {};
        const share = Number(props.share ?? 0);
        const group = props.group;
        if (typeof group === "string") callbacks.current.onHoverLine(group);
        map.getCanvas().style.cursor = "pointer";
        popupRef.current
          .setLngLat(event.lngLat)
          .setHTML(
            `<strong>${props.name}</strong><br/>${(share * 100).toFixed(1)}% of trips`,
          )
          .addTo(map);
      });
      map.on("mouseleave", "flow-edges", () => {
        callbacks.current.onHoverLine(null);
        map.getCanvas().style.cursor = "";
        popupRef.current?.remove();
      });
      map.on("click", "flow-edges", (event: MapLayerMouseEvent) => {
        if (!flowModeRef.current) return;
        const stationHits = map.queryRenderedFeatures(event.point, {
          layers: ["flow-stations", "flow-hubs"],
        });
        if (stationHits.length) return;
        const group = event.features?.[0]?.properties?.group;
        if (typeof group === "string") callbacks.current.onHighlightLine(group);
      });
      map.on("mousemove", "flow-stations", (event: MapLayerMouseEvent) => {
        if (!flowModeRef.current) return;
        const feature = event.features?.[0];
        if (!feature || !popupRef.current) return;
        const props = feature.properties ?? {};
        map.getCanvas().style.cursor = "pointer";
        popupRef.current
          .setLngLat(event.lngLat)
          .setHTML(
            `<strong>${props.name}</strong><br/>Rank ${props.rank} · ${Number(props.score ?? 0).toFixed(1)}`,
          )
          .addTo(map);
      });
      map.on("mouseleave", "flow-stations", () => {
        map.getCanvas().style.cursor = "";
        popupRef.current?.remove();
      });
      map.on("click", "flow-stations", (event: MapLayerMouseEvent) => {
        if (!flowModeRef.current) return;
        const id = event.features?.[0]?.properties?.id;
        if (typeof id === "string") callbacks.current.onSelect(id);
      });
      map.on("mousemove", "flow-hubs", (event: MapLayerMouseEvent) => {
        if (!flowModeRef.current) return;
        const feature = event.features?.[0];
        if (!feature || !popupRef.current) return;
        const props = feature.properties ?? {};
        map.getCanvas().style.cursor = "pointer";
        popupRef.current
          .setLngLat(event.lngLat)
          .setHTML(
            `<strong>${props.name}</strong><br/>${Math.round(Number(props.throughShare ?? 0) * 100)}% of trips change here`,
          )
          .addTo(map);
      });
      map.on("mouseleave", "flow-hubs", () => {
        map.getCanvas().style.cursor = "";
        popupRef.current?.remove();
      });
      map.on("click", "flow-hubs", (event: MapLayerMouseEvent) => {
        if (!flowModeRef.current) return;
        const id = event.features?.[0]?.properties?.id;
        if (typeof id === "string") callbacks.current.onSelectHub(id);
      });
      map.on("click", (event) => {
        if (!placingRef.current) return;
        const hits = map.queryRenderedFeatures(event.point, {
          layers: [...interactive, "grocery-dots"],
        });
        if (hits.length) return;
        callbacks.current.onPlace(event.lngLat.lat, event.lngLat.lng);
      });
      const rememberView = () => {
        const next = map.getBounds();
        setZoom(map.getZoom());
        setBounds([next.getWest(), next.getSouth(), next.getEast(), next.getNorth()]);
        const centre = map.getCenter();
        callbacks.current.onViewCenter?.(centre.lat, centre.lng);
      };
      map.on("zoomend", rememberView);
      map.on("moveend", rememberView);
      rememberView();
      setReady(true);
      map.resize();
    });

    return () => {
      setReady(false);
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      groceryMarkersRef.current.forEach((marker) => marker.remove());
      groceryMarkersRef.current = [];
      rentMarkersRef.current.forEach((marker) => marker.remove());
      rentMarkersRef.current = [];
      cultureMarkersRef.current.forEach((marker) => marker.remove());
      cultureMarkersRef.current = [];
      cultureLabelMarkersRef.current.forEach((marker) => marker.remove());
      cultureLabelMarkersRef.current = [];
      popupRef.current?.remove();
      rentPopupRef.current?.remove();
      culturePopupRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, [city]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    setSource(map, "boroughs", boroughData);
    setSource(map, "postcodes", postcodeData);
    setSource(map, "postcode-labels", postcodeLabels);
    setSource(map, "zones", paintedZones as unknown as GeoJSON.FeatureCollection);
    setSource(map, "stations", stationData);
    setSource(map, "groceries", groceryData);
    setSource(map, "rent-radius", rentRadius ?? emptyCollection());
    setSource(map, "culture-outline", cultureOutline ?? emptyCollection());
    setSource(map, "culture-areas", {
      type: "FeatureCollection",
      features: cultureAreas.map((area, index) => ({
        type: "Feature",
        properties: { id: String(index), name: area.name },
        geometry: area.geometry,
      })),
    });
    setSource(map, "culture-buildings", {
      type: "FeatureCollection",
      features: cultureBuildings.map((building) => ({
        type: "Feature",
        properties: {
          entry: building.entry,
          name: building.name,
          grade: building.grade,
          walkM: building.walkM,
        },
        geometry: { type: "Point", coordinates: [building.lon, building.lat] },
      })),
    });
    const showCulture = cultureLegend;
    setVisible(map, "culture-areas", showCulture);
    setVisible(map, "culture-area-line", showCulture);
    setVisible(map, "culture-outline", showCulture);
    setVisible(map, "culture-clusters", showCulture);
    setVisible(map, "culture-cluster-count", showCulture);
    setVisible(map, "culture-points", showCulture);
    if (showCulture) {
      for (const layerId of [
        "culture-areas",
        "culture-area-line",
        "culture-outline",
        "culture-clusters",
        "culture-cluster-count",
        "culture-points",
      ]) {
        if (map.getLayer(layerId)) map.moveLayer(layerId);
      }
    }
    setSource(map, "routes", routes);
    setSource(map, "route-changes", routeChanges);
    setSource(map, "flow-base", flowBase);
    setSource(map, "flow-edges", flowEdges);
    setSource(map, "flow-stations", flowStations);
    setSource(map, "flow-hubs", flowHubs);

    const stationsView = view === "stations";
    const postcodesView = view === "postcodes";
    const flat = dimension === "2d";
    setVisible(map, "borough-fill", view === "boroughs" && flat);
    setVisible(map, "borough-extrusion", view === "boroughs" && !flat);
    setVisible(map, "postcode-fill", postcodesView);
    setVisible(map, "postcode-line", postcodesView);
    setVisible(map, "postcode-labels", postcodesView);
    const solid = !flat && !flowMode;
    setSource(map, "rims", rimData);
    setVisible(map, "rims", solid);
    // Flat lines ignore depth, so keep them under the blocks in 3D.
    if (map.getLayer("borough-line") && map.getLayer("borough-extrusion")) {
      map.moveLayer("borough-line", solid ? "borough-extrusion" : "zone-fill");
    }
    setVisible(
      map,
      "borough-line",
      !postcodesView &&
        (showBoundaries || view === "boroughs") &&
        (!selectedId || view === "boroughs") &&
        !(solid && view === "boroughs"),
    );
    setVisible(map, "zone-fill", stationsView && flat);
    setVisible(map, "zone-extrusion", stationsView && !flat && !flowMode);
    setVisible(map, "zone-line", (stationsView && !solid) || (postcodesView && showPostcodeZones));
    setVisible(map, "station-dots", stationsView && showStationDots && flat && !flowMode);
    if (map.getLayer("zone-line")) {
      map.setPaintProperty(
        "zone-line",
        "line-color",
        postcodesView ? "#163038" : ["case", ["get", "active"], "#163038", "#f8fafc"],
      );
      map.setPaintProperty("zone-line", "line-width", postcodesView ? 0.8 : ["case", ["get", "active"], 2.2, 1]);
    }
    if (postcodesView && map.getLayer("zone-line") && map.getLayer("postcode-labels")) {
      map.moveLayer("zone-line", "postcode-labels");
    }
    setVisible(map, "base", !flowMode);
    setVisible(map, "labels", !flowMode);
    setVisible(map, "dark-base", flowMode);
    setVisible(map, "dark-labels", flowMode);
    setVisible(map, "flow-base", flowMode);
    setVisible(map, "flow-glow", flowMode);
    setVisible(map, "flow-edges", flowMode);
    const stationIds = flowStations.features
      .map((feature) => feature.properties?.id)
      .filter((id): id is string => typeof id === "string");
    const showFlowStations = flowMode && stationIds.length > 0;
    setVisible(map, "flow-station-glow", showFlowStations);
    setVisible(map, "flow-stations", showFlowStations);
    setVisible(map, "flow-hub-glow", flowMode);
    setVisible(map, "flow-hubs", flowMode);
    setVisible(map, "flow-hub-labels", flowMode);
    if (map.getLayer("zone-fill")) {
      map.setPaintProperty(
        "zone-fill",
        "fill-opacity",
        cultureLegend
          ? [
              "case",
              ["get", "active"],
              0.12,
              ["get", "excluded"],
              0.08,
              0.12,
            ]
          : flowMode
            ? stationIds.length
              ? ["case", ["in", ["get", "id"], ["literal", stationIds]], 0.42, 0.04]
              : 0.06
            : [
                "case",
                ["get", "active"],
                0.28,
                ["get", "excluded"],
                0.42,
                ["get", "lowConfidence"],
                0.48,
                0.78,
              ],
      );
    }
    if (map.getLayer("zone-line")) {
      map.setPaintProperty(
        "zone-line",
        "line-opacity",
        flowMode
          ? stationIds.length
            ? ["case", ["in", ["get", "id"], ["literal", stationIds]], 0.85, 0.08]
            : 0.12
          : 1,
      );
    }
    if (map.getLayer("station-dots")) {
      map.setPaintProperty("station-dots", "circle-opacity", flowMode ? 0.18 : ["case", ["get", "excluded"], 0.45, 0.95]);
    }
    if (map.getLayer("borough-fill")) {
      map.setPaintProperty("borough-fill", "fill-opacity", flowMode ? 0.08 : ["case", ["get", "active"], 0.28, 0.72]);
    }
    const highlight = highlightLine;
    if (map.getLayer("flow-edges")) {
      map.setPaintProperty(
        "flow-edges",
        "line-opacity",
        highlight
          ? ["case", ["==", ["get", "group"], highlight], ["get", "opacity"], 0.08]
          : ["get", "opacity"],
      );
      map.setPaintProperty(
        "flow-edges",
        "line-width",
        highlight
          ? ["case", ["==", ["get", "group"], highlight], ["*", ["get", "width"], 1.35], ["get", "width"]]
          : ["get", "width"],
      );
    }
    if (map.getLayer("flow-glow")) {
      map.setPaintProperty(
        "flow-glow",
        "line-opacity",
        highlight
          ? ["case", ["==", ["get", "group"], highlight], ["*", ["get", "opacity"], 0.7], 0.03]
          : ["*", ["get", "opacity"], 0.45],
      );
      map.setPaintProperty(
        "flow-glow",
        "line-width",
        highlight
          ? ["case", ["==", ["get", "group"], highlight], ["*", ["get", "width"], 3.1], ["*", ["get", "width"], 2.4]]
          : ["*", ["get", "width"], 2.4],
      );
    }
    if (map.getLayer("flow-base")) {
      map.setPaintProperty("flow-base", "line-color", flowMode ? "#5b6b76" : "#c5ced3");
      map.setPaintProperty("flow-base", "line-opacity", highlight ? 0.16 : 0.42);
    }
    setVisible(map, "grocery-dots", false);
    setVisible(map, "rent-radius-line", Boolean(rentRadius));
    if (map.getLayer("rent-radius-line")) map.moveLayer("rent-radius-line");
    setVisible(map, "route-casing", routes.features.length > 0);
    setVisible(map, "route-solid", routes.features.length > 0);
    setVisible(map, "route-dash", routes.features.length > 0);
    setVisible(map, "route-labels", routes.features.length > 0);
    setVisible(map, "route-changes", routeChanges.features.length > 0);
  }, [
    rimData,
    boroughData,
    paintedZones,
    stationData,
    groceryData,
    postcodeData,
    postcodeLabels,
    showPostcodeZones,
    rentRadius,
    cultureLegend,
    cultureBuildings,
    cultureAreas,
    cultureOutline,
    routes,
    routeChanges,
    flowEdges,
    flowBase,
    flowStations,
    flowHubs,
    flowMode,
    highlightLine,
    view,
    dimension,
    showBoundaries,
    showStationDots,
    showGroceries,
    selectedId,
    ready,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    groceryMarkersRef.current.forEach((marker) => marker.remove());
    groceryMarkersRef.current = [];
    if (!map || !ready || !showGroceries) return;
    const features = groceryData.features
      .map((feature) => {
        const coords = feature.geometry.type === "Point" ? feature.geometry.coordinates : null;
        if (!coords) return null;
        return {
          id: String(feature.properties?.id ?? ""),
          name: String(feature.properties?.name ?? ""),
          sizeClass: feature.properties?.sizeClass === "large" ? "large" : "small",
          brandId: String(feature.properties?.brandId ?? "other"),
          hours: String(feature.properties?.hours ?? ""),
          estimated: Boolean(feature.properties?.estimated),
          lon: coords[0],
          lat: coords[1],
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item?.id));
    features.sort((a, b) => Number(a.sizeClass === "large") - Number(b.sizeClass === "large"));
    const placed: Array<{ x: number; y: number; r: number }> = [];
    groceryMarkersRef.current = features.map((store) => {
      const brand = brandById(store.brandId);
      const radius = store.sizeClass === "large" ? 14 : 10;
      const point = map.project([store.lon, store.lat]);
      let x = point.x;
      let y = point.y;
      for (let step = 0; step < 16; step += 1) {
        const hit = placed.some((other) => Math.hypot(other.x - x, other.y - y) < other.r + radius + 2);
        if (!hit) break;
        const angle = step * 0.85;
        const dist = radius + 8 + step * 3;
        x = point.x + Math.cos(angle) * dist;
        y = point.y + Math.sin(angle) * dist;
      }
      placed.push({ x, y, r: radius });
      const element = document.createElement("button");
      element.type = "button";
      element.className = [
        "grocery-marker",
        store.sizeClass,
        store.id === selectedStoreId || store.id === hoverStoreId ? "hot" : "",
      ]
        .filter(Boolean)
        .join(" ");
      element.textContent = brand.letter;
      element.title = `${store.name} · ${store.hours}${store.estimated ? " · Estimated hours" : ""}`;
      element.style.background = brand.fill;
      element.style.color = brand.ink;
      element.style.borderColor = brand.ring;
      element.setAttribute("aria-label", store.name);
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!selectedId) {
          popupRef.current
            ?.setLngLat([store.lon, store.lat])
            .setHTML(`<strong>${store.name}</strong><br/>${store.hours}`)
            .addTo(map);
          return;
        }
        callbacks.current.onSelectStore(store.id);
      });
      element.addEventListener("mouseenter", () => callbacks.current.onHoverStore(store.id));
      element.addEventListener("mouseleave", () => callbacks.current.onHoverStore(null));
      return new Marker({ element, anchor: "center", offset: [x - point.x, y - point.y] })
        .setLngLat([store.lon, store.lat])
        .addTo(map);
    });
    return () => {
      groceryMarkersRef.current.forEach((marker) => marker.remove());
      groceryMarkersRef.current = [];
    };
  }, [groceryData, hoverStoreId, ready, selectedId, selectedStoreId, showGroceries, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    rentMarkersRef.current.forEach((marker) => marker.remove());
    rentMarkersRef.current = [];
    if (!map || !ready || !rentMarkers.length) return;
    const placed: Array<{ x: number; y: number; rx: number; ry: number }> = [];
    rentMarkersRef.current = rentMarkers.map((item) => {
      const rx = item.kind === "district" ? 74 : Math.max(22, item.label.length * 4.2 + 8);
      const ry = item.kind === "district" ? 18 : 12;
      const point = map.project([item.lon, item.lat]);
      let x = point.x;
      let y = point.y;
      for (let step = 0; step < 18; step += 1) {
        const hit = placed.some(
          (other) => Math.abs(other.x - x) < other.rx + rx + 3 && Math.abs(other.y - y) < other.ry + ry + 3,
        );
        if (!hit) break;
        const angle = step * 0.9;
        const dist = 16 + step * 8;
        x = point.x + Math.cos(angle) * dist;
        y = point.y + Math.sin(angle) * dist;
      }
      placed.push({ x, y, rx, ry });
      const element = document.createElement("button");
      element.type = "button";
      element.className = `rent-pill ${item.kind}`;
      element.dataset.rentId = item.id;
      element.textContent = item.label;
      element.style.background = item.colour;
      element.setAttribute("aria-label", item.title);
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        rentPopupRef.current?.setLngLat([item.lon, item.lat]).setHTML(item.popupHtml).addTo(map);
        callbacks.current.onSelectRentMarker(item.id);
      });
      element.addEventListener("mouseenter", () => callbacks.current.onHoverRentMarker(item.id));
      element.addEventListener("mouseleave", () => callbacks.current.onHoverRentMarker(null));
      return new Marker({ element, anchor: "center", offset: [x - point.x, y - point.y] })
        .setLngLat([item.lon, item.lat])
        .addTo(map);
    });
    return () => {
      rentMarkersRef.current.forEach((marker) => marker.remove());
      rentMarkersRef.current = [];
    };
  }, [ready, rentMarkers, zoom]);

  useEffect(() => {
    for (const marker of rentMarkersRef.current) {
      const element = marker.getElement();
      const id = element.dataset.rentId;
      element.classList.toggle("hot", Boolean(id && (id === hoverRentMarkerId || id === selectedRentMarkerId)));
    }
  }, [hoverRentMarkerId, rentMarkers, selectedRentMarkerId]);

  useEffect(() => {
    rentPopupRef.current?.remove();
  }, [rentMarkers]);

  useEffect(() => {
    const map = mapRef.current;
    const clearCultureMarkers = () => {
      cultureMarkersRef.current.forEach((marker) => marker.remove());
      cultureMarkersRef.current = [];
      cultureLabelMarkersRef.current.forEach((marker) => marker.remove());
      cultureLabelMarkersRef.current = [];
    };
    clearCultureMarkers();
    if (!map || !ready || !cultureLegend) return;

    const showBuildingPopup = (building: CultureBuilding) => {
      if (!culturePopupRef.current) {
        culturePopupRef.current = new Popup({
          closeButton: true,
          maxWidth: "280px",
          offset: 16,
          className: "culture-popup",
        });
      }
      popupRef.current?.remove();
      culturePopupRef.current
        .setLngLat([building.lon, building.lat])
        .setHTML(buildingPopupHtml(building))
        .addTo(map);
      callbacks.current.onSelectCulture(building.entry);
    };

    const syncCultureMarkers = () => {
      cultureMarkersRef.current.forEach((marker) => marker.remove());
      cultureMarkersRef.current = [];
      const source = map.getSource("culture-buildings");
      if (!source) return;
      const seen = new Set<string>();
      const features = map.querySourceFeatures("culture-buildings");
      for (const feature of features) {
        const props = feature.properties ?? {};
        const geometry = feature.geometry;
        if (geometry.type !== "Point") continue;
        const coordinates = geometry.coordinates as [number, number];
        if (props.cluster) {
          const key = `c:${props.cluster_id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const count = Number(props.point_count ?? 0);
          const colour = clusterBlendColour(
            Number(props.gradeI ?? 0),
            Number(props.gradeIIs ?? 0),
            Number(props.gradeII ?? 0),
          );
          const size = count < 8 ? 26 : count < 20 ? 30 : count < 50 ? 34 : 38;
          const element = document.createElement("button");
          element.type = "button";
          element.className = "culture-cluster";
          element.style.width = `${size}px`;
          element.style.height = `${size}px`;
          element.style.background = `color-mix(in srgb, ${colour} 52%, white)`;
          element.style.color = "#5a3a2a";
          element.innerHTML = `${cultureGlyph("column")}<span>${count}</span>`;
          element.setAttribute("aria-label", `${count} listed buildings`);
          element.addEventListener("click", (event) => {
            event.stopPropagation();
            const clusterId = Number(props.cluster_id);
            const clusterSource = map.getSource("culture-buildings") as GeoJSONSource | undefined;
            if (!clusterSource || !Number.isFinite(clusterId)) return;
            void clusterSource.getClusterExpansionZoom(clusterId).then((zoomLevel) => {
              map.easeTo({ center: coordinates, zoom: zoomLevel });
            });
          });
          cultureMarkersRef.current.push(
            new Marker({ element, anchor: "center" }).setLngLat(coordinates).addTo(map),
          );
          continue;
        }
        const entry = Number(props.entry);
        if (!Number.isFinite(entry)) continue;
        const key = `b:${entry}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const building =
          cultureBuildingsRef.current.find((item) => item.entry === entry) ??
          ({
            entry,
            name: String(props.name ?? "Listed building"),
            grade: (String(props.grade ?? "II") as ListedGrade),
            lon: coordinates[0],
            lat: coordinates[1],
            walkM: Number(props.walkM ?? 0),
          } satisfies CultureBuilding);
        const kind = cultureMarkerKind(building.name);
        const element = document.createElement("button");
        element.type = "button";
        element.className = `culture-pin grade-${building.grade === "II*" ? "iis" : building.grade.toLowerCase()}`;
        element.dataset.cultureId = String(entry);
        element.style.background = MAP_GRADE_COLOUR[building.grade];
        element.innerHTML = cultureGlyph(kind, building.grade === "I" && kind === "pin");
        element.title = readableBuildingName(building.name);
        element.setAttribute("aria-label", readableBuildingName(building.name));
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          showBuildingPopup(building);
        });
        element.addEventListener("mouseenter", () => callbacks.current.onHoverCulture(entry));
        element.addEventListener("mouseleave", () => callbacks.current.onHoverCulture(null));
        cultureMarkersRef.current.push(
          new Marker({ element, anchor: kind === "pin" ? "bottom" : "center" })
            .setLngLat(coordinates)
            .addTo(map),
        );
      }

      cultureLabelMarkersRef.current.forEach((marker) => marker.remove());
      cultureLabelMarkersRef.current = [];
      if (map.getZoom() < 12.8) return;
      const placed: Array<{ x: number; y: number }> = [];
      const areas = [...cultureAreas].sort((left, right) => left.name.localeCompare(right.name));
      for (const area of areas) {
        const centre = areaCentroid(area.geometry);
        if (!centre) continue;
        const point = map.project(centre);
        if (placed.some((other) => Math.hypot(other.x - point.x, other.y - point.y) < 78)) continue;
        placed.push({ x: point.x, y: point.y });
        const element = document.createElement("div");
        element.className = "culture-area-label";
        element.textContent = area.name;
        cultureLabelMarkersRef.current.push(
          new Marker({ element, anchor: "center" }).setLngLat(centre).addTo(map),
        );
      }
    };

    const onSource = (event: { sourceId?: string; isSourceLoaded?: boolean }) => {
      if (event.sourceId === "culture-buildings" && event.isSourceLoaded) syncCultureMarkers();
    };
    syncCultureMarkers();
    map.on("moveend", syncCultureMarkers);
    map.on("sourcedata", onSource);
    return () => {
      map.off("moveend", syncCultureMarkers);
      map.off("sourcedata", onSource);
      clearCultureMarkers();
    };
  }, [cultureAreas, cultureBuildings, cultureLegend, ready, zoom]);

  useEffect(() => {
    for (const marker of cultureMarkersRef.current) {
      const element = marker.getElement();
      const id = Number(element.dataset.cultureId);
      element.classList.toggle(
        "hot",
        Number.isFinite(id) && (id === hoverCultureId || id === selectedCultureId),
      );
    }
  }, [hoverCultureId, selectedCultureId, cultureBuildings, cultureLegend, zoom]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const popup = () => {
      if (!culturePopupRef.current) {
        culturePopupRef.current = new Popup({
          closeButton: true,
          maxWidth: "280px",
          offset: 16,
          className: "culture-popup",
        });
      }
      return culturePopupRef.current;
    };
    const showBuilding = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const entry = Number(feature?.properties?.entry);
      if (!Number.isFinite(entry)) return;
      const building =
        cultureBuildingsRef.current.find((item) => item.entry === entry) ??
        ({
          entry,
          name: String(feature?.properties?.name ?? "Listed building"),
          grade: (String(feature?.properties?.grade ?? "II") as ListedGrade),
          lon: event.lngLat.lng,
          lat: event.lngLat.lat,
          walkM: Number(feature?.properties?.walkM ?? 0),
        } satisfies CultureBuilding);
      popupRef.current?.remove();
      popup().setLngLat(event.lngLat).setHTML(buildingPopupHtml(building)).addTo(map);
      callbacks.current.onSelectCulture(entry);
    };
    const showArea = (event: MapLayerMouseEvent) => {
      const name = String(event.features?.[0]?.properties?.name ?? "Conservation area");
      popup().setLngLat(event.lngLat).setHTML(areaPopupHtml(name)).addTo(map);
    };
    const hoverBuilding = (event: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const entry = Number(event.features?.[0]?.properties?.entry);
      callbacks.current.onHoverCulture(Number.isFinite(entry) ? entry : null);
    };
    const leaveBuilding = () => {
      map.getCanvas().style.cursor = "";
      callbacks.current.onHoverCulture(null);
    };
    const hoverArea = () => {
      map.getCanvas().style.cursor = "pointer";
    };
    const leaveArea = () => {
      map.getCanvas().style.cursor = "";
    };
    const clickCluster = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const clusterId = Number(feature?.properties?.cluster_id);
      const source = map.getSource("culture-buildings") as GeoJSONSource | undefined;
      if (!feature || !source || !Number.isFinite(clusterId)) return;
      const coordinates = (feature.geometry as GeoJSON.Point).coordinates as [number, number];
      void source.getClusterExpansionZoom(clusterId).then((zoomLevel) => {
        map.easeTo({ center: coordinates, zoom: zoomLevel });
      });
    };
    map.on("click", "culture-points", showBuilding);
    map.on("click", "culture-clusters", clickCluster);
    map.on("click", "culture-areas", showArea);
    map.on("mouseenter", "culture-points", hoverBuilding);
    map.on("mouseleave", "culture-points", leaveBuilding);
    map.on("mouseenter", "culture-areas", hoverArea);
    map.on("mouseleave", "culture-areas", leaveArea);
    map.on("mouseenter", "culture-clusters", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "culture-clusters", () => {
      map.getCanvas().style.cursor = "";
    });
    return () => {
      map.off("click", "culture-points", showBuilding);
      map.off("click", "culture-clusters", clickCluster);
      map.off("click", "culture-areas", showArea);
      map.off("mouseenter", "culture-points", hoverBuilding);
      map.off("mouseleave", "culture-points", leaveBuilding);
      map.off("mouseenter", "culture-areas", hoverArea);
      map.off("mouseleave", "culture-areas", leaveArea);
      culturePopupRef.current?.remove();
    };
  }, [ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getLayer("culture-points")) return;
    const active = selectedCultureId ?? hoverCultureId;
    map.setPaintProperty("culture-points", "circle-stroke-color", [
      "case",
      ["==", ["get", "entry"], active ?? -1],
      "#10262c",
      "#ffffff",
    ]);
    map.setPaintProperty("culture-points", "circle-stroke-width", [
      "case",
      ["==", ["get", "entry"], active ?? -1],
      3,
      ["==", ["get", "grade"], "I"],
      1.8,
      1.2,
    ]);
  }, [hoverCultureId, ready, selectedCultureId]);

  useEffect(() => {
    if (!cultureLegend) culturePopupRef.current?.remove();
  }, [cultureBuildings, cultureLegend]);

  const cultureFocusRef = useRef({
    selectedCultureId,
    cultureBuildings,
    cultureLegend,
  });
  cultureFocusRef.current = { selectedCultureId, cultureBuildings, cultureLegend };

  useEffect(() => {
    const map = mapRef.current;
    const focus = cultureFocusRef.current;
    if (!map || !ready || !focus.cultureLegend || !cultureFocusNonce || focus.selectedCultureId == null) {
      return;
    }
    const building = focus.cultureBuildings.find((item) => item.entry === focus.selectedCultureId);
    if (!building) return;
    map.easeTo({
      center: [building.lon, building.lat],
      zoom: Math.max(map.getZoom(), 16),
      duration: 450,
    });
    if (!culturePopupRef.current) {
      culturePopupRef.current = new Popup({
        closeButton: true,
        maxWidth: "280px",
        offset: 16,
        className: "culture-popup",
      });
    }
    culturePopupRef.current
      .setLngLat([building.lon, building.lat])
      .setHTML(buildingPopupHtml(building))
      .addTo(map);
  }, [cultureFocusNonce, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !selectedId || !overlayFitKey) return;
    const row = scoresRef.current.find((item) => item.id === selectedId);
    if (!row) return;
    const center: [number, number] = row.station
      ? [row.station.lon, row.station.lat]
      : row.area.centroid;
    if (overlayFitKey.startsWith("culture") && cultureOutline?.features[0]) {
      const bounds = geometryBounds(cultureOutline.features[0].geometry as ZoneCollection["features"][number]["geometry"]);
      if (bounds) {
        map.fitBounds(bounds, {
          padding: { top: 72, bottom: 48, left: 36, right: 36 },
          duration: 600,
          maxZoom: 14.4,
        });
        return;
      }
    }
    if (strictRent && overlayFitKey.startsWith("rent") && row.station) {
      const feature = zones.features.find((item) => String(item.properties.id) === row.station?.id);
      const bounds = feature ? geometryBounds(feature.geometry) : null;
      if (bounds) {
        map.fitBounds(bounds, {
          padding: { top: 72, bottom: 48, left: 36, right: 36 },
          duration: 600,
          maxZoom: 14.4,
        });
        return;
      }
    }
    const radiusKm = overlayFitKey.startsWith("rent") ? 0.9 : 1.3;
    const latPad = radiusKm / 111.32;
    const lonPad = radiusKm / (111.32 * Math.cos((center[1] * Math.PI) / 180));
    map.fitBounds(
      [
        [center[0] - lonPad, center[1] - latPad],
        [center[0] + lonPad, center[1] + latPad],
      ],
      { padding: { top: 72, bottom: 48, left: 36, right: 36 }, duration: 600, maxZoom: 14.4 },
    );
  }, [cultureOutline, overlayFitKey, ready, selectedId, strictRent, zones]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const pitch = dimension === "3d" ? 52 : 0;
    const bearing = dimension === "3d" ? -15 : 0;
    map.easeTo({ pitch, bearing, duration: 700 });
  }, [dimension, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const pitch = dimension === "3d" ? 52 : 0;
    const bearing = dimension === "3d" ? -15 : 0;
    if (flowMode) return;
    if (focusMode === "london") {
      const [[west, south], [east, north]] = city.city.bounds;
      map.fitBounds(
        [
          [west, south],
          [east, north],
        ],
        { padding: 36, duration: 800, maxZoom: 11, pitch, bearing },
      );
      return;
    }
    const bounds = new LngLatBounds();
    let count = 0;
    for (const row of scores) {
      if (row.excluded) continue;
      if (row.station) bounds.extend([row.station.lon, row.station.lat]);
      else bounds.extend(row.area.centroid);
      count += 1;
    }
    for (const poi of pois) {
      bounds.extend([poi.lon, poi.lat]);
      count += 1;
    }
    if (!count) {
      const [[west, south], [east, north]] = city.city.bounds;
      map.fitBounds(
        [
          [west, south],
          [east, north],
        ],
        { padding: 36, duration: 800, maxZoom: 11, pitch, bearing },
      );
      return;
    }
    map.fitBounds(bounds, {
      padding: { top: 96, bottom: 120, left: 56, right: 56 },
      duration: 850,
      maxZoom: 13.1,
      pitch,
      bearing,
    });
  }, [focusMode, focusNonce, city, scores, pois, dimension, ready, flowMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !flowMode || !flowBounds) return;
    const pitch = dimension === "3d" ? 52 : 0;
    const bearing = dimension === "3d" ? -15 : 0;
    map.fitBounds(
      [
        [flowBounds[0], flowBounds[1]],
        [flowBounds[2], flowBounds[3]],
      ],
      {
        padding: { top: 108, bottom: 56, left: 48, right: 48 },
        duration: 800,
        maxZoom: 12.4,
        pitch,
        bearing,
      },
    );
  }, [flowMode, flowBounds, flowFitKey, dimension, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !selectedId) return;
    if (routeBounds && !fitPlace) {
      const pitch = dimension === "3d" ? 52 : 0;
      const bearing = dimension === "3d" ? -15 : 0;
      map.fitBounds(
        [
          [routeBounds[0], routeBounds[1]],
          [routeBounds[2], routeBounds[3]],
        ],
        {
          padding: { top: 88, bottom: 110, left: 56, right: 48 },
          duration: 700,
          maxZoom: 14.2,
          pitch,
          bearing,
        },
      );
      return;
    }
    const row = scoresRef.current.find((item) => item.id === selectedId);
    if (!row) return;
    const center: [number, number] = row.station
      ? [row.station.lon, row.station.lat]
      : row.area.centroid;
    map.easeTo({
      center,
      zoom: Math.max(map.getZoom(), row.station ? 13.4 : 11.6),
      duration: 700,
    });
  }, [selectedId, ready, routeBounds, routeFitKey, dimension, fitPlace]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = pois.map((poi) => {
      const element = document.createElement("button");
      element.type = "button";
      element.className = [
        "poi-marker",
        flowMode ? "night" : "",
        poi.enabled === false ? "off" : "",
      ]
        .filter(Boolean)
        .join(" ");
      element.textContent = poi.name.slice(0, 1).toUpperCase();
      element.title = poi.name;
      const marker = new Marker({ element, draggable: true })
        .setLngLat([poi.lon, poi.lat])
        .addTo(map);
      marker.on("dragend", () => {
        const next = marker.getLngLat();
        callbacks.current.onMovePoi(poi.id, next.lat, next.lng);
      });
      return marker;
    });
  }, [pois, ready, flowMode]);

  return (
    <div className={flowMode ? "map-shell night" : "map-shell"}>
      <div ref={containerRef} className="map" />
      {flowMode && topologyLoading ? (
        <div className="map-compute" role="status">
          <span className="spinner" aria-hidden="true" />
          {topologyLoadLabel}
        </div>
      ) : null}
      <div className="map-legend" aria-label={flowMode ? "Line flow legend" : "Score legend"}>
        {flowMode ? (
          <>
            <div className="legend-title">Transit flow</div>
            <div className="heat-bar" />
            <div className="legend-ticks">
              <span>Less used</span>
              <span>Most used</span>
            </div>
            <div className="legend-keys">
              <span>Thicker lines carry more trips</span>
              <span>
                <i className="swatch poi" /> POI pin
              </span>
              <span>Gold rings mark key hubs</span>
            </div>
          </>
        ) : view === "postcodes" ? (
          <>
        <div className="legend-title">Rent per bed</div>
        <div className="legend-bar rent-legend-bar" />
        <div className="legend-ticks">
          <span>£{Math.round(postcodeRange.min).toLocaleString("en-GB")}</span>
          <span>£{Math.round((postcodeRange.min + postcodeRange.max) / 2).toLocaleString("en-GB")}</span>
          <span>£{Math.round(postcodeRange.max).toLocaleString("en-GB")}</span>
        </div>
        <div className="legend-keys">
          <span>
            <i className="swatch excluded" /> Fewer than 4 listings
          </span>
          <span>Green is cheaper. Red is dearer.</span>
          <span>Wikipedia district outlines, CC BY-SA 3.0</span>
        </div>
          </>
        ) : (
          <>
        <div className="legend-title">Score scale</div>
        <div className="legend-bar" />
        <div className="legend-ticks">
          <span>{formatScore(range.min)}</span>
          <span>{formatScore(range.mid)}</span>
          <span>{formatScore(range.max)}</span>
        </div>
        <div className="legend-keys">
          <span>
            <i className="swatch excluded" /> Excluded
          </span>
          <span>
            <i className="swatch poi" /> POI pin
          </span>
          <span>Dim zone: low rent confidence</span>
        </div>
          </>
        )}
        {routes.features.length ? (
          <div className="legend-keys">
            <span>
              <i className="swatch route-line" /> Rail line colour
            </span>
            <span>
              <i className="swatch route-bus" /> Bus
            </span>
            <span>
              <i className="swatch route-walk" /> Walk, dashed
            </span>
            <span>
              <i className="swatch route-cycle" /> Cycle
            </span>
            <span>
              <i className="swatch route-approx" /> Approximate path
            </span>
            <span>
              <i className="swatch route-change" /> Change
            </span>
          </div>
        ) : null}
        {showGroceries ? (
          <div className="legend-keys grocery-legend">
            {GROCERY_BRAND_ORDER.filter((id) =>
              groceryData.features.some((feature) => feature.properties?.brandId === id),
            ).map((id) => {
              const brand = brandById(id);
              return (
                <span key={id}>
                  <i
                    className="brand-badge small"
                    style={{ background: brand.fill, color: brand.ink, borderColor: brand.ring }}
                  >
                    {brand.letter}
                  </i>
                  {brand.name}
                </span>
              );
            })}
            <span>
              <i className="brand-badge large legend-size"> </i>
              Big store
            </span>
            <span>
              <i className="brand-badge small legend-size"> </i>
              Small store
            </span>
          </div>
        ) : null}
        {cultureLegend ? (
          <div className="legend-keys culture-legend">
            <span>
              <i className="culture-dot grade-i" /> Grade I
            </span>
            <span>
              <i className="culture-dot grade-iis" /> Grade II*
            </span>
            <span>
              <i className="culture-dot grade-ii" /> Grade II
            </span>
            <span>
              <i className="culture-area-swatch" /> Conservation area
            </span>
          </div>
        ) : null}
        {rentLegend ? (
          <div className="legend-keys">
            <span>Price pills show rent per bed. Green is cheaper. Red is dearer.</span>
            <span>A dashed pill marks a postcode location. A dashed area mark is a district centroid.</span>
            <span>
              {strictRent
                ? "Strict rent uses the listing median inside this station's zone. A station needs at least 4 listings."
                : "The dashed ring is the 800 m listing search. Rent is the listing median. A station needs at least 4 listings."}
            </span>
          </div>
        ) : null}
        {dimension === "3d" && view !== "postcodes" ? <div className="legend-note">Height = score</div> : null}
        <div className="legend-note">
          {placing
            ? "Click the map to place the new pin."
            : flowMode
              ? "Hover or click a line to see its share and the stations that use it."
              : view === "postcodes"
                ? "Hover or click a district to see its rent and stations."
                : "Click a zone or station to open its details."}
        </div>
      </div>
    </div>
  );
}
