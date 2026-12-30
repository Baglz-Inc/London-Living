import type { DataSource } from "./schema";

export interface DayHours {
  open: number | null;
  close: number | null;
  closed: boolean;
  label: string;
}

export interface GroceryStore {
  id: string;
  name: string;
  retailer: string;
  fascia: string;
  lat: number;
  lon: number;
  postcode: string;
  sizeBand: string;
  sizeClass: "large" | "small";
  discounter: boolean;
  hoursRaw: string;
  hoursSource: "osm" | "brand-typical";
  hoursDate: string;
  hoursEstimated: boolean;
  open24h: boolean;
  lateNight: boolean;
  week: DayHours[];
}

export interface GroceryBundle {
  schemaVersion: 1;
  builtAt: string;
  walk: {
    kmh: number;
    routeFactor: number;
    nearMetres: number;
    farMetres: number;
  };
  sources: DataSource[];
  counts: {
    stores: number;
    osmHours: number;
    estimatedHours: number;
    large: number;
    small: number;
    open24h: number;
    lateNight: number;
  };
  stores: GroceryStore[];
}
