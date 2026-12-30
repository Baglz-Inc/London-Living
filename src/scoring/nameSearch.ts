export function foldPlaceName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function placeNameMatches(name: string, query: string): boolean {
  const needle = foldPlaceName(query);
  if (!needle) return true;
  return foldPlaceName(name).includes(needle);
}
