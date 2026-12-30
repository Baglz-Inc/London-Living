import { useEffect, useMemo, useRef, useState } from "react";
import type { CityBundle, FactorId, HomeSize, StationRecord } from "../city/schema";
import ItineraryCard from "./Itinerary";
import {
  buildStreetItinerary,
  buildTransitItinerary,
  originNodeId,
} from "../scoring/itinerary";
import type { GraphIndex, SearchResult } from "../scoring/travel";
import type { GroceryStore } from "../city/grocerySchema";
import { haversineKm } from "../scoring/geo";
import {
  closeBand,
  londonParts,
  todayHours,
  todayOpenSegments,
  walkMinutes,
  type NearbyStore,
} from "../scoring/grocery";
import { groceryBrand } from "../scoring/groceryBrand";
import type { AreaScore } from "../scoring/score";
import {
  barPosition,
  betterThanPercent,
  factorValues,
  medianOf,
} from "../scoring/scoreCompare";
import { type StreetRoute } from "../scoring/streetRoute";
import { displayedMinutes, visibleModes } from "../scoring/visibleModes";
import {
  BEDROOM_RULES,
  FACTOR_LABELS,
  HOME_BEDS,
  HOME_LABELS,
  type Poi,
} from "../state/types";

type DetailTab = "routes" | "groceries" | "score" | "rent";
type StoreSort = "walk" | "close" | "name" | "size";

function money(value: number | null | undefined): string {
  if (value == null) return "Not published";
  return `£${Math.round(value).toLocaleString("en-GB")}`;
}

function num(value: number | null | undefined, digits = 2): string {
  if (value == null) return "Not published";
  return value.toFixed(digits);
}

function minutesLabel(value: number | null | undefined): string {
  if (value == null) return "None in range";
  return `${Math.round(value)} min`;
}

function rentRangeLabel(row: AreaScore): string {
  if (row.rentPerBedLow != null && row.rentPerBedHigh != null) {
    return `${money(row.rentPerBedLow)}–${money(row.rentPerBedHigh)}/bed`;
  }
  return `${money(row.rentPerBed)}/bed`;
}

function factorRawLabel(row: AreaScore, factorId: FactorId): string {
  const factor = row.factors.find((item) => item.id === factorId);
  if (!factor || factor.raw == null) return "Not published";
  if (factorId === "affordability") return `${money(factor.raw)} per bed`;
  if (factorId === "safety") return `${factor.raw.toFixed(1)} offences per 1,000`;
  if (factorId === "green") return `${factor.raw.toFixed(1)}%`;
  if (factorId === "grocery") return `${factor.raw.toFixed(1)} / 100`;
  if (factorId === "proximity") return `${factor.raw.toFixed(2)} commute score`;
  if (factorId === "wellbeing") {
    const happiness = row.area.wellbeing.happiness;
    return happiness == null
      ? `${factor.raw.toFixed(2)} wellbeing score`
      : `${factor.raw.toFixed(2)} wellbeing score · happiness ${happiness.toFixed(2)}`;
  }
  if (factorId === "transit") {
    return row.station
      ? `${factor.raw} line${factor.raw === 1 ? "" : "s"}`
      : `PTAL ${factor.raw.toFixed(1)}`;
  }
  return String(factor.raw);
}

