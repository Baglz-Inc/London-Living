import type { HomeSize } from "../city/schema";
import { haversineKm } from "./geo";

export interface RentListingBundle {
  schemaVersion: 1;
  builtAt: string;
  targetMonth: string;
  radiusKm: number;
  beds: Record<HomeSize, number>;
  sizes: HomeSize[];
  precisions: Array<"point" | "postcode" | "outcode">;
  sources: string[];
  listings: Array<
    [number, number, number, number, number, number, string, number, number, string]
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
}

export interface RentMarker {
  id: string;
  lat: number;
  lon: number;
  kind: "exact" | "cluster" | "district" | "postcode";
  label: string;
  count: number;
  perBedLow: number;
  perBedHigh: number;
  colour: string;
  title: string;
}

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
  return bundle.listings.map((row) => {
    const homeSize = bundle.sizes[row[2]] ?? "oneBed";
    const beds = bundle.beds[homeSize] || 1;
    return {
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
    };
  });
}

export function listingsForStation(
  listings: RentListing[],
  lon: number,
  lat: number,
  homeSize: HomeSize,
  radiusKm: number,
): RentListing[] {
  const nearby = listings.filter(
    (listing) =>
      listing.homeSize === homeSize && haversineKm(lon, lat, listing.lon, listing.lat) <= radiusKm,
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
  const place =
    listing.precision === "point"
      ? "Exact location"
      : listing.precision === "postcode"
        ? "Postcode location"
        : `${listing.outcode || "District"} area`;
  return [
    `${money(listing.perBed)} per bed`,
    `${money(listing.rentAdjusted)} adjusted total`,
    `Asking ${money(listing.rent)}`,
    listing.month || "Date unknown",
    listing.sourceId,
    place,
  ].join(" · ");
}

export function rentMarkers(listings: RentListing[]): RentMarker[] {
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
      label: `${outcode} area, ${group.length} listing${group.length === 1 ? "" : "s"}`,
      count: group.length,
      perBedLow,
      perBedHigh,
      colour: rentColour(mid, low, high),
      title: `${outcode} area · ${group.length} listings · ${pricePill(perBedLow)} to ${pricePill(perBedHigh)} per bed · district centroid, not an exact address`,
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
        label: pricePill(group[0].perBed),
        count: 1,
        perBedLow,
        perBedHigh,
        colour: rentColour(group[0].perBed, low, high),
        title: listingTitle(group[0]),
      });
      continue;
    }
    markers.push({
      id: key,
      lat: group[0].lat,
      lon: group[0].lon,
      kind: postcode ? "postcode" : "cluster",
      label: `${group.length} · ${pricePill(perBedLow)}–${pricePill(perBedHigh)}`,
      count: group.length,
      perBedLow,
      perBedHigh,
      colour: rentColour(mid, low, high),
      title: `${group.length} listings at this point · ${pricePill(perBedLow)} to ${pricePill(perBedHigh)} per bed · ${group
        .map((listing) => listingTitle(listing))
        .join(" | ")}`,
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
