export const LINE_COLOURS: Record<string, string> = {
  bakerloo: "#B36305",
  central: "#E32017",
  circle: "#FFD300",
  district: "#00782A",
  "hammersmith-city": "#F3A9BB",
  jubilee: "#A0A5A9",
  metropolitan: "#9B0056",
  northern: "#000000",
  piccadilly: "#003688",
  victoria: "#0098D4",
  "waterloo-city": "#95CDBA",
  elizabeth: "#6950A1",
  dlr: "#00A4A7",
  liberty: "#61686B",
  lioness: "#F4A300",
  mildmay: "#0072CE",
  suffragette: "#5BBD72",
  weaver: "#823A62",
  windrush: "#ED1B00",
  thameslink: "#E9438E",
  "great-northern": "#0019A8",
  c2c: "#B71540",
  "chiltern-railways": "#00BFFF",
  "greater-anglia": "#D70428",
  "great-western-railway": "#0A493E",
  southeastern: "#00A3E0",
  southern: "#8CC63E",
  "south-western-railway": "#24398C",
  "west-midlands-trains": "#FF8300",
  "heathrow-express": "#532E63",
  "london-north-eastern-railway": "#CE0E2D",
  bus: "#DC241F",
  walk: "#334155",
  cycle: "#0F766E",
  approx: "#64748B",
};

export function lineColour(lineId: string | null | undefined): string {
  if (!lineId) return LINE_COLOURS.walk;
  if (lineId.startsWith("bus-")) return LINE_COLOURS.bus;
  return LINE_COLOURS[lineId] ?? "#1D4E89";
}
