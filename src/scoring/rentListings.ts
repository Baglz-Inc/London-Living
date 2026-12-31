import type { HomeSize } from "../city/schema";
import { haversineKm } from "./geo";

export interface RentListingBundle {
  schemaVersion: 1 | 2;
  builtAt: string;
  targetMonth: string;
  radiusKm: number;
  beds: Record<HomeSize, number>;
  sizes: HomeSize[];
  precisions: Array<"point" | "postcode" | "outcode">;
  sources: string[];
  zones?: string[];
  listings: Array<
    | [number, number, number, number, number, number, string, number, number, string]
    | [number, number, number, number, number, number, string, number, number, string, number[]]
  >;
  counts: {
    raw: number;
    kept: number;
    point: number;
    postcode: number;
    outcode: number;
  };
}

export interface RentListing {
  id: string;
  lat: number;
  lon: number;
  homeSize: HomeSize;
  bedrooms: number;
  rentAdjusted: number;
  rent: number;
  month: string;
  sourceId: string;
  precision: "point" | "postcode" | "outcode";
  outcode: string;
  perBed: number;
  zoneIds: string[];
}

export interface RentSourceInfo {
  id: string;
  title: string;
  url: string;
  portal: string;
}

export interface RentMarker {
  id: string;
  lat: number;
  lon: number;
  kind: "exact" | "cluster" | "district" | "postcode";
  label: string;
  count: number;
  listingIds: string[];
  perBedLow: number;
  perBedHigh: number;
  colour: string;
  title: string;
  popupHtml: string;
}

export type RentViewSize = HomeSize | "all";

