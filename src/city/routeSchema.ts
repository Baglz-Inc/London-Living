export interface LineShapes {
  schemaVersion: 1 | 2;
  builtAt: string;
  source: string;
  lines: Record<string, number[][][]>;
}

export interface EdgeShapes {
  schemaVersion: 1;
  builtAt: string;
  source: string;
  edges: Record<string, number[][]>;
}

export interface BusGraph {
  schemaVersion: 1;
  builtAt: string;
  assumptions: {
    busKmh: number;
    linkKm: number;
    notes: string[];
  };
  lines: Array<{ id: string; name: string; mode: string }>;
  stops: Array<{ id: string; name: string; lat: number; lon: number }>;
  edges: Array<{
    from: string;
    to: string;
    line: string;
    minutes: number;
    km: number;
  }>;
  links: Array<{ from: string; to: string; minutes: number; km: number }>;
}
