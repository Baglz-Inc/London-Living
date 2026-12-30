export interface ScoreRange {
  min: number;
  mid: number;
  max: number;
}

const STOPS: Array<[number, number, number]> = [
  [220, 38, 38],
  [245, 158, 11],
  [22, 163, 74],
];

export const EXCLUDED_COLOUR = "#d5dbe1";

export function activeScoreRange(scores: Array<{ score: number; excluded: boolean }>): ScoreRange {
  const open = scores.filter((row) => !row.excluded).map((row) => row.score);
  if (!open.length) return { min: 0, mid: 50, max: 100 };
  const min = Math.min(...open);
  const max = Math.max(...open);
  return { min, mid: (min + max) / 2, max };
}

export function scoreColour(
  score: number,
  excluded: boolean,
  range: ScoreRange,
): string {
  if (excluded) return EXCLUDED_COLOUR;
  const span = range.max - range.min;
  const t = span <= 0.05 ? 0.5 : Math.max(0, Math.min(1, (score - range.min) / span));
  const scaled = t * (STOPS.length - 1);
  const index = Math.min(STOPS.length - 2, Math.floor(scaled));
  const local = scaled - index;
  const a = STOPS[index];
  const b = STOPS[index + 1];
  const rgb = a.map((channel, i) => Math.round(channel + (b[i] - channel) * local));
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

// Height is relative to the spread of the current candidates, like colour.
export function scoreHeight(score: number, excluded: boolean, range: ScoreRange): number {
  if (excluded) return 40;
  const span = range.max - range.min;
  const t = span <= 0.05 ? 0.5 : Math.max(0, Math.min(1, (score - range.min) / span));
  return 150 + t * 1850;
}

export function formatScore(value: number): string {
  return value.toFixed(1);
}