export default function PlaceDetail({
  row,
  scores,
  viewRows,
  rank,
  openCount,
  flatSize,
  pois,
  weights,
  sources,
  stations,
  groceryBuiltAt,
  groceryStores,
  rentMapCount,
  compareIds,
  tab,
  selectedStoreId,
  hoverStoreId,
  onSelectStore,
  onHoverStore,
  routePoiId,
  streetRoutes,
  graph,
  searches,
  accessMinutes,
  onTab,
  onRoutePoi,
  onClose,
  onSelect,
  onToggleCompare,
  onHoverStation,
}: {
  row: AreaScore;
  scores: AreaScore[];
  viewRows: AreaScore[];
  rank: number | null;
  openCount: number;
  flatSize: HomeSize;
  pois: Poi[];
  weights: Record<FactorId, number>;
  sources: CityBundle["sources"];
  stations: StationRecord[];
  groceryBuiltAt: string;
  groceryStores: GroceryStore[];
  rentMapCount: number | null;
  compareIds: string[];
  tab: DetailTab;
  selectedStoreId: string | null;
  hoverStoreId: string | null;
  onSelectStore: (id: string) => void;
  onHoverStore: (id: string | null) => void;
  routePoiId: string;
  streetRoutes: Record<string, StreetRoute>;
  graph: GraphIndex;
  searches: Map<string, SearchResult>;
  accessMinutes: number;
  onTab: (tab: DetailTab) => void;
  onRoutePoi: (id: string) => void;
  onClose: () => void;
  onSelect: (id: string) => void;
  onToggleCompare: () => void;
  onHoverStation: (id: string | null) => void;
}) {
  const [openJourney, setOpenJourney] = useState<string | null>(null);
  const rent = row.station?.rent[flatSize];
  const [storeSort, setStoreSort] = useState<StoreSort>("walk");
  const [nowTick, setNowTick] = useState(() => Date.now());
  const storeRowRefs = useRef(new Map<string, HTMLDivElement>());
  const boroughStations = stations
    .filter((station) => station.boroughId === row.area.id)
    .map((station) => scores.find((item) => item.id === station.id))
    .filter((item): item is AreaScore => item != null)
    .sort((a, b) => b.score - a.score);
  const shortlist = viewRows.filter((item) => !item.excluded);
  const journeys =
    routePoiId === "all"
      ? row.poiJourneys
      : row.poiJourneys.filter((item) => item.poiId === routePoiId);

  useEffect(() => {
    if (tab !== "groceries") return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [tab]);

  useEffect(() => {
    if (!selectedStoreId) return;
    storeRowRefs.current.get(selectedStoreId)?.scrollIntoView({ block: "nearest" });
  }, [selectedStoreId, tab]);

  const stores = useMemo(() => {
    const origin = row.station
      ? { lon: row.station.lon, lat: row.station.lat }
      : { lon: row.area.centroid[0], lat: row.area.centroid[1] };
    const list: NearbyStore[] = [];
    for (const store of groceryStores) {
      const metres = haversineKm(origin.lon, origin.lat, store.lon, store.lat) * 1000;
      if (metres > 1200) continue;
      list.push({
        store,
        metres,
        walkMin: walkMinutes(metres),
        ring: metres <= 400 ? "400 m" : metres <= 800 ? "800 m" : "1.2 km",
      });
    }
    list.sort((a, b) => {
      if (storeSort === "name") return a.store.name.localeCompare(b.store.name);
      if (storeSort === "size") {
        if (a.store.sizeClass !== b.store.sizeClass) {
          return a.store.sizeClass === "large" ? -1 : 1;
        }
        return a.walkMin - b.walkMin;
      }
      if (storeSort === "close") {
        const rankBand = (band: ReturnType<typeof closeBand>) =>
          ["h24", "midnight", "late11", "late10", "early", "closed"].indexOf(band);
        return rankBand(closeBand(a.store)) - rankBand(closeBand(b.store));
      }
      return a.walkMin - b.walkMin;
    });
    return list;
  }, [groceryStores, row.area.centroid, row.station, storeSort]);

  return (
    <section className="detail-drawer" aria-label={`${row.name} details`} key={row.id}>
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
          Back
        </button>
      </div>
      {row.exclusionReasons.map((reason) => (
        <p key={reason} className="muted">
          {reason}
        </p>
      ))}

      <div className="detail-tabs" role="tablist" aria-label="Place sections">
        {(
          [
            ["routes", "Routes"],
            ["groceries", "Groceries"],
            ["score", "Score"],
            ["rent", "Rent & data"],
          ] as Array<[DetailTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "active" : ""}
            onClick={() => onTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "routes" && (
        <section>
          <div className="poi-chips" role="tablist" aria-label="Route places">
            <button
              type="button"
              className={routePoiId === "all" ? "active" : ""}
              onClick={() => onRoutePoi("all")}
            >
              All
            </button>
            {pois.map((poi) => (
              <button
                key={poi.id}
                type="button"
                className={routePoiId === poi.id ? "active" : ""}
                onClick={() => onRoutePoi(poi.id)}
              >
                {poi.name}
              </button>
            ))}
          </div>
          {journeys.map((item) => {
            const poi = pois.find((entry) => entry.id === item.poiId);
            const limit = poi?.maxTravelMin ?? null;
            const walk = streetRoutes[`${item.poiId}:walk`];
            const cycle = streetRoutes[`${item.poiId}:cycle`];
            const shown = poi ? visibleModes(poi, item.journey, streetRoutes, routePoiId === "all") : [];
            const shownModes = item.journey.modes.filter((mode) => shown.includes(mode.mode));
            const ranked = shownModes
              .map((mode) => {
                const street =
                  mode.mode === "walk" ? walk : mode.mode === "cycle" ? cycle : undefined;
                const minutes = displayedMinutes(mode.mode, item.journey, street);
                return minutes == null ? null : { mode: mode.mode, minutes };
              })
              .filter((entry): entry is { mode: "transit" | "walk" | "cycle"; minutes: number } => entry != null)
              .sort((a, b) => a.minutes - b.minutes);
            if (!poi || ranked.length === 0) {
              return (
                <div className="journey" key={item.poiId}>
                  <strong>{item.name}</strong>
                  <p>Nothing is within the time limit.</p>
                </div>
              );
            }
            const search = searches.get(poi.id);
            const origin = {
              lon: row.station?.lon ?? row.area.centroid[0],
              lat: row.station?.lat ?? row.area.centroid[1],
              nodeId: row.station?.id,
            };
            const cards = ranked.map((entry) => {
              if (entry.mode === "transit") {
                if (!search) return null;
                const nodeId = originNodeId(graph, origin, search);
                if (!nodeId) return null;
                return buildTransitItinerary({
                  graph,
                  search,
                  originId: nodeId,
                  originName: row.name,
                  destinationName: poi.name,
                  accessMinutes,
                  totalMinutes: entry.minutes,
                });
              }
              return buildStreetItinerary({
                mode: entry.mode,
                originName: row.name,
                destinationName: poi.name,
                minutes: entry.minutes,
                straightKm: item.journey.straightKm,
                route: entry.mode === "walk" ? walk : cycle,
              });
            });
            return (
              <div className="journey" key={item.poiId}>
                {cards.map((itinerary) => {
                  if (!itinerary) return null;
                  const key = `${item.poiId}:${itinerary.mode}`;
                  return (
                    <ItineraryCard
                      key={key}
                      destination={item.name}
                      itinerary={itinerary}
                      limitMin={limit}
                      originName={row.name}
                      expanded={openJourney === key}
                      stepsId={`steps-${key}`}
                      onToggle={() => setOpenJourney((current) => (current === key ? null : key))}
                      onOpenPlace={() => onRoutePoi(item.poiId)}
                      onHoverStation={onHoverStation}
                    />
                  );
                })}
              </div>
            );
          })}
        </section>
      )}

      {tab === "groceries" && (
        <section>
          <h3>Groceries</h3>
          {row.grocery ? (
            <>
              <p className="grocery-stats">
                Index <strong>{row.grocery.index.toFixed(1)}</strong>
                {" · "}
                {stores.length} stores
                {" · "}
                Large {minutesLabel(row.grocery.largeWalkMin)}
                {" · "}
                Discounter {minutesLabel(row.grocery.discounterWalkMin)}
                {" · "}
                Late {minutesLabel(row.grocery.lateWalkMin)}
              </p>
              <label className="sort-field">
                Sort stores
                <select
                  value={storeSort}
                  onChange={(event) => setStoreSort(event.target.value as StoreSort)}
                >
                  <option value="walk">Walk time</option>
                  <option value="close">Close time</option>
                  <option value="name">Name</option>
                  <option value="size">Big then small</option>
                </select>
              </label>
              <div className="hours-axis" aria-hidden="true">
                <span>0</span>
                <span>6</span>
                <span>12</span>
                <span>18</span>
                <span>24</span>
              </div>
              <div className="store-list">
                {stores.length === 0 && (
                  <p className="muted">No grocery store is within 1.2 km of this point.</p>
                )}
                {stores.map((item) => {
                  const brand = groceryBrand(item.store.fascia, item.store.retailer);
                  const now = new Date(nowTick);
                  const segments = todayOpenSegments(item.store, now);
                  const hours = todayHours(item.store, now);
                  const selected = item.store.id === selectedStoreId || item.store.id === hoverStoreId;
                  return (
                    <div
                      className={`store-row${selected ? " active" : ""}`}
                      key={item.store.id}
                      ref={(node) => {
                        if (node) storeRowRefs.current.set(item.store.id, node);
                        else storeRowRefs.current.delete(item.store.id);
                      }}
                      onMouseEnter={() => onHoverStore(item.store.id)}
                      onMouseLeave={() => onHoverStore(null)}
                      onClick={() => onSelectStore(item.store.id)}
                    >
                      <i
                        className={`brand-badge ${item.store.sizeClass}`}
                        style={{ background: brand.fill, color: brand.ink, borderColor: brand.ring }}
                        aria-hidden="true"
                      >
                        {brand.letter}
                      </i>
                      <div className="store-main">
                        <div className="store-title">
                          <strong>{item.store.name}</strong>
                          <span>{Math.round(item.walkMin)} min</span>
                        </div>
                        <div
                          className={`hours-bar${item.store.hoursEstimated ? " estimated" : ""}`}
                          title={`${hours}${item.store.hoursEstimated ? " · Estimated hours" : ""}`}
                        >
                          {segments.map((segment) => (
                            <i
                              key={`${segment.start}-${segment.end}`}
                              style={{
                                left: `${(segment.start / (24 * 60)) * 100}%`,
                                width: `${((segment.end - segment.start) / (24 * 60)) * 100}%`,
                                background: brand.fill,
                              }}
                            />
                          ))}
                          <b style={{ left: `${(londonParts(now).minutes / (24 * 60)) * 100}%` }} />
                        </div>
                        <div className="store-hours">
                          {hours}
                          {item.store.hoursEstimated ? " · Estimated" : ""}
                          {item.store.sizeClass === "large" ? " · Big" : " · Small"}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="muted">Grocery data is not available for this place.</p>
          )}
        </section>
      )}

      {tab === "score" && (
        <section>
          <h3>Why this score</h3>
          <p>
            Score <strong>{row.excluded ? "Excluded" : row.score.toFixed(1)}</strong>
            {rank != null ? ` · rank ${rank} of ${openCount}` : ""}
          </p>
          <p className="muted">Right means better. Each bar runs from the weakest London value to the strongest.</p>
          {row.factors.map((factor) => {
            const london = factorValues(viewRows, factor.id);
            const cut = factorValues(shortlist, factor.id);
            const londonMedian = medianOf(london);
            const cutMedian = medianOf(cut);
            const londonBetter =
              factor.raw == null ? null : betterThanPercent(factor.raw, london, factor.id);
            const cutBetter =
              factor.raw == null ? null : betterThanPercent(factor.raw, cut, factor.id);
            return (
              <div className="score-compare" key={factor.id}>
                <div className="score-compare-head">
                  <strong>{FACTOR_LABELS[factor.id]}</strong>
                  <span>{factorRawLabel(row, factor.id)}</span>
                </div>
                {factor.raw == null ? (
                  <p className="muted">This factor has no published value.</p>
                ) : (
                  <>
                    <CompareBar
                      label="London"
                      position={barPosition(factor.raw, london, factor.id)}
                      tick={
                        londonMedian == null ? null : barPosition(londonMedian, london, factor.id)
                      }
                    />
                    <CompareBar
                      label="Shortlist"
                      position={barPosition(factor.raw, cut.length ? cut : london, factor.id)}
                      tick={
                        cutMedian == null
                          ? null
                          : barPosition(cutMedian, cut.length ? cut : london, factor.id)
                      }
                    />
                    <p className="muted">
                      Better than {londonBetter ?? "—"}% of London
                      {cutBetter == null ? "" : ` / ${cutBetter}% of shortlist`}.
                    </p>
                  </>
                )}
              </div>
            );
          })}
          <details className="score-footnote">
            <summary>How the total is calculated</summary>
            <p className="muted">
              The total is a weighted mean of the factor scores. The priority list sets the
              weights. A factor that is off has weight 0.
            </p>
            <ul>
              {row.factors.map((factor) => (
                <li key={factor.id}>
                  {FACTOR_LABELS[factor.id]} · weight {weights[factor.id]}%
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      {tab === "rent" && (
        <section>
          <h3>Rent & data</h3>
          {row.kind === "borough" && (
            <>
              <p className="muted">{boroughStations.length} station hubs. Best open stations:</p>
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
            </>
          )}
          <p>{BEDROOM_RULES[flatSize]}</p>
          <div className="facts">
            <div className="fact">
              <span className="muted">{HOME_LABELS[flatSize]} · £/bed/mo</span>
              <strong>{rentRangeLabel(row)}</strong>
            </div>
            <div className="fact">
              <span className="muted">Listing count within 800 m</span>
              <strong>{rent?.listingCount ?? 0}</strong>
            </div>
            <div className="fact">
              <span className="muted">Listings on the map</span>
              <strong>
                {row.kind !== "station" ? "Station only" : rentMapCount == null ? "Loading" : rentMapCount}
              </strong>
            </div>
            <div className="fact">
              <span className="muted">Listing median</span>
              <strong>{money(rent?.listingMedian)}</strong>
            </div>
            <div className="fact">
              <span className="muted">ONS district median</span>
              <strong>
                {money(rent?.districtMedian)}
                {rent?.districtMedian != null
                  ? ` · ${money(rent.districtMedian / HOME_BEDS[flatSize])}/bed`
                  : ""}
              </strong>
            </div>
            <div className="fact">
              <span className="muted">£/bed IQR</span>
              <strong>
                {rent?.perBedQ1 != null && rent?.perBedQ3 != null
                  ? `${money(rent.perBedQ1)} to ${money(rent.perBedQ3)}`
                  : "Needs 4 listings"}
              </strong>
            </div>
            <div className="fact">
              <span className="muted">Total monthly rent</span>
              <strong>{money(row.rentMonthly)}</strong>
            </div>
            <div className="fact">
              <span className="muted">Rent confidence</span>
              <strong>{row.rentConfidence ?? "Borough median"}</strong>
            </div>
            <div className="fact">
              <span className="muted">ONS borough median</span>
              <strong>{money(rent?.boroughMedian)}</strong>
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
          </div>
          <p className="muted">{row.rentLabel}</p>
          {rent && (
            <p className="muted">
              Blend weight on listings: {rent.blendWeight == null ? "none" : rent.blendWeight}.
              Baseline monthly rent: {money(rent.baselineMonthly)}. Date range:{" "}
              {rent.dateFrom ?? "none"} to {rent.dateTo ?? "none"}. Sources:{" "}
              {(rent.listingSources ?? []).join(", ") || "none"}. Postcode district:{" "}
              {row.station?.postcodeDistrict ?? "not found"}.
            </p>
          )}
          <p className="muted">
            Asking rents sit above the ONS district median, because ONS includes existing
            tenancies and the listings are current asking prices. The blend therefore gives
            the ONS baseline more weight.
          </p>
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
      )}

      <button className="ghost" type="button" onClick={onToggleCompare}>
        {compareIds.includes(row.id) ? "Remove from compare" : "Add to compare"}
      </button>
    </section>
  );
}

function CompareBar({
  label,
  position,
  tick,
}: {
  label: string;
  position: number;
  tick: number | null;
}) {
  return (
    <div className="compare-bar">
      <span>{label}</span>
      <div className="compare-track" aria-hidden="true">
        <i className="compare-fill" style={{ width: `${position}%` }} />
        <b className="compare-thumb" style={{ left: `${position}%` }} />
        {tick != null ? <em className="compare-tick" style={{ left: `${tick}%` }} /> : null}
      </div>
    </div>
  );
}
