import { useEffect, useMemo, useState } from "react";
import type {
  BoroughGeometry,
  CityBundle,
  HomeSize,
  PlaceRecord,
  StationRecord,
  StationsBundle,
  TransitGraph,
} from "./city/schema";
import MapView from "./components/MapView";
import { formatKm } from "./scoring/geo";
import { scoreAreas, scoreStations, type AreaScore } from "./scoring/score";
import { buildGraphIndex } from "./scoring/travel";
import { PRESETS } from "./state/presets";
import {
  FACTOR_LABELS,
  HOME_LABELS,
  type AppState,
  type Poi,
  type TravelMode,
} from "./state/types";
import { DEFAULT_MODES } from "./state/types";
import { newPoiId, readState, writeState } from "./state/urlState";

function money(value: number | null | undefined): string {
  if (value == null) return "Not published";
  return `£${Math.round(value).toLocaleString("en-GB")}`;
}

function num(value: number | null | undefined, digits = 2): string {
  if (value == null) return "Not published";
  return value.toFixed(digits);
}

const MODE_LABELS: Record<TravelMode, string> = {
  transit: "Public transport",
  walk: "Walking",
  cycle: "Cycling",
};

export default function App() {
  const [city, setCity] = useState<CityBundle | null>(null);
  const [geometry, setGeometry] = useState<BoroughGeometry | null>(null);
  const [stationsBundle, setStationsBundle] = useState<StationsBundle | null>(null);
  const [graphData, setGraphData] = useState<TransitGraph | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<AppState | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [focusMode, setFocusMode] = useState<"results" | "london">("results");
  const [focusNonce, setFocusNonce] = useState(0);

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
    ])
      .then(([nextCity, nextGeometry, nextStations, nextGraph]) => {
        setCity(nextCity);
        setGeometry(nextGeometry);
        setStationsBundle(nextStations);
        setGraphData(nextGraph);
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

  const scores = useMemo(() => {
    if (!city || !geometry || !state || !stationsBundle || !graph || !graphData) return [];
    if (state.view === "stations") {
      return scoreStations(
        stationsBundle.stations,
        city.areas,
        state.pois,
        state.weights,
        state.flatSize,
        state.maxRent,
        state.maxPerBed,
        state.constraintMode,
        graph,
        graphData.assumptions.stationAccessMinutes,
        state.sortMode,
      );
    }
    return scoreAreas(
      city.areas,
      geometry,
      state.pois,
      state.weights,
      state.flatSize,
      state.maxRent,
      state.maxPerBed,
      state.constraintMode,
      graph,
      state.sortMode,
    );
  }, [city, geometry, state, stationsBundle, graph, graphData]);

  const selected = scores.find((row) => row.id === state?.selectedId) ?? null;
  const compareRows = scores.filter((row) => state?.compareIds.includes(row.id));

  const focusSignature = state
    ? [
        state.presetId ?? "",
        state.constraintMode,
        state.flatSize,
        state.maxRent ?? "",
        state.maxPerBed ?? "",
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
  if (!city || !geometry || !stationsBundle || !graphData || !state) {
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
            pois: current.pois.map((poi) => (poi.id === id ? { ...poi, ...patch } : poi)),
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
      current ? { ...current, pois: [...current.pois, poi], presetId: null } : current,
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
        weights: { ...preset.weights },
        flatSize: preset.flatSize ?? current.flatSize,
        pois,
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

  const visibleScores = scores.slice(0, state.view === "stations" ? 80 : scores.length);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="mark">L</div>
          <div>
            <h1>Where should I live?</h1>
            <p className="lede">
              Score London station hubs and boroughs from travel time, rent per bed, wellbeing,
              safety, green cover, and transport. The site uses local public data only.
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
          <MapView
            city={city}
            geometry={geometry}
            stations={stationsBundle.stations}
            scores={scores}
            pois={state.pois}
            selectedId={state.selectedId}
            hoverId={hoverId}
            placing={placing}
            view={state.view}
            showBoundaries={state.showBoundaries}
            showStationDots={state.showStationDots}
            dimension={state.dimension}
            zoneDesign={state.zoneDesign}
            focusMode={focusMode}
            focusNonce={focusNonce}
            onSelect={(id) =>
              setState((current) => (current ? { ...current, selectedId: id } : current))
            }
            onHover={setHoverId}
            onPlace={(lat, lon) => addPoi({ name: "Dropped pin", lat, lon })}
            onMovePoi={(id, lat, lon) => setPoi(id, { lat, lon })}
          />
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
            {state.view === "stations" && (
              <div className="segmented">
                <button
                  type="button"
                  className={state.zoneDesign === "borders" ? "active" : ""}
                  onClick={() => update({ zoneDesign: "borders", presetId: state.presetId })}
                >
                  Strict borders
                </button>
                <button
                  type="button"
                  className={state.zoneDesign === "contours" ? "active" : ""}
                  onClick={() => update({ zoneDesign: "contours", presetId: state.presetId })}
                >
                  Smooth contours
                </button>
              </div>
            )}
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
          </div>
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
            <h2>Pins and travel limits</h2>
            <p className="muted">
              Search a station, ward, borough, or landmark. Each pin can allow public transport,
              walking, and cycling. The score uses the fastest allowed mode.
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
            {state.pois.map((poi) => (
              <div className="poi" key={poi.id}>
                <div className="poi-grid">
                  <label className="field">
                    Name
                    <input
                      value={poi.name}
                      aria-label="Pin name"
                      onChange={(event) => setPoi(poi.id, { name: event.target.value })}
                    />
                  </label>
                  <label className="field">
                    Weight
                    <input
                      type="number"
                      min={0}
                      max={5}
                      step={0.1}
                      value={poi.weight}
                      aria-label="Pin weight"
                      onChange={(event) =>
                        setPoi(poi.id, { weight: Number(event.target.value) || 0 })
                      }
                    />
                  </label>
                  <label className="field">
                    {state.constraintMode === "minutes" ? "Max min" : "Max km"}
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
                              pois: current.pois.filter((item) => item.id !== poi.id),
                            }
                          : current,
                      )
                    }
                  >
                    Remove
                  </button>
                </div>
                <div className="mode-row">
                  {(Object.keys(MODE_LABELS) as TravelMode[]).map((mode) => (
                    <label key={mode} className="toggle">
                      <input
                        type="checkbox"
                        checked={poi.modes[mode]}
                        onChange={(event) =>
                          setPoi(poi.id, {
                            modes: { ...poi.modes, [mode]: event.target.checked },
                          })
                        }
                      />
                      {MODE_LABELS[mode]}
                    </label>
                  ))}
                </div>
              </div>
            ))}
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
            {(Object.keys(state.weights) as Array<keyof typeof state.weights>).map((key) => (
              <label className="field" key={key}>
                {FACTOR_LABELS[key]} · {state.weights[key]}
                <input
                  type="range"
                  min={0}
                  max={50}
                  value={state.weights[key]}
                  onChange={(event) =>
                    setState((current) =>
                      current
                        ? {
                            ...current,
                            presetId: null,
                            weights: {
                              ...current.weights,
                              [key]: Number(event.target.value),
                            },
                          }
                        : current,
                    )
                  }
                />
              </label>
            ))}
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
                      {money(row.rentPerBed)}/bed · {money(row.rentMonthly)} total
                      {row.poiJourneys[0]?.journey.best
                        ? ` · ${row.poiJourneys[0].journey.best.label}`
                        : ""}
                    </small>
                  </span>
                  <span className="score-pill">{row.excluded ? "Out" : row.score.toFixed(1)}</span>
                </button>
              ))}
            </div>
          </section>

          {selected && (
            <PlaceDetail
              row={selected}
              flatSize={state.flatSize}
              compareIds={state.compareIds}
              onToggleCompare={() => toggleCompare(selected.id)}
            />
          )}

          {compareRows.length >= 2 && <ComparePanel rows={compareRows} />}

          <section className="card sources">
            <h2>Sources and method</h2>
            <p>
              The compound score is a weighted mean of factor scores, scaled from 0 to 100.
              Proximity uses the fastest allowed mode and a decay of 1 / (1 + minutes / 20).
              Walking uses 4.8 km/h. Cycling uses 15.5 km/h. Both multiply straight-line distance
              by 1.25. Transit uses the bundled station graph.
            </p>
            <p>
              A station transit time includes a 6 minute access walk, the rail journey, and the
              walk from the arrival station to the pin. Tube edges use TfL FOI running times from
              2011 when the station names match. Other edges use distance and a documented speed.
              These times are estimates, not a live journey plan.
            </p>
            <p>
              Station rent uses a public listing median within 800 m when at least 5 listings of
              that bedroom count are present. Otherwise the app uses the ONS postcode-district
              median. If that median is unpublished, the app shows an MSOA-scaled estimate beside
              the official borough median. The listing file is a June 2025 Rightmove extract on
              GitHub. It is not a full current market.
            </p>
            <p>{stationsBundle.listingSearch.sourceNote}</p>
            <ul>
              {city.sources.map((source) => (
                <li key={source.id}>
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.title}
                  </a>
                  {" · "}
                  {source.vintage}. {source.notes}
                </li>
              ))}
              <li>
                <a href={stationsBundle.listingSearch.sourceUrl} target="_blank" rel="noreferrer">
                  London rental listings CSV
                </a>
                {" · "}
                uploaded 10 June 2025. {stationsBundle.listingSearch.listingRowsUsed} listings with
                coordinates.
              </li>
            </ul>
            <p>Data build date: {stationsBundle.builtAt}.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function PlaceDetail({
  row,
  flatSize,
  compareIds,
  onToggleCompare,
}: {
  row: AreaScore;
  flatSize: HomeSize;
  compareIds: string[];
  onToggleCompare: () => void;
}) {
  const rent = row.station?.rent[flatSize];
  return (
    <section className="card">
      <h2>{row.name}</h2>
      <p>
        Compound score: <strong>{row.excluded ? "Excluded" : row.score.toFixed(1)}</strong>
        {row.pareto ? <span className="badge">Pareto</span> : null}
      </p>
      {row.exclusionReasons.map((reason) => (
        <p key={reason} className="muted">
          {reason}
        </p>
      ))}
      <div className="bars">
        {row.factors.map((factor) => (
          <div className="bar-row" key={factor.id}>
            <span>{FACTOR_LABELS[factor.id]}</span>
            <div className="bar">
              <span style={{ width: `${Math.round((factor.normalised ?? 0) * 100)}%` }} />
            </div>
            <span>{factor.normalised == null ? "—" : Math.round(factor.normalised * 100)}</span>
          </div>
        ))}
      </div>
      <div className="facts">
        <div className="fact">
          <span className="muted">{HOME_LABELS[flatSize]} · £/bed/mo</span>
          <strong>{money(row.rentPerBed)}</strong>
        </div>
        <div className="fact">
          <span className="muted">Total monthly rent</span>
          <strong>{money(row.rentMonthly)}</strong>
        </div>
        <div className="fact">
          <span className="muted">Crime per 1,000</span>
          <strong>
            {num(row.station?.crime.ratePer1000 ?? row.area.crime.ratePer1000, 1)}
          </strong>
        </div>
        <div className="fact">
          <span className="muted">Safety grain</span>
          <strong>{row.station ? row.station.crime.granularity : "borough"}</strong>
        </div>
        <div className="fact">
          <span className="muted">Happiness</span>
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
          <span className="muted">Lines at station</span>
          <strong>{row.station ? row.station.lineCount : "Borough average"}</strong>
        </div>
      </div>
      <p className="muted">{row.rentLabel}</p>
      {rent && (
        <p className="muted">
          Official ONS borough median: {money(rent.boroughMedian)}. MSOA-scaled estimate:{" "}
          {money(rent.msoaScaled)}
          {row.station?.msoaName ? ` for ${row.station.msoaName}` : ""}. Listing count within 800
          m: {rent.listingCount}. Postcode district: {row.station?.postcodeDistrict ?? "not found"}.
        </p>
      )}
      {row.station && (
        <p className="muted">
          {row.station.crime.note} Ward: {row.station.wardName ?? "not found"}. Period:{" "}
          {row.station.crime.period}.
        </p>
      )}
      <h3>Travel to pins</h3>
      <ul>
        {row.poiJourneys.map((item) => (
          <li key={item.poiId}>
            <strong>{item.name}</strong>:{" "}
            {item.journey.best ? item.journey.best.label : "No allowed mode"}
            {item.journey.best ? ` · ${item.journey.best.summary}` : ""}
            <br />
            <span className="muted">
              {item.journey.modes.map((mode) => mode.label).join(" · ")} ·{" "}
              {formatKm(item.journey.straightKm)} straight line
            </span>
          </li>
        ))}
      </ul>
      <button className="ghost" type="button" onClick={onToggleCompare}>
        {compareIds.includes(row.id) ? "Remove from compare" : "Add to compare"}
      </button>
    </section>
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
            <td>Monthly rent</td>
            {rows.map((row) => (
              <td key={row.id}>{money(row.rentMonthly)}</td>
            ))}
          </tr>
          <tr>
            <td>First pin</td>
            {rows.map((row) => (
              <td key={row.id}>{row.poiJourneys[0]?.journey.best?.label ?? "—"}</td>
            ))}
          </tr>
        </tbody>
      </table>
    </section>
  );
}