const SIZE_ORDER: HomeSize[] = ["room", "oneBed", "twoBed", "threeBed", "fourBed"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function percentile(values: number[], q: number): number | null {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  if (ordered.length === 1) return ordered[0];
  const pos = (ordered.length - 1) * q;
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  if (low === high) return ordered[low];
  const weight = pos - low;
  return ordered[low] * (1 - weight) + ordered[high] * weight;
}

export function decodeListings(bundle: RentListingBundle): RentListing[] {
  return bundle.listings.map((row, index) => {
    const homeSize = bundle.sizes[row[2]] ?? "oneBed";
    const beds = bundle.beds[homeSize] || 1;
    return {
      id: `listing-${index}`,
      lat: row[0],
      lon: row[1],
      homeSize,
      bedrooms: row[3],
      rentAdjusted: row[4],
      rent: row[5],
      month: row[6],
      sourceId: bundle.sources[row[7]] ?? "unknown",
      precision: bundle.precisions[row[8]] ?? "outcode",
      outcode: row[9],
      perBed: row[4] / beds,
      zoneIds: (Array.isArray(row[10]) ? row[10] : [])
        .map((index) => bundle.zones?.[index] ?? "")
        .filter(Boolean),
    };
  });
}

export function listingsInRentScope(
  listings: RentListing[],
  stationId: string,
  strict: boolean,
): RentListing[] {
  if (!strict) return listings;
  return listings.filter((listing) => listing.zoneIds.includes(stationId));
}

export function bedLabel(listing: RentListing): string {
  if (listing.homeSize === "room") return "Room";
  if (listing.bedrooms <= 0) return "Studio";
  if (listing.bedrooms === 1) return "1 bed";
  return `${listing.bedrooms} bed`;
}

export function bedPill(listing: RentListing): string {
  if (listing.homeSize === "room") return "Room";
  if (listing.bedrooms <= 0) return "Studio";
  return `${listing.bedrooms}bd`;
}

export function readableMonth(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month || "Date unknown";
  const monthIndex = Number(match[2]) - 1;
  const name = MONTHS[monthIndex];
  return name ? `${name} ${match[1]}` : month;
}

export function sourceLabel(sourceId: string, sources: RentSourceInfo[]): string {
  const source = sources.find((item) => item.id === sourceId);
  const short = sourceId.replace(/-\d{4}$/, "");
  const portal = source?.portal || "Listing site";
  return `${portal}, via ${short} dataset`;
}

export function sourceUrl(sourceId: string, sources: RentSourceInfo[]): string | null {
  return sources.find((item) => item.id === sourceId)?.url ?? null;
}

export function sourceShort(sourceId: string, sources: RentSourceInfo[]): string {
  const source = sources.find((item) => item.id === sourceId);
  const short = sourceId.replace(/-\d{4}$/, "");
  const portal = (source?.portal || "Listing").split(",")[0].trim();
  return `${portal} · ${short}`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function precisionNote(listing: RentListing): string {
  if (listing.precision === "point") return "";
  if (listing.precision === "postcode") return "Postcode location, not an exact address.";
  return `${listing.outcode || "District"} area, not an exact address.`;
}

function listingCard(listing: RentListing, sources: RentSourceInfo[]): string {
  const url = sourceUrl(listing.sourceId, sources);
  const label = escapeHtml(sourceLabel(listing.sourceId, sources));
  const source = url
    ? `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${label}</a>`
    : label;
  const note = precisionNote(listing);
  return `<article class="rent-popup-card">
    <p class="rent-popup-price">${money(listing.perBed)} <span>per bed / month</span></p>
    <p class="rent-popup-beds">${escapeHtml(bedLabel(listing))}</p>
    <dl>
      <div><dt>Total per month</dt><dd>${money(listing.rentAdjusted)}</dd></div>
      <div><dt>Asking price</dt><dd>${money(listing.rent)} · ${escapeHtml(readableMonth(listing.month))}</dd></div>
      <div><dt>Source</dt><dd>${source}</dd></div>
    </dl>
    ${note ? `<p class="rent-popup-note">${escapeHtml(note)}</p>` : ""}
  </article>`;
}

export function markerPopup(group: RentListing[], sources: RentSourceInfo[], heading: string): string {
  if (group.length === 1) return listingCard(group[0], sources);
  return `<div class="rent-popup-stack"><p class="rent-popup-heading">${escapeHtml(heading)}</p>${group
    .map((listing) => listingCard(listing, sources))
    .join("")}</div>`;
}

export function listingsForStation(
  listings: RentListing[],
  lon: number,
  lat: number,
  homeSize: HomeSize,
  radiusKm: number | null,
): RentListing[] {
  const nearby = listings.filter(
    (listing) =>
      listing.homeSize === homeSize &&
      (radiusKm == null || haversineKm(lon, lat, listing.lon, listing.lat) <= radiusKm),
  );
  if (nearby.length < 8) return nearby;
  const values = nearby.map((listing) => listing.rentAdjusted);
  const q1 = percentile(values, 0.25);
  const q3 = percentile(values, 0.75);
  if (q1 == null || q3 == null) return nearby;
  const iqr = q3 - q1;
  const low = q1 - 1.5 * iqr;
  const high = q3 + 1.5 * iqr;
  const trimmed = nearby.filter(
    (listing) => listing.rentAdjusted >= low && listing.rentAdjusted <= high,
  );
  return trimmed.length ? trimmed : nearby;
}

export function listingsForStationView(
  listings: RentListing[],
  lon: number,
  lat: number,
  view: RentViewSize,
  radiusKm: number | null,
): RentListing[] {
  if (view !== "all") return listingsForStation(listings, lon, lat, view, radiusKm);
  return SIZE_ORDER.flatMap((size) => listingsForStation(listings, lon, lat, size, radiusKm));
}

export function listingCountsForStation(
  listings: RentListing[],
  lon: number,
  lat: number,
  radiusKm: number | null,
): Record<RentViewSize, number> {
  const counts = {
    room: 0,
    oneBed: 0,
    twoBed: 0,
    threeBed: 0,
    fourBed: 0,
    all: 0,
  };
  for (const size of SIZE_ORDER) {
    counts[size] = listingsForStation(listings, lon, lat, size, radiusKm).length;
    counts.all += counts[size];
  }
  return counts;
}

export function pricePill(value: number): string {
  if (value >= 1000) return `£${(value / 1000).toFixed(1)}k`;
  return `£${Math.round(value)}`;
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

function money(value: number): string {
  return `£${Math.round(value).toLocaleString("en-GB")}`;
}

function listingTitle(listing: RentListing): string {
  return `${money(listing.perBed)} per bed · ${bedLabel(listing)} · ${money(listing.rentAdjusted)} total`;
}

function groupBedPill(group: RentListing[]): string {
  const labels = [...new Set(group.map((listing) => bedPill(listing)))];
  if (labels.length === 1) return labels[0];
  return labels.join("/");
}

export function rentMarkers(listings: RentListing[], sources: RentSourceInfo[] = []): RentMarker[] {
  if (!listings.length) return [];
  const perBeds = listings.map((listing) => listing.perBed);
  const low = Math.min(...perBeds);
  const high = Math.max(...perBeds);
  const markers: RentMarker[] = [];

  const districts = new Map<string, RentListing[]>();
  const exactGroups = new Map<string, RentListing[]>();
  for (const listing of listings) {
    if (listing.precision === "outcode") {
      const key = listing.outcode || `${listing.lat.toFixed(4)},${listing.lon.toFixed(4)}`;
      const group = districts.get(key) ?? [];
      group.push(listing);
      districts.set(key, group);
      continue;
    }
    const key = `${listing.precision}:${listing.lat.toFixed(5)}:${listing.lon.toFixed(5)}`;
    const group = exactGroups.get(key) ?? [];
    group.push(listing);
    exactGroups.set(key, group);
  }

  for (const [key, group] of districts) {
    const beds = group.map((listing) => listing.perBed);
    const perBedLow = Math.min(...beds);
    const perBedHigh = Math.max(...beds);
    const mid = (perBedLow + perBedHigh) / 2;
    const outcode = group[0].outcode || key;
    markers.push({
      id: `district:${key}`,
      lat: group[0].lat,
      lon: group[0].lon,
      kind: "district",
      label: `${outcode} · ${group.length} · ${groupBedPill(group)}`,
      count: group.length,
      listingIds: group.map((listing) => listing.id),
      perBedLow,
      perBedHigh,
      colour: rentColour(mid, low, high),
      title: `${outcode} area · ${group.length} listings · ${pricePill(perBedLow)} to ${pricePill(perBedHigh)} per bed`,
      popupHtml: markerPopup(
        group,
        sources,
        `${outcode} area · ${group.length} listing${group.length === 1 ? "" : "s"}`,
      ),
    });
  }

  for (const [key, group] of exactGroups) {
    const beds = group.map((listing) => listing.perBed);
    const perBedLow = Math.min(...beds);
    const perBedHigh = Math.max(...beds);
    const mid = (perBedLow + perBedHigh) / 2;
    const postcode = group[0].precision === "postcode";
    if (group.length === 1) {
      markers.push({
        id: key,
        lat: group[0].lat,
        lon: group[0].lon,
        kind: postcode ? "postcode" : "exact",
        label: `${pricePill(group[0].perBed)} · ${bedPill(group[0])}`,
        count: 1,
        listingIds: [group[0].id],
        perBedLow,
        perBedHigh,
        colour: rentColour(group[0].perBed, low, high),
        title: listingTitle(group[0]),
        popupHtml: listingCard(group[0], sources),
      });
      continue;
    }
    markers.push({
      id: key,
      lat: group[0].lat,
      lon: group[0].lon,
      kind: postcode ? "postcode" : "cluster",
      label: `${group.length} · ${pricePill(perBedLow)}–${pricePill(perBedHigh)} · ${groupBedPill(group)}`,
      count: group.length,
      listingIds: group.map((listing) => listing.id),
      perBedLow,
      perBedHigh,
      colour: rentColour(mid, low, high),
      title: `${group.length} listings at this point · ${pricePill(perBedLow)} to ${pricePill(perBedHigh)} per bed`,
      popupHtml: markerPopup(group, sources, `${group.length} listings at this point`),
    });
  }

  return markers;
}

export function radiusPolygon(
  lon: number,
  lat: number,
  radiusKm: number,
  steps = 64,
): GeoJSON.FeatureCollection {
  const coordinates: [number, number][] = [];
  const latRad = (lat * Math.PI) / 180;
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    const dLat = (radiusKm / 111.32) * Math.cos(angle);
    const dLon = (radiusKm / (111.32 * Math.cos(latRad))) * Math.sin(angle);
    coordinates.push([lon + dLon, lat + dLat]);
  }
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates: [coordinates] },
      },
    ],
  };
}
