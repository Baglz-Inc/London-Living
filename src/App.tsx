import { useEffect, useMemo, useState, type DragEvent } from "react";
import type { GroceryBundle } from "./city/grocerySchema";
import type {
  BoroughGeometry,
  CityBundle,
  FactorId,
  HomeSize,
  PlaceRecord,
  StationRecord,
  StationsBundle,
  TransitGraph,
} from "./city/schema";
import MapErrorBoundary from "./components/MapErrorBoundary";
import MapView from "./components/MapView";
import ModeToggles from "./components/ModeToggles";
import { formatKm } from "./scoring/geo";
import { summariseGroceries, todayHours, type GrocerySummary } from "./scoring/grocery";
import { derivedFactorWeights, moveItem, rocPercent } from "./scoring/priority";
import { scoreAreas, scoreStations, type AreaScore } from "./scoring/score";
import { buildGraphIndex } from "./scoring/travel";
import { PRESETS } from "./state/presets";
import {
  FACTOR_LABELS,
  HOME_LABELS,
  type AppState,
  type Poi,
} from "./state/types";
import { DEFAULT_MODES } from "./state/types";
import { newPoiId, readState, withPoiWeights, writeState } from "./state/urlState";

function money(value: number | null | undefined): string {
  if (value == null) return "Not published";
  return `£${Math.round(value).toLocaleString("en-GB")}`;
}

function rentRangeLabel(row: AreaScore): string {
  if (row.rentPerBedLow != null && row.rentPerBedHigh != null) {
    return `${money(row.rentPerBedLow)}–${money(row.rentPerBedHigh)}/bed`;
  }
  return `${money(row.rentPerBed)}/bed`;
}

function num(value: number | null | undefined, digits = 2): string {
  if (value == null) return "Not published";
  return value.toFixed(digits);
}

