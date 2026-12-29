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
import type { BoroughGeometry, CityBundle, StationRecord } from "../city/schema";
import { activeScoreRange, formatScore, scoreColour, scoreHeight } from "../scoring/colour";
import type { AreaScore } from "../scoring/score";
import {
  buildContourSurface,
  buildVoronoiZones,
  nearestOpenStation,
  paintZones,
} from "../scoring/zones";
import type { DimensionMode, Poi, ViewMode, ZoneDesign } from "../state/types";

interface MapViewProps {
  city: CityBundle;
  geometry: BoroughGeometry;
  stations: StationRecord[];
  scores: AreaScore[];
  pois: Poi[];
  selectedId: string | null;
  hoverId: string | null;
  placing: boolean;
  view: ViewMode;
  showBoundaries: boolean;
  showStationDots: boolean;
  dimension: DimensionMode;
  zoneDesign: ZoneDesign;
  focusMode: "results" | "london";
  focusNonce: number;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  onPlace: (lat: number, lon: number) => void;
  onMovePoi: (id: string, lat: number, lon: number) => void;
}

const BASE_STYLE = {
  version: 8 as const,
  sources: {
    base: {
      type: "raster" as const,
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      attribution: "Esri, HERE, Garmin, © OpenStreetMap contributors",
    },
    labels: {
      type: "raster" as const,
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
    },
  },
  layers: [
    { id: "base", type: "raster" as const, source: "base" },
    { id: "labels", type: "raster" as const, source: "labels" },
  ],
};

function emptyCollection(): GeoJSON.FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

function setSource(map: MapLibreMap, id: string, data: GeoJSON.GeoJSON) {
  const source = map.getSource(id) as GeoJSONSource | undefined;
  source?.setData(data);
}

function setVisible(map: MapLibreMap, id: string, visible: boolean) {
  if (!map.getLayer(id)) return;
  map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
}

