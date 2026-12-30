export interface GroceryBrand {
  id: string;
  name: string;
  letter: string;
  fill: string;
  ink: string;
  ring: string;
}

const BRANDS: Record<string, GroceryBrand> = {
  tesco: { id: "tesco", name: "Tesco", letter: "T", fill: "#00539f", ink: "#ffffff", ring: "#ffffff" },
  sainsburys: { id: "sainsburys", name: "Sainsbury's", letter: "S", fill: "#f06c00", ink: "#ffffff", ring: "#ffffff" },
  coop: { id: "coop", name: "Co-op", letter: "C", fill: "#00b1e7", ink: "#083344", ring: "#ffffff" },
  asda: { id: "asda", name: "Asda", letter: "A", fill: "#78be20", ink: "#10210a", ring: "#3f6d12" },
  morrisons: { id: "morrisons", name: "Morrisons", letter: "M", fill: "#ffd100", ink: "#1a1a1a", ring: "#007a33" },
  waitrose: { id: "waitrose", name: "Waitrose", letter: "W", fill: "#4c9a2a", ink: "#ffffff", ring: "#1f4d12" },
  marks: { id: "marks", name: "M&S", letter: "M", fill: "#111111", ink: "#ffffff", ring: "#d4af37" },
  aldi: { id: "aldi", name: "Aldi", letter: "A", fill: "#001e60", ink: "#ffffff", ring: "#ffd100" },
  lidl: { id: "lidl", name: "Lidl", letter: "L", fill: "#0050aa", ink: "#ffffff", ring: "#fff000" },
  iceland: { id: "iceland", name: "Iceland", letter: "I", fill: "#e30613", ink: "#ffffff", ring: "#ffffff" },
  foodwarehouse: {
    id: "foodwarehouse",
    name: "Food Warehouse",
    letter: "FW",
    fill: "#9f1239",
    ink: "#ffffff",
    ring: "#fecdd3",
  },
  wholefoods: { id: "wholefoods", name: "Whole Foods", letter: "WF", fill: "#00674f", ink: "#ffffff", ring: "#d6efe6" },
  budgens: { id: "budgens", name: "Budgens", letter: "B", fill: "#c8102e", ink: "#ffffff", ring: "#f5c518" },
  spar: { id: "spar", name: "Spar", letter: "SP", fill: "#00843d", ink: "#ffffff", ring: "#e30613" },
  costcutter: { id: "costcutter", name: "Costcutter", letter: "CC", fill: "#e87722", ink: "#1a1a1a", ring: "#ffffff" },
  nisa: { id: "nisa", name: "Nisa", letter: "N", fill: "#6d28d9", ink: "#ffffff", ring: "#ffffff" },
  londis: { id: "londis", name: "Londis", letter: "LO", fill: "#e11d48", ink: "#ffffff", ring: "#14532d" },
  cook: { id: "cook", name: "Cook", letter: "CK", fill: "#7c2d12", ink: "#ffffff", ring: "#fdba74" },
  farmfoods: { id: "farmfoods", name: "Farmfoods", letter: "F", fill: "#1d4ed8", ink: "#ffffff", ring: "#facc15" },
  planet: { id: "planet", name: "Planet Organic", letter: "P", fill: "#3f6212", ink: "#ffffff", ring: "#bef264" },
  costco: { id: "costco", name: "Costco", letter: "CS", fill: "#e31837", ink: "#ffffff", ring: "#005daa" },
  makro: { id: "makro", name: "Makro", letter: "MK", fill: "#0f3d6e", ink: "#ffffff", ring: "#f97316" },
  other: { id: "other", name: "Independent", letter: "·", fill: "#64748b", ink: "#ffffff", ring: "#ffffff" },
};

function keyOf(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function groceryBrand(fascia: string, retailer: string): GroceryBrand {
  const text = `${keyOf(fascia)} ${keyOf(retailer)}`;
  if (text.includes("food warehouse")) return BRANDS.foodwarehouse;
  if (text.includes("whole foods")) return BRANDS.wholefoods;
  if (text.includes("planet organic")) return BRANDS.planet;
  if (text.includes("marks and spencer") || text.includes("m s ")) return BRANDS.marks;
  if (text.includes("sainsbury")) return BRANDS.sainsburys;
  if (text.includes("co operative") || text.includes("coop")) return BRANDS.coop;
  if (text.includes("waitrose")) return BRANDS.waitrose;
  if (text.includes("morrison")) return BRANDS.morrisons;
  if (text.includes("tesco")) return BRANDS.tesco;
  if (text.includes("asda")) return BRANDS.asda;
  if (text.includes("aldi")) return BRANDS.aldi;
  if (text.includes("lidl")) return BRANDS.lidl;
  if (text.includes("iceland")) return BRANDS.iceland;
  if (text.includes("budgen")) return BRANDS.budgens;
  if (text.includes("spar")) return BRANDS.spar;
  if (text.includes("costcutter")) return BRANDS.costcutter;
  if (text.includes("nisa")) return BRANDS.nisa;
  if (text.includes("londis")) return BRANDS.londis;
  if (text.includes("farmfoods")) return BRANDS.farmfoods;
  if (text.includes("costco")) return BRANDS.costco;
  if (text.includes("makro")) return BRANDS.makro;
  if (/\bcook\b/.test(text)) return BRANDS.cook;
  return BRANDS.other;
}

export const GROCERY_BRAND_ORDER = [
  "tesco",
  "sainsburys",
  "coop",
  "asda",
  "morrisons",
  "waitrose",
  "marks",
  "aldi",
  "lidl",
  "iceland",
  "foodwarehouse",
  "wholefoods",
  "budgens",
  "spar",
  "costcutter",
  "nisa",
  "londis",
  "cook",
  "farmfoods",
  "planet",
  "costco",
  "makro",
  "other",
];

export function brandById(id: string): GroceryBrand {
  return BRANDS[id] ?? BRANDS.other;
}