function minutesLabel(value: number | null | undefined): string {
  if (value == null) return "None in range";
  return `${Math.round(value)} min`;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export default function App() {
  const [city, setCity] = useState<CityBundle | null>(null);
  const [geometry, setGeometry] = useState<BoroughGeometry | null>(null);
  const [stationsBundle, setStationsBundle] = useState<StationsBundle | null>(null);
  const [graphData, setGraphData] = useState<TransitGraph | null>(null);
  const [groceries, setGroceries] = useState<GroceryBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<AppState | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [focusMode, setFocusMode] = useState<"results" | "london">("results");
  const [focusNonce, setFocusNonce] = useState(0);
  const [dragPoi, setDragPoi] = useState<number | null>(null);
  const [dragFactor, setDragFactor] = useState<number | null>(null);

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
    ])
      .then(([nextCity, nextGeometry, nextStations, nextGraph, nextGroceries]) => {
        setCity(nextCity);
        setGeometry(nextGeometry);
        setStationsBundle(nextStations);
        setGraphData(nextGraph);
        setGroceries(nextGroceries);
        setState(readState(nextCity));
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    if (state) writeState(state);
  }, [state]);

  const graph = useMemo(() => {
    if (!stationsBundle || !graphData) return null;
    return buildGraphIndex(stationsBundle.stations, graphData);
  }, [stationsBundle, graphData]);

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

  const stationScores = useMemo(() => {
    if (!city || !state || !stationsBundle || !graph || !graphData || !weights) {
      return [];
    }
    const pois = withPoiWeights(state.pois);
    const limits = { largeWalkMin: state.largeWalkMin, lateWalkMin: state.lateWalkMin };
    return scoreStations(
      stationsBundle.stations,
      city.areas,
      pois,
      weights,
      state.flatSize,
      state.maxRent,
      state.maxPerBed,
      state.constraintMode,
      graph,
      graphData.assumptions.stationAccessMinutes,
      state.sortMode,
      groceryById,
      limits,
    );
  }, [city, state, stationsBundle, graph, graphData, weights, groceryById]);

  const scores = useMemo(() => {
    if (!city || !geometry || !state || !stationsBundle || !graph || !graphData || !weights) {
      return [];
    }
    if (state.view === "stations") return stationScores;
    const pois = withPoiWeights(state.pois);
    const limits = { largeWalkMin: state.largeWalkMin, lateWalkMin: state.lateWalkMin };
    return scoreAreas(
      city.areas,
      geometry,
      pois,
      weights,
      state.flatSize,
      state.maxRent,
      state.maxPerBed,
      state.constraintMode,
      graph,
      state.sortMode,
      groceryById,
      limits,
    );
  }, [city, geometry, state, stationsBundle, graph, graphData, weights, groceryById, stationScores]);

  const selected = scores.find((row) => row.id === state?.selectedId) ?? null;
  const compareRows = scores.filter((row) => state?.compareIds.includes(row.id));

  const focusSignature = state
    ? [
        state.presetId ?? "",
        state.constraintMode,
        state.flatSize,
        state.maxRent ?? "",
        state.maxPerBed ?? "",
        state.largeWalkMin ?? "",
        state.lateWalkMin ?? "",
        state.pois
          .map(
            (poi) =>
              `${poi.id}:${poi.lat.toFixed(5)}:${poi.lon.toFixed(5)}:${poi.maxTravelMin ?? ""}:${poi.maxDistanceKm ?? ""}:${poi.modes.transit}${poi.modes.walk}${poi.modes.cycle}`,
          )
          .join("|"),
      ].join(";")
    : "";

  useEffect(() => {
    if (!focusSignature) return;
    setFocusMode("results");
    setFocusNonce((value) => value + 1);
  }, [focusSignature]);

  const matches = useMemo(() => {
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

  if (error) {
    return (
      <main className="app">
        <p className="lede">{error}</p>
      </main>
    );
  }
  if (!city || !geometry || !stationsBundle || !graphData || !groceries || !state || !weights) {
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
    };
    setState((current) =>
      current
        ? { ...current, pois: withPoiWeights([...current.pois, poi]), presetId: null }
        : current,
    );
    setQuery("");
    setPlacing(false);
  };

  const stationByName = (name: string): StationRecord | undefined =>
    stationsBundle.stations.find((station) => station.name === name);

  const applyPreset = (id: string) => {
    const preset = PRESETS.find((item) => item.id === id);
    if (!preset) return;
    setState((current) => {
      if (!current) return current;
      let pois = current.pois;
      if (preset.pois) {
        pois = preset.pois.map((poi) => {
          const station =
            poi.name === "Work"
              ? stationByName("London Bridge")
              : poi.name === "Hockey"
                ? stationByName("Alexandra Palace")
                : poi.name === "Paddington"
                  ? stationByName("Paddington")
                  : undefined;
          return {
            ...poi,
            id: newPoiId(),
            lat: station?.lat ?? poi.lat,
            lon: station?.lon ?? poi.lon,
            modes: { ...poi.modes },
          };
        });
      }
      return {
        ...current,
        factorOrder: [...preset.factorOrder],
        factorOff: [...(preset.factorOff ?? [])],
        flatSize: preset.flatSize ?? current.flatSize,
        pois: withPoiWeights(pois),
        presetId: preset.id,
        view: "stations",
        constraintMode: "minutes",
        selectedId: null,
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

  const visibleScores = scores.slice(0, state.view === "stations" ? 80 : scores.length);
  const openRanked = scores.filter((row) => !row.excluded);
  const rankOf = (id: string) => {
    const index = openRanked.findIndex((row) => row.id === id);
    return index < 0 ? null : index + 1;
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="mark">L</div>
          <div>
            <h1>Where should I live?</h1>
            <p className="lede">
              Score London station hubs and boroughs from commute, rent per bed, groceries,
              safety, wellbeing, green cover, and transport. The site uses local public data only.
            </p>
          </div>
        </div>
        <div className="top-actions">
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
        </div>
      </header>

      <div className="layout">
        <section className="map-wrap">
          <MapErrorBoundary>
            <MapView
              city={city}
              geometry={geometry}
              stations={stationsBundle.stations}
              stores={groceries.stores}
              scores={scores}
              pois={state.pois}
              selectedId={state.selectedId}
              hoverId={hoverId}
              placing={placing}
              view={state.view}
              showBoundaries={state.showBoundaries}
              showStationDots={state.showStationDots}
              showGroceries={state.showGroceries}
              dimension={state.dimension}
              focusMode={focusMode}
              focusNonce={focusNonce}
              onSelect={(id) =>
                setState((current) => (current ? { ...current, selectedId: id } : current))
              }
              onHover={setHoverId}
              onPlace={(lat, lon) => addPoi({ name: "Dropped pin", lat, lon })}
              onMovePoi={(id, lat, lon) => setPoi(id, { lat, lon })}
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
            <label className="toggle">
              <input
                type="checkbox"
                checked={state.showBoundaries}
                onChange={(event) =>
                  update({ showBoundaries: event.target.checked, presetId: state.presetId })
                }
              />
              Borough lines
            </label>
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
            <label className="toggle">
              <input
                type="checkbox"
                checked={state.showGroceries}
                onChange={(event) =>
                  update({ showGroceries: event.target.checked, presetId: state.presetId })
                }
              />
              Grocery stores
            </label>
          </div>
          {selected && (
            <PlaceDetail
              row={selected}
              scores={stationScores}
              rank={rankOf(selected.id)}
              openCount={openRanked.length}
              flatSize={state.flatSize}
              pois={state.pois}
              weights={weights}
              sources={[...city.sources, ...groceries.sources]}
              stations={stationsBundle.stations}
              groceryBuiltAt={groceries.builtAt}
              compareIds={state.compareIds}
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
          )}
        </section>

        <aside className="sidebar">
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
                  <strong>{preset.name}</strong>
                  <br />
                  <small>{preset.summary}</small>
                </button>
              ))}
            </div>
          </section>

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
                placeholder="Farringdon, Angel, Old Street…"
              />
            </label>
            {matches.length > 0 && (
              <div className="search-results">
                {matches.map((place) => (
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
            <div className="row" style={{ marginTop: 8 }}>
              <button className="ghost" type="button" onClick={() => setPlacing((value) => !value)}>
                {placing ? "Cancel map click" : "Place pin on map"}
              </button>
            </div>
            {state.pois.map((poi, index) => (
              <div
                className="poi"
                key={poi.id}
                draggable
                onDragStart={() => setDragPoi(index)}
                onDragOver={(event: DragEvent) => event.preventDefault()}
                onDrop={() => {
                  if (dragPoi != null) reorderPois(dragPoi, index);
                  setDragPoi(null);
                }}
              >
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
                      className="ghost"
                      aria-label={`Move ${poi.name} up`}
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
                      Up
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      aria-label={`Move ${poi.name} down`}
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
                      Down
                    </button>
                  </div>
                </div>
                <p className="weight-note">{rocPercent(state.pois.length, index)}% of the commute score</p>
                <div className="poi-tools">
                  <ModeToggles
                    modes={poi.modes}
                    onChange={(modes) => setPoi(poi.id, { modes })}
                  />
                  <label className="field minutes-field">
                    {state.constraintMode === "minutes" ? "Max minutes" : "Max km"}
                    <input
                      type="number"
                      min={0}
                      step={state.constraintMode === "minutes" ? 1 : 0.5}
                      placeholder="None"
                      value={
                        state.constraintMode === "minutes"
                          ? (poi.maxTravelMin ?? "")
                          : (poi.maxDistanceKm ?? "")
                      }
                      aria-label="Maximum travel limit"
                      onChange={(event) => {
                        const value =
                          event.target.value === "" ? null : Number(event.target.value);
                        if (state.constraintMode === "minutes") {
                          setPoi(poi.id, { maxTravelMin: value });
                        } else {
                          setPoi(poi.id, { maxDistanceKm: value });
                        }
                      }}
                    />
                  </label>
                  <button
                    className="ghost"
                    type="button"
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
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </section>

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
                    <strong>{FACTOR_LABELS[factorId]}</strong>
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

          <section className="card">
            <h2>Home size and rent</h2>
            <label className="field">
              Bedrooms and people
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
            <label className="field">
              Maximum rent per bed (£/bed/mo)
              <input
                type="number"
                min={0}
                placeholder="No cap"
                value={state.maxPerBed ?? ""}
                onChange={(event) =>
                  update({
                    maxPerBed: event.target.value === "" ? null : Number(event.target.value),
                  })
                }
              />
            </label>
            <label className="field">
              Maximum monthly rent (£)
              <input
                type="number"
                min={0}
                placeholder="No cap"
                value={state.maxRent ?? ""}
                onChange={(event) =>
                  update({
                    maxRent: event.target.value === "" ? null : Number(event.target.value),
                  })
                }
              />
            </label>
            <label className="field">
              Large supermarket within this walk (minutes)
              <input
                type="number"
                min={1}
                placeholder="No grocery limit"
                value={state.largeWalkMin ?? ""}
                onChange={(event) =>
                  update({
                    largeWalkMin: event.target.value === "" ? null : Number(event.target.value),
                  })
                }
              />
            </label>
            <label className="field">
              Store open until midnight or 24 hours within this walk (minutes)
              <input
                type="number"
                min={1}
                placeholder="No late-night limit"
                value={state.lateWalkMin ?? ""}
                onChange={(event) =>
                  update({
                    lateWalkMin: event.target.value === "" ? null : Number(event.target.value),
                  })
                }
              />
            </label>
          </section>

          <section className="card">
            <h2>{state.view === "stations" ? "Ranked stations" : "Ranked boroughs"}</h2>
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
              {state.view === "stations" ? " The list shows the first 80 rows." : ""}
            </p>
            <div className="rank">
              {visibleScores.map((row, index) => (
                <button
                  key={row.id}
                  type="button"
                  className={`rank-item ${row.excluded ? "excluded" : ""} ${
                    state.selectedId === row.id || hoverId === row.id ? "active" : ""
                  }`}
                  onMouseEnter={() => setHoverId(row.id)}
                  onMouseLeave={() => setHoverId(null)}
                  onClick={() =>
                    setState((current) =>
                      current ? { ...current, selectedId: row.id } : current,
                    )
                  }
                >
                  <span>{row.excluded ? "–" : index + 1}</span>
                  <span>
                    {row.name}
                    {row.pareto ? <span className="badge">Pareto</span> : null}
                    <br />
                    <small className="muted">
                      {rentRangeLabel(row)}
                      {row.rentConfidence ? (
                        <span className={`badge confidence-${row.rentConfidence.toLowerCase()}`}>
                          {row.rentConfidence}
                        </span>
                      ) : null}
                      {row.poiJourneys
                        .slice(0, 3)
                        .map((item) =>
                          item.journey.best
                            ? ` · ${item.name} ${item.journey.best.label}`
                            : "",
                        )
                        .join("")}
                    </small>
                  </span>
                  <span className="score-pill">{row.excluded ? "Out" : row.score.toFixed(1)}</span>
                </button>
              ))}
            </div>
          </section>

          {compareRows.length >= 2 && <ComparePanel rows={compareRows} />}

          <section className="card sources">
            <h2>Sources and method</h2>
            <p>
              The compound score is a weighted mean of factor scores, scaled from 0 to 100.
              Factor weights and place weights use rank-order centroid weights from the priority
              lists. Proximity uses the fastest allowed mode and a decay of 1 / (1 + minutes / 20).
              Walking uses 4.8 km/h. Cycling uses 15.5 km/h. Both multiply straight-line distance
              by 1.25. Transit uses the bundled station graph.
            </p>
            <p>
              The grocery index uses Geolytix store points and OpenStreetMap hours. A missing OSM
              hour uses labelled typical brand hours. The index gives the largest weight to the
              walk to the nearest large store.
            </p>
            <ul>
              {[...city.sources, ...groceries.sources].map((source) => (
                <li key={source.id}>
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.title}
                  </a>
                  {" · "}
                  {source.vintage}. {source.notes}
                </li>
              ))}
            </ul>
            <p>Grocery build date: {groceries.builtAt}.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function factorRawLabel(row: AreaScore, factorId: FactorId): string {
  const factor = row.factors.find((item) => item.id === factorId);
  if (!factor || factor.raw == null) return "Not published";
  if (factorId === "affordability") return `${money(factor.raw)} per bed`;
  if (factorId === "safety") return `${factor.raw.toFixed(1)} offences per 1,000`;
  if (factorId === "green") return `${factor.raw.toFixed(1)}%`;
  if (factorId === "grocery") return `${factor.raw.toFixed(1)} / 100`;
  if (factorId === "proximity" || factorId === "wellbeing") return factor.raw.toFixed(2);
  if (factorId === "transit") {
    return row.station ? `${factor.raw} lines` : `PTAL ${factor.raw.toFixed(1)}`;
  }
  return String(factor.raw);
}

function PlaceDetail({
  row,
  scores,
  rank,
  openCount,
  flatSize,
  pois,
  weights,
  sources,
  stations,
  groceryBuiltAt,
  compareIds,
  onClose,
  onSelect,
  onToggleCompare,
}: {
  row: AreaScore;
  scores: AreaScore[];
  rank: number | null;
  openCount: number;
  flatSize: HomeSize;
  pois: Poi[];
  weights: Record<FactorId, number>;
  sources: CityBundle["sources"];
  stations: StationRecord[];
  groceryBuiltAt: string;
  compareIds: string[];
  onClose: () => void;
  onSelect: (id: string) => void;
  onToggleCompare: () => void;
}) {
  const rent = row.station?.rent[flatSize];
  const weightSum = row.factors.reduce((sum, factor) => sum + factor.weight, 0);
  const contributions = row.factors.map((factor) => {
    const points =
      weightSum === 0 ? 0 : (((factor.normalised ?? 0.5) * factor.weight) / weightSum) * 100;
    return { factor, points };
  });
  const pointSum = contributions.reduce((sum, item) => sum + item.points, 0);
  const boroughStations = stations
    .filter((station) => station.boroughId === row.area.id)
    .map((station) => scores.find((item) => item.id === station.id))
    .filter((item): item is AreaScore => item != null)
    .sort((a, b) => b.score - a.score);

  return (
    <aside className="detail-drawer" aria-label={`${row.name} details`} key={row.id}>
      <div className="detail-head">
        <div>
          <p className="muted">{row.kind === "station" ? row.station?.boroughName : "Borough"}</p>
          <h2>{row.name}</h2>
          <p>
            Score <strong>{row.excluded ? "Excluded" : row.score.toFixed(1)}</strong>
            {rank != null ? ` · rank ${rank} of ${openCount}` : ""}
            {row.pareto ? <span className="badge">Pareto</span> : null}
          </p>
        </div>
        <button className="ghost" type="button" onClick={onClose}>
          Close
        </button>
      </div>
      {row.exclusionReasons.map((reason) => (
        <p key={reason} className="muted">
          {reason}
        </p>
      ))}

      {row.kind === "borough" && (
        <section>
          <h3>Borough summary</h3>
          <p className="muted">
            {boroughStations.length} station hubs. Best open stations:
          </p>
          <ul>
            {boroughStations
              .filter((item) => !item.excluded)
              .slice(0, 5)
              .map((item) => (
                <li key={item.id}>
                  <button className="linkish" type="button" onClick={() => onSelect(item.id)}>
                    {item.name}
                  </button>{" "}
                  · {item.score.toFixed(1)} · {money(item.rentPerBed)}/bed
                </li>
              ))}
          </ul>
        </section>
      )}

      <section>
        <h3>Getting to your places</h3>
        {row.poiJourneys.map((item) => {
          const poi = pois.find((entry) => entry.id === item.poiId);
          const limit = poi?.maxTravelMin;
          const best = item.journey.best;
          const pass =
            limit == null || best == null ? null : Math.round(best.minutes) <= limit;
          return (
            <div className="journey" key={item.poiId}>
              <strong>{item.name}</strong>
              <p>
                Best mode: {best ? best.label : "No allowed mode"}
                {limit != null
                  ? ` · limit ${limit} min · ${pass ? "Pass" : "Fail"}`
                  : " · no minute limit"}
              </p>
              <ul>
                {item.journey.modes.map((mode) => (
                  <li key={mode.mode}>
                    {mode.label}
                    {best?.mode === mode.mode ? " · best" : ""}
                    <br />
                    <span className="muted">{mode.summary}</span>
                  </li>
                ))}
              </ul>
              <p className="muted">{formatKm(item.journey.straightKm)} straight line</p>
            </div>
          );
        })}
      </section>

      <section>
        <h3>Why this score</h3>
        <div className="stack" aria-label="Score contribution">
          {contributions
            .filter((item) => item.factor.weight > 0)
            .map((item) => (
              <span
                key={item.factor.id}
                style={{ width: `${Math.max(0, item.points)}%` }}
                title={`${FACTOR_LABELS[item.factor.id]} ${item.points.toFixed(1)}`}
              />
            ))}
        </div>
        <table className="score-table">
          <thead>
            <tr>
              <th>Factor</th>
              <th>Value</th>
              <th>0–100</th>
              <th>Weight</th>
              <th>Points</th>
              <th>London median</th>
            </tr>
          </thead>
          <tbody>
            {contributions.map(({ factor, points }) => {
              const raws = scores
                .map((item) => item.factors.find((entry) => entry.id === factor.id)?.raw)
                .filter((value): value is number => value != null);
              return (
                <tr key={factor.id}>
                  <td>{FACTOR_LABELS[factor.id]}</td>
                  <td>{factorRawLabel(row, factor.id)}</td>
                  <td>
                    {factor.normalised == null
                      ? "Neutral 50"
                      : Math.round(factor.normalised * 100)}
                  </td>
                  <td>{weights[factor.id]}%</td>
                  <td>{factor.weight > 0 ? points.toFixed(1) : "Off"}</td>
                  <td>{median(raws) == null ? "—" : median(raws)!.toFixed(1)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted">
          Points sum to {pointSum.toFixed(1)}. The displayed score is {row.score.toFixed(1)}.
        </p>
      </section>

      <section>
        <h3>Groceries</h3>
        {row.grocery ? (
          <>
            <p>
              Grocery index <strong>{row.grocery.index.toFixed(1)}</strong> / 100.
              Nearest large store: {minutesLabel(row.grocery.largeWalkMin)}.
              Nearest discounter: {minutesLabel(row.grocery.discounterWalkMin)}.
              Nearest late or 24 hour store: {minutesLabel(row.grocery.lateWalkMin)}.
            </p>
            <ul className="subscore">
              <li>Large-store walk: {Math.round(row.grocery.largeScore * 100)}</li>
              <li>Discounter nearby: {Math.round(row.grocery.discounterScore * 100)}</li>
              <li>
                Variety: {Math.round(row.grocery.varietyScore * 100)} · {row.grocery.storeCount}{" "}
                stores · {row.grocery.fasciaCount} brands
              </li>
              <li>Late night: {Math.round(row.grocery.lateScore * 100)}</li>
            </ul>
            <div className="store-list">
              {row.grocery.stores.length === 0 && (
                <p className="muted">No grocery store is within an 800 m walk of this point.</p>
              )}
              {row.grocery.stores.map((item) => (
                <div className="store-row" key={item.store.id}>
                  <div>
                    <strong>{item.store.name}</strong>
                    <div className="muted">
                      {item.store.fascia} · {Math.round(item.walkMin)} min walk · {item.ring}
                    </div>
                    <div>
                      Today: {todayHours(item.store)}
                      {item.store.hoursEstimated ? " · Estimated hours" : ""}
                    </div>
                    <div className="muted">
                      Hours source: {item.store.hoursSource === "osm" ? "OpenStreetMap" : "Typical brand hours"}{" "}
                      · {item.store.hoursDate}
                    </div>
                  </div>
                  <div className="store-badges">
                    <span className={`badge ${item.store.sizeClass}`}>
                      {item.store.sizeClass === "large" ? "Large" : "Small"}
                    </span>
                    {item.store.discounter ? <span className="badge">Cheapest</span> : null}
                    {item.store.open24h ? <span className="badge late">24 hours</span> : null}
                    {!item.store.open24h && item.store.lateNight ? (
                      <span className="badge late">Late</span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="muted">Grocery data is not available for this place.</p>
        )}
      </section>

      <section>
        <h3>Data behind it</h3>
        <div className="facts">
          <div className="fact">
            <span className="muted">{HOME_LABELS[flatSize]} · £/bed/mo</span>
            <strong>{rentRangeLabel(row)}</strong>
          </div>
          <div className="fact">
            <span className="muted">Rent confidence</span>
            <strong>{row.rentConfidence ?? "Borough median"}</strong>
          </div>
          <div className="fact">
            <span className="muted">Total monthly rent</span>
            <strong>{money(row.rentMonthly)}</strong>
          </div>
          <div className="fact">
            <span className="muted">Crime per 1,000</span>
            <strong>{num(row.station?.crime.ratePer1000 ?? row.area.crime.ratePer1000, 1)}</strong>
          </div>
          <div className="fact">
            <span className="muted">Ward</span>
            <strong>{row.station?.wardName ?? "Borough"}</strong>
          </div>
          <div className="fact">
            <span className="muted">Wellbeing happiness</span>
            <strong>{num(row.area.wellbeing.happiness)}</strong>
          </div>
          <div className="fact">
            <span className="muted">Green cover</span>
            <strong>{num(row.area.greenCoverPct, 1)}%</strong>
          </div>
          <div className="fact">
            <span className="muted">Borough PTAL</span>
            <strong>
              {num(row.area.ptal.averageIndex, 1)} · {row.area.ptal.band}
            </strong>
          </div>
          <div className="fact">
            <span className="muted">Borough</span>
            <strong>{row.area.name}</strong>
          </div>
        </div>
        <p className="muted">{row.rentLabel}</p>
        {rent && (
          <div className="rent-evidence">
            <p>
              Confidence: <strong>{rent.confidence ?? "Low"}</strong>. Listing count within 800 m:{" "}
              {rent.listingCount}. Listing median: {money(rent.listingMedian)}.
              {rent.perBedQ1 != null && rent.perBedQ3 != null
                ? ` £/bed IQR range: ${money(rent.perBedQ1)} to ${money(rent.perBedQ3)}.`
                : " The £/bed range needs at least 4 listings."}
            </p>
            <p className="muted">
              Date range: {rent.dateFrom ?? "none"} to {rent.dateTo ?? "none"}. Sources:{" "}
              {(rent.listingSources ?? []).join(", ") || "none"}. Blend weight on listings:{" "}
              {rent.blendWeight == null ? "none" : rent.blendWeight}. Baseline monthly rent:{" "}
              {money(rent.baselineMonthly)}.
            </p>
            <p className="muted">
              Official ONS borough median: {money(rent.boroughMedian)}. MSOA-scaled estimate:{" "}
              {money(rent.msoaScaled)}
              {row.station?.msoaName ? ` for ${row.station.msoaName}` : ""}. Postcode district:{" "}
              {row.station?.postcodeDistrict ?? "not found"}. All listings within 800 m:{" "}
              {row.station?.listingsWithin800m ?? 0}.
            </p>
          </div>
        )}
        {row.station && (
          <p className="muted">
            {row.station.crime.note} Period: {row.station.crime.period}. Safety grain:{" "}
            {row.station.crime.granularity}.
          </p>
        )}
        {row.area.wellbeing.note ? <p className="muted">{row.area.wellbeing.note}</p> : null}
        <ul className="source-mini">
          {sources.map((source) => (
            <li key={source.id}>
              {source.title} · {source.vintage}
            </li>
          ))}
        </ul>
        <p className="muted">Grocery file date: {groceryBuiltAt}.</p>
      </section>

      <button className="ghost" type="button" onClick={onToggleCompare}>
        {compareIds.includes(row.id) ? "Remove from compare" : "Add to compare"}
      </button>
    </aside>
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