export default function MapView({
  city,
  geometry,
  stations,
  scores,
  pois,
  selectedId,
  hoverId,
  placing,
  view,
  showBoundaries,
  showStationDots,
  dimension,
  zoneDesign,
  focusMode,
  focusNonce,
  onSelect,
  onHover,
  onPlace,
  onMovePoi,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const [ready, setReady] = useState(false);
  const placingRef = useRef(placing);
  const viewRef = useRef(view);
  const stationsRef = useRef(stations);
  const scoresRef = useRef(scores);
  const callbacks = useRef({ onSelect, onHover, onPlace, onMovePoi });

  placingRef.current = placing;
  viewRef.current = view;
  stationsRef.current = stations;
  scoresRef.current = scores;
  callbacks.current = { onSelect, onHover, onPlace, onMovePoi };

  const range = useMemo(() => activeScoreRange(scores), [scores]);
  const scoreById = useMemo(() => new Map(scores.map((row) => [row.id, row])), [scores]);
  const [voronoi, setVoronoi] = useState<ReturnType<typeof buildVoronoiZones>>({
    type: "FeatureCollection",
    features: [],
  });
  useEffect(() => {
    const handle = window.setTimeout(() => {
      setVoronoi(buildVoronoiZones(stations, geometry));
    }, 0);
    return () => window.clearTimeout(handle);
  }, [stations, geometry]);
  const paintedZones = useMemo(
    () => paintZones(voronoi, scoreById, range, selectedId, hoverId),
    [voronoi, scoreById, range, selectedId, hoverId],
  );
  const [contours, setContours] = useState<ReturnType<typeof buildContourSurface> | null>(null);
  useEffect(() => {
    if (view !== "stations" || zoneDesign !== "contours") {
      setContours(null);
      return;
    }
    const handle = window.setTimeout(() => {
      setContours(buildContourSurface(stations, scores, geometry, city.city.bounds, range));
    }, 0);
    return () => window.clearTimeout(handle);
  }, [view, zoneDesign, stations, scores, geometry, city.city.bounds, range]);

  const boroughData = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: "FeatureCollection",
      features: geometry.features.map((feature) => {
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
            height: scoreHeight(score, excluded),
          },
          geometry: feature.geometry,
        };
      }),
    };
  }, [geometry, scoreById, range]);

  const stationData = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: "FeatureCollection",
      features: stations.map((station) => {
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

    const pickId = (event: MapLayerMouseEvent): string | null => {
      const feature = event.features?.[0];
      if (!feature) return null;
      const id = feature.properties?.id;
      if (typeof id === "string" && !id.startsWith("band-") && !id.startsWith("hill-")) {
        return id;
      }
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
      const id = pickId(event);
      if (id) callbacks.current.onSelect(id);
    };

    map.on("load", () => {
      map.addSource("boroughs", { type: "geojson", data: emptyCollection() });
      map.addSource("zones", { type: "geojson", data: emptyCollection() });
      map.addSource("contours", { type: "geojson", data: emptyCollection() });
      map.addSource("contour-lines", { type: "geojson", data: emptyCollection() });
      map.addSource("hills", { type: "geojson", data: emptyCollection() });
      map.addSource("stations", { type: "geojson", data: emptyCollection() });

      map.addLayer({
        id: "borough-fill",
        type: "fill",
        source: "boroughs",
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": 0.72,
        },
      });
      map.addLayer({
        id: "borough-extrusion",
        type: "fill-extrusion",
        source: "boroughs",
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-opacity": 0.88,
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
          "fill-opacity": ["case", ["get", "excluded"], 0.42, 0.78],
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
          "fill-extrusion-opacity": 0.9,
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
        id: "contour-fill",
        type: "fill",
        source: "contours",
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": 0.62,
        },
      });
      map.addLayer({
        id: "contour-extrusion",
        type: "fill-extrusion",
        source: "contours",
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.92,
        },
      });
      map.addLayer({
        id: "contour-line",
        type: "line",
        source: "contour-lines",
        paint: {
          "line-color": "#ffffff",
          "line-width": 0.7,
          "line-opacity": 0.7,
        },
      });
      map.addLayer({
        id: "hill-extrusion",
        type: "fill-extrusion",
        source: "hills",
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-opacity": 0.92,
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

      const interactive = [
        "borough-fill",
        "borough-extrusion",
        "zone-fill",
        "zone-extrusion",
        "contour-fill",
        "contour-extrusion",
        "hill-extrusion",
        "station-dots",
      ];
      for (const layer of interactive) {
        map.on("click", layer, onClick);
        map.on("mousemove", layer, (event) => {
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
      map.on("click", (event) => {
        if (!placingRef.current) return;
        const hits = map.queryRenderedFeatures(event.point, { layers: interactive });
        if (hits.length) return;
        callbacks.current.onPlace(event.lngLat.lat, event.lngLat.lng);
      });
      setReady(true);
      map.resize();
    });

    return () => {
      setReady(false);
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      popupRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, [city]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    setSource(map, "boroughs", boroughData);
    setSource(map, "zones", paintedZones as unknown as GeoJSON.FeatureCollection);
    setSource(map, "stations", stationData);
    if (contours) {
      setSource(map, "contours", contours.fills as unknown as GeoJSON.FeatureCollection);
      setSource(map, "contour-lines", contours.lines as unknown as GeoJSON.FeatureCollection);
      setSource(map, "hills", contours.hills as unknown as GeoJSON.FeatureCollection);
    }

    const stationsView = view === "stations";
    const flat = dimension === "2d";
    setVisible(map, "borough-fill", view === "boroughs" && flat);
    setVisible(map, "borough-extrusion", view === "boroughs" && !flat);
    setVisible(map, "borough-line", showBoundaries || view === "boroughs");
    setVisible(map, "zone-fill", stationsView && zoneDesign === "borders" && flat);
    setVisible(map, "zone-extrusion", stationsView && zoneDesign === "borders" && !flat);
    setVisible(map, "zone-line", stationsView && zoneDesign === "borders");
    setVisible(map, "contour-fill", stationsView && zoneDesign === "contours" && flat);
    setVisible(map, "contour-line", stationsView && zoneDesign === "contours" && flat);
    setVisible(map, "contour-extrusion", stationsView && zoneDesign === "contours" && !flat);
    setVisible(map, "hill-extrusion", false);
    setVisible(
      map,
      "station-dots",
      stationsView && (showStationDots || zoneDesign === "contours"),
    );
  }, [
    boroughData,
    paintedZones,
    stationData,
    contours,
    view,
    dimension,
    zoneDesign,
    showBoundaries,
    showStationDots,
    ready,
  ]);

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
  }, [focusMode, focusNonce, city, scores, pois, dimension, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = pois.map((poi) => {
      const element = document.createElement("button");
      element.type = "button";
      element.className = "poi-marker";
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
  }, [pois, ready]);

  return (
    <div className="map-shell">
      <div ref={containerRef} className="map" />
      <div className="map-legend" aria-label="Score legend">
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
        </div>
        {dimension === "3d" ? <div className="legend-note">Height = score</div> : null}
        <div className="legend-note">
          {placing
            ? "Click the map to place the new pin."
            : "Click a zone or station to open its score."}
        </div>
      </div>
    </div>
  );
}
