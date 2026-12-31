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
import {
  bedLabel,
  readableMonth,
  sourceLabel,
  sourceShort,
  sourceUrl,
  type RentListing,
  type RentMarker,
  type RentSourceInfo,
  type RentViewSize,
} from "../scoring/rentListings";
import type { AreaScore } from "../scoring/score";
import ScorePanel, { type CommuteScoreMode } from "./ScorePanel";
import { type StreetRoute } from "../scoring/streetRoute";
import {
  buildingKind,
  gradeRank,
  readableBuildingName,
  walkDistanceLabel,
  type CultureBuilding,
} from "../scoring/culture";
import { displayedMinutes, visibleModes } from "../scoring/visibleModes";
import { BEDROOM_RULES, HOME_LABELS, type Poi } from "../state/types";

type DetailTab = "routes" | "groceries" | "score" | "culture" | "rent";
type CultureSortKey = "name" | "grade" | "walk";
type StoreSort = "walk" | "close" | "name" | "size";
type RentSortKey = "beds" | "perBed" | "total" | "listed" | "source" | "distance";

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
  rentView,
  strictRent,
  rentCounts,
  rentListings,
  rentSources,
  rentReady,
  rentMarkers,
  selectedRentMarkerId,
  hoverRentMarkerId,
  onRentView,
  onSelectRentMarker,
  onHoverRentMarker,
  cultureReady,
  cultureBuildings,
  selectedCultureId,
  hoverCultureId,
  onSelectCulture,
  onFocusCulture,
  onHoverCulture,
  scenicMin,
  scenicMax,
  commuteScoreMode,
  commuteScorePoiId,
  onCommuteScoreMode,
  onCommuteScorePoiId,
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
  rentView: RentViewSize;
  strictRent: boolean;
  rentCounts: Record<RentViewSize, number>;
  rentListings: RentListing[];
  rentSources: RentSourceInfo[];
  rentReady: boolean;
  rentMarkers: RentMarker[];
  selectedRentMarkerId: string | null;
  hoverRentMarkerId: string | null;
  onRentView: (view: RentViewSize) => void;
  onSelectRentMarker: (id: string | null) => void;
  onHoverRentMarker: (id: string | null) => void;
  cultureReady: boolean;
  cultureBuildings: CultureBuilding[];
  selectedCultureId: number | null;
  hoverCultureId: number | null;
  onSelectCulture: (entry: number | null) => void;
  onFocusCulture: (entry: number) => void;
  onHoverCulture: (entry: number | null) => void;
  scenicMin: number;
  scenicMax: number;
  commuteScoreMode: CommuteScoreMode;
  commuteScorePoiId: string | null;
  onCommuteScoreMode: (mode: CommuteScoreMode) => void;
  onCommuteScorePoiId: (id: string) => void;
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
  const [rentSort, setRentSort] = useState<{ key: RentSortKey; dir: 1 | -1 }>({
    key: "perBed",
    dir: 1,
  });
  const rentRowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const rentSize = rentView === "all" ? flatSize : rentView;
  const rent = row.station?.rent[rentSize] ?? row.area.listingRent?.[rentSize];
  const rentOrigin = row.station
    ? { lon: row.station.lon, lat: row.station.lat }
    : { lon: row.area.centroid[0], lat: row.area.centroid[1] };
  const sortedRentListings = useMemo(() => {
    const rows = rentListings.map((listing) => ({
      listing,
      distanceM: haversineKm(rentOrigin.lon, rentOrigin.lat, listing.lon, listing.lat) * 1000,
      source: sourceLabel(listing.sourceId, rentSources),
    }));
    rows.sort((a, b) => {
      const dir = rentSort.dir;
      if (rentSort.key === "beds") {
        const bedValue = (listing: RentListing) =>
          listing.homeSize === "room" ? -1 : listing.bedrooms;
        return (bedValue(a.listing) - bedValue(b.listing)) * dir;
      }
      if (rentSort.key === "perBed") return (a.listing.perBed - b.listing.perBed) * dir;
      if (rentSort.key === "total") return (a.listing.rentAdjusted - b.listing.rentAdjusted) * dir;
      if (rentSort.key === "listed") return a.listing.month.localeCompare(b.listing.month) * dir;
      if (rentSort.key === "source") return a.source.localeCompare(b.source) * dir;
      return (a.distanceM - b.distanceM) * dir;
    });
    return rows;
  }, [rentListings, rentOrigin.lat, rentOrigin.lon, rentSort, rentSources]);

  const rentSummary = useMemo(() => {
    if (!rentListings.length) return null;
    const perBeds = rentListings.map((listing) => listing.perBed).sort((a, b) => a - b);
    const totals = rentListings.map((listing) => listing.rentAdjusted).sort((a, b) => a - b);
    const mid = (values: number[]) => {
      const middle = Math.floor(values.length / 2);
      return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
    };
    return {
      typicalPerBed: mid(perBeds),
      low: perBeds[0],
      high: perBeds[perBeds.length - 1],
      typicalTotal: mid(totals),
      count: rentListings.length,
    };
  }, [rentListings]);

  useEffect(() => {
    if (!selectedRentMarkerId) return;
    const marker = rentMarkers.find((item) => item.id === selectedRentMarkerId);
    const listingId = marker?.listingIds[0];
    if (!listingId) return;
    rentRowRefs.current.get(listingId)?.scrollIntoView({ block: "nearest" });
  }, [rentMarkers, selectedRentMarkerId]);
  const [storeSort, setStoreSort] = useState<StoreSort>("walk");
  const [nowTick, setNowTick] = useState(() => Date.now());
  const storeRowRefs = useRef(new Map<string, HTMLDivElement>());
  const boroughStations = stations
    .filter((station) => station.boroughId === row.area.id)
    .map((station) => scores.find((item) => item.id === station.id))
    .filter((item): item is AreaScore => item != null)
    .sort((a, b) => b.score - a.score);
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
            ["culture", "Culture"],
            ["rent", "Rent"],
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
        <ScorePanel
          row={row}
          viewRows={viewRows}
          rank={rank}
          openCount={openCount}
          pois={pois}
          weights={weights}
          commuteMode={commuteScoreMode}
          commutePoiId={commuteScorePoiId}
          onCommuteMode={onCommuteScoreMode}
          onCommutePoiId={onCommuteScorePoiId}
        />
      )}

      {tab === "culture" && (
        <CulturePanel
          row={row}
          ready={cultureReady}
          buildings={cultureBuildings}
          selectedId={selectedCultureId}
          hoverId={hoverCultureId}
          scenicMin={scenicMin}
          scenicMax={scenicMax}
          onSelect={onSelectCulture}
          onFocus={onFocusCulture}
          onHover={onHoverCulture}
        />
      )}

      {tab === "rent" && (
        <section>
          <h3>Rent</h3>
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
          {row.station ? (
            <>
              {strictRent ? <p className="muted">Counts are inside this station's zone.</p> : null}
              <div className="rent-switch" role="tablist" aria-label="Listing size">
                {(
                  [
                    ["room", "Room"],
                    ["oneBed", "1"],
                    ["twoBed", "2"],
                    ["threeBed", "3"],
                    ["fourBed", "4+"],
                    ["all", "All"],
                  ] as Array<[RentViewSize, string]>
                ).map(([id, label]) => {
                  const count = rentCounts[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={rentView === id}
                      className={rentView === id ? "active" : ""}
                      disabled={!rentReady || count === 0}
                      onClick={() => onRentView(id)}
                    >
                      {label}
                      <span>{rentReady ? count : "…"}</span>
                    </button>
                  );
                })}
              </div>
              {!rentReady ? <p className="muted">Loading listings.</p> : null}
              {rentReady && rentListings.length === 0 ? (
                <p className="muted">
                  {strictRent
                    ? "No listings for this size inside this station's zone."
                    : "No listings for this size within 800 m."}
                </p>
              ) : null}
              {rentSummary ? (
                <div className="rent-summary">
                  <div>
                    <span>Typical per bed</span>
                    <strong>{money(rentSummary.typicalPerBed)}</strong>
                  </div>
                  <div>
                    <span>Range</span>
                    <strong>
                      {money(rentSummary.low)} to {money(rentSummary.high)}
                    </strong>
                  </div>
                  <div>
                    <span>Typical total</span>
                    <strong>{money(rentSummary.typicalTotal)}</strong>
                  </div>
                  <div>
                    <span>{strictRent ? "Listings inside this station's zone" : "Listings"}</span>
                    <strong>{rentSummary.count}</strong>
                  </div>
                  <div>
                    <span>Confidence</span>
                    <strong>
                      {rentView === "all" ? "Mixed sizes" : (row.station.rent[rentView].confidence ?? "Low")}
                    </strong>
                  </div>
                </div>
              ) : null}
              {sortedRentListings.length ? (
                <div className="rent-table-wrap">
                  <table className="rent-table">
                    <thead>
                      <tr>
                        {(
                          [
                            ["beds", "Beds"],
                            ["perBed", "£/bed"],
                            ["total", "Total"],
                            ["listed", "Listed"],
                            ["source", "Source"],
                            ["distance", "Distance"],
                          ] as Array<[RentSortKey, string]>
                        ).map(([key, label]) => (
                          <th key={key}>
                            <button
                              type="button"
                              onClick={() =>
                                setRentSort((current) =>
                                  current.key === key
                                    ? { key, dir: current.dir === 1 ? -1 : 1 }
                                    : { key, dir: 1 },
                                )
                              }
                            >
                              {label}
                              {rentSort.key === key ? (rentSort.dir === 1 ? " ↑" : " ↓") : ""}
                            </button>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sortedRentListings.map(({ listing, distanceM, source }) => {
                        const marker = rentMarkers.find((item) => item.listingIds.includes(listing.id));
                        const active =
                          marker != null &&
                          (marker.id === selectedRentMarkerId || marker.id === hoverRentMarkerId);
                        const url = sourceUrl(listing.sourceId, rentSources);
                        return (
                          <tr
                            key={listing.id}
                            className={active ? "active" : ""}
                            ref={(node) => {
                              if (node) rentRowRefs.current.set(listing.id, node);
                              else rentRowRefs.current.delete(listing.id);
                            }}
                            onMouseEnter={() => onHoverRentMarker(marker?.id ?? null)}
                            onMouseLeave={() => onHoverRentMarker(null)}
                            onClick={() => onSelectRentMarker(marker?.id ?? null)}
                          >
                            <td>{bedLabel(listing)}</td>
                            <td>{money(listing.perBed)}</td>
                            <td>{money(listing.rentAdjusted)}</td>
                            <td>{readableMonth(listing.month)}</td>
                            <td>
                              {url ? (
                                <a href={url} target="_blank" rel="noreferrer" title={source}>
                                  {sourceShort(listing.sourceId, rentSources)}
                                </a>
                              ) : (
                                sourceShort(listing.sourceId, rentSources)
                              )}
                            </td>
                            <td>{Math.round(distanceM)} m</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <p className="muted">
                {HOME_LABELS[flatSize]} · {rentRangeLabel(row)}
              </p>
              <p className="muted">
                {row.area.listingRent?.[flatSize]?.listingCount ?? 0} listings inside this
                borough.
              </p>
            </>
          )}
          <div className="facts rent-secondary">
            <div className="fact">
              <span className="muted">Crime per 1,000</span>
              <strong>{num(row.station?.crime.ratePer1000 ?? row.area.crime.ratePer1000, 1)}</strong>
            </div>
            <div className="fact">
              <span className="muted">Ward</span>
              <strong>{row.station?.wardName ?? "Borough"}</strong>
            </div>
            <div className="fact">
              <span className="muted">Green share</span>
              <strong>{row.green?.greenSharePct == null ? "Not published" : `${row.green.greenSharePct.toFixed(1)}%`}</strong>
            </div>
            <div className="fact">
              <span className="muted">Zone 1 access</span>
              <strong>
                {row.zone1?.meanMinutes == null
                  ? "Not published"
                  : `${Math.round(row.zone1.meanMinutes)} min`}
              </strong>
            </div>
            <div className="fact">
              <span className="muted">Character & scenery</span>
              <strong>
                {row.character?.raw == null ? "Not published" : row.character.raw.toFixed(2)}
              </strong>
            </div>
          </div>
          <details className="rent-method">
            <summary>How the rent figure is calculated</summary>
            <p>{BEDROOM_RULES[flatSize]}</p>
            <p className="muted">{row.rentLabel}</p>
            <p className="muted">
              Rent is the median of the trimmed, time-adjusted listings
              {row.station
                ? strictRent
                  ? " inside this station's zone"
                  : " within 800 m"
                : " inside this borough"}
              . The build moves older asking rents to November 2026 prices. A place needs at
              least 4 listings of the chosen size. The rent check uses the lower of that median
              and the lower quartile.
            </p>
            {rent && rentView !== "all" ? (
              <p className="muted">
                Date range: {rent.dateFrom ?? "none"} to {rent.dateTo ?? "none"}.
                {row.station
                  ? ` Postcode district: ${row.station.postcodeDistrict ?? "not found"}.`
                  : ""}
              </p>
            ) : null}
            {row.station ? (
              <p className="muted">
                {row.station.crime.note} Period: {row.station.crime.period}. Safety grain:{" "}
                {row.station.crime.granularity}.
              </p>
            ) : null}
            <ul className="source-mini">
              {sources
                .filter((source) => source.id !== "ons-london-rent-2026q1")
                .map((source) => (
                <li key={source.id}>
                  {source.title} · {source.vintage}
                </li>
              ))}
            </ul>
            <p className="muted">Grocery file date: {groceryBuiltAt}.</p>
          </details>
        </section>
      )}

      <button className="ghost" type="button" onClick={onToggleCompare}>
        {compareIds.includes(row.id) ? "Remove from compare" : "Add to compare"}
      </button>
    </section>
  );
}

function gradeChipClass(grade: CultureBuilding["grade"]): string {
  if (grade === "I") return "grade-i";
  if (grade === "II*") return "grade-iis";
  return "grade-ii";
}

function CulturePanel({
  row,
  ready,
  buildings,
  selectedId,
  hoverId,
  scenicMin,
  scenicMax,
  onSelect,
  onFocus,
  onHover,
}: {
  row: AreaScore;
  ready: boolean;
  buildings: CultureBuilding[];
  selectedId: number | null;
  hoverId: number | null;
  scenicMin: number;
  scenicMax: number;
  onSelect: (entry: number | null) => void;
  onFocus: (entry: number) => void;
  onHover: (entry: number | null) => void;
}) {
  const [sort, setSort] = useState<{ key: CultureSortKey; dir: 1 | -1 }>({
    key: "grade",
    dir: 1,
  });
  const rowRefs = useRef(new Map<number, HTMLTableRowElement>());
  const counts = {
    I: buildings.filter((item) => item.grade === "I").length,
    "II*": buildings.filter((item) => item.grade === "II*").length,
    II: buildings.filter((item) => item.grade === "II").length,
  };
  const maxCount = Math.max(1, counts.I, counts["II*"], counts.II);
  const conservation = row.character?.conservationPct ?? null;
  const scenic = row.character?.scenicScore ?? null;
  const scenicSpan = scenicMax - scenicMin;
  const scenicPos =
    scenic == null || scenicSpan <= 0 ? 0 : Math.max(0, Math.min(100, ((scenic - scenicMin) / scenicSpan) * 100));
  const sorted = buildings.slice().sort((left, right) => {
    let cmp = 0;
    if (sort.key === "name") cmp = left.name.localeCompare(right.name);
    if (sort.key === "grade") cmp = gradeRank(left.grade) - gradeRank(right.grade);
    if (sort.key === "walk") cmp = left.walkM - right.walkM;
    if (cmp === 0) cmp = left.walkM - right.walkM;
    return cmp * sort.dir;
  });

  useEffect(() => {
    if (selectedId == null) return;
    rowRefs.current.get(selectedId)?.scrollIntoView({ block: "nearest" });
  }, [selectedId, sort]);

  return (
    <section className="culture-panel">
      <h3>Culture</h3>
      {!ready ? <p className="muted">Loading listed buildings.</p> : null}
      <p className="culture-stats">
        <strong>{ready ? buildings.length : "…"}</strong> listed buildings
        {conservation == null ? "" : ` · ${conservation.toFixed(0)}% conservation`}
        {scenic == null ? "" : ` · scenic ${scenic.toFixed(2)}`}
      </p>
      <div className="culture-summary">
        {(
          [
            ["I", counts.I, "grade-i"],
            ["II*", counts["II*"], "grade-iis"],
            ["II", counts.II, "grade-ii"],
          ] as Array<[string, number, string]>
        ).map(([grade, count, tone]) => (
          <div key={grade} className="culture-bar-row">
            <span className={`grade-chip ${tone}`}>
              <i aria-hidden="true">{grade === "I" ? "★" : grade === "II*" ? "✦" : "●"}</i>
              Grade {grade}
            </span>
            <i className="culture-bar-track">
              <i className={`culture-bar ${tone}`} style={{ width: `${(count / maxCount) * 100}%` }} />
            </i>
            <strong>{ready ? count : "…"}</strong>
          </div>
        ))}
        <div className="culture-bar-row">
          <span className="grade-chip conservation">Conservation</span>
          <i className="culture-bar-track">
            <i className="culture-bar conservation" style={{ width: `${conservation ?? 0}%` }} />
          </i>
          <strong>{conservation == null ? "—" : `${conservation.toFixed(0)}%`}</strong>
        </div>
        <div className="culture-bar-row">
          <span className="grade-chip scenic">Scenic</span>
          <i className="culture-bar-track">
            <i className="culture-bar scenic" style={{ width: `${scenicPos}%` }} />
          </i>
          <strong>{scenic == null ? "—" : scenic.toFixed(2)}</strong>
        </div>
        <p className="muted culture-range">
          Scenic range in London: {scenicMin.toFixed(2)} to {scenicMax.toFixed(2)}.
        </p>
      </div>
      {ready && buildings.length === 0 ? (
        <p className="muted">No listed buildings inside this {row.station ? "zone" : "borough"}.</p>
      ) : null}
      {sorted.length ? (
        <div className="rent-table-wrap culture-table-wrap">
          <table className="rent-table culture-table">
            <thead>
              <tr>
                {(
                  [
                    ["name", "Name"],
                    ["grade", "Grade"],
                    ["walk", row.station ? "Walk" : "From centre"],
                  ] as Array<[CultureSortKey, string]>
                ).map(([key, label]) => (
                  <th key={key}>
                    <button
                      type="button"
                      onClick={() =>
                        setSort((current) =>
                          current.key === key
                            ? { key, dir: current.dir === 1 ? -1 : 1 }
                            : { key, dir: 1 },
                        )
                      }
                    >
                      {label}
                      {sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map((building) => {
                const active = building.entry === selectedId || building.entry === hoverId;
                const kind = buildingKind(building.name);
                return (
                  <tr
                    key={building.entry}
                    ref={(node) => {
                      if (node) rowRefs.current.set(building.entry, node);
                      else rowRefs.current.delete(building.entry);
                    }}
                    className={active ? "active" : ""}
                    onMouseEnter={() => onHover(building.entry)}
                    onMouseLeave={() => onHover(null)}
                    onClick={() => {
                      onSelect(building.entry);
                      onFocus(building.entry);
                    }}
                  >
                    <td>
                      <span className="culture-name">
                        <i aria-hidden="true">{kind.icon}</i>
                        {readableBuildingName(building.name)}
                      </span>
                    </td>
                    <td>
                      <span className={`grade-chip ${gradeChipClass(building.grade)}`}>
                        <i aria-hidden="true">
                          {building.grade === "I" ? "★" : building.grade === "II*" ? "✦" : "●"}
                        </i>
                        {building.grade}
                      </span>
                    </td>
                    <td>{walkDistanceLabel(building.walkM)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

