import type { FactorId } from "../city/schema";

/** Rank-order centroid weights. Rank 1 is the first item. */
export function rocWeights(count: number): number[] {
  if (count <= 0) return [];
  return Array.from({ length: count }, (_, index) => {
    let sum = 0;
    for (let rank = index + 1; rank <= count; rank += 1) {
      sum += 1 / rank;
    }
    return sum / count;
  });
}

export function rocPercent(count: number, index: number): number {
  const weights = rocWeights(count);
  return Math.round((weights[index] ?? 0) * 1000) / 10;
}

export function derivedFactorWeights(
  order: FactorId[],
  off: FactorId[],
): Record<FactorId, number> {
  const active = order.filter((id) => !off.includes(id));
  const weights = rocWeights(active.length);
  const result = {
    proximity: 0,
    affordability: 0,
    wellbeing: 0,
    safety: 0,
    green: 0,
    transit: 0,
    grocery: 0,
  } satisfies Record<FactorId, number>;
  active.forEach((id, index) => {
    result[id] = Math.round(weights[index] * 1000) / 10;
  });
  return result;
}

export function moveItem<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const next = index + direction;
  if (next < 0 || next >= items.length) return items;
  const copy = items.slice();
  const [item] = copy.splice(index, 1);
  copy.splice(next, 0, item);
  return copy;
}
