type Pos = GeoJSON.Position;

const M_PER_DEG_LAT = 111320;

// MapLibre draws flat lines over extrusions, so 3D outlines are thin raised
// strips that sit on each block's roof and take part in depth testing.
export function buildRims(source: GeoJSON.FeatureCollection, widthM: number): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const feature of source.features) {
    const g = feature.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    const strips: Pos[][][] = [];
    for (const poly of polys) {
      const ring = poly[0];
      if (!ring?.length) continue;
      const kx = M_PER_DEG_LAT * Math.cos((ring[0][1] * Math.PI) / 180);
      let prev = ring[0];
      for (let i = 1; i < ring.length; i += 1) {
        const next = ring[i];
        const dx = (next[0] - prev[0]) * kx;
        const dy = (next[1] - prev[1]) * M_PER_DEG_LAT;
        const len = Math.hypot(dx, dy);
        if (len < 1 || (len < widthM * 2 && i < ring.length - 1)) continue;
        const ox = ((-dy / len) * widthM) / 2 / kx;
        const oy = ((dx / len) * widthM) / 2 / M_PER_DEG_LAT;
        const a: Pos = [prev[0] + ox, prev[1] + oy];
        strips.push([[a, [next[0] + ox, next[1] + oy], [next[0] - ox, next[1] - oy], [prev[0] - ox, prev[1] - oy], a]]);
        prev = next;
      }
    }
    const height = Number(feature.properties?.height ?? 0);
    const excluded = Boolean(feature.properties?.excluded);
    features.push({
      type: "Feature",
      properties: { base: height, top: height + 12, color: excluded ? "#b8c2c8" : "#ffffff" },
      geometry: { type: "MultiPolygon", coordinates: strips },
    });
  }
  return { type: "FeatureCollection", features };
}
