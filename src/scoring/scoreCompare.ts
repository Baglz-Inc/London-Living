import type { FactorId } from "../city/schema";
import type { AreaScore } from "./score";

export function lowerIsBetter(factorId: FactorId): boolean {
  return factorId === "affordability" || factorId === "safety";
}

export function factorValues(rows: AreaScore[], factorId: FactorId): number[] {
  return rows
    .map((row) => row.factors.find((factor) => factor.id === factorId)?.raw)
    .filter((value): value is number => value != null);
}

export function medianOf(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function betterThanPercent(
  value: number,
  values: number[],
  factorId: FactorId,
): number | null {
  if (!values.length) return null;
  const lower = lowerIsBetter(factorId);
  const beaten = values.filter((item) => (lower ? item > value : item < value)).length;
  return Math.round((beaten / values.length) * 100);
}

export function barPosition(
  value: number,
  values: number[],
  factorId: FactorId,
): number {
  if (!values.length) return 50;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return 50;
  const raw = (value - min) / (max - min);
  const oriented = lowerIsBetter(factorId) ? 1 - raw : raw;
  return Math.max(0, Math.min(100, oriented * 100));
}
