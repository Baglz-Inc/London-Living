declare module "d3-delaunay" {
  export class Delaunay {
    static from(points: ArrayLike<ArrayLike<number>>): Delaunay;
    voronoi(bounds?: [number, number, number, number]): {
      cellPolygon(index: number): Array<[number, number]> | null;
    };
  }
}

declare module "polygon-clipping" {
  export type Pair = [number, number];
  export type Ring = Pair[];
  export type Polygon = Ring[];
  export type MultiPolygon = Polygon[];
  const polygonClipping: {
    intersection(
      geom: Polygon | MultiPolygon,
      ...geoms: Array<Polygon | MultiPolygon>
    ): MultiPolygon;
    union(
      geom: Polygon | MultiPolygon,
      ...geoms: Array<Polygon | MultiPolygon>
    ): MultiPolygon;
  };
  export default polygonClipping;
}
