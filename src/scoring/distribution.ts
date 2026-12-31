export interface DistPoint {
  id: string;
  value: number;
  name?: string;
}

export function domainOf(
  points: DistPoint[],
  extras: number[] = [],
  nonNegative = true,
): { min: number; max: number } {
  const values = [...points.map((point) => point.value), ...extras].filter((value) =>
    Number.isFinite(value),
  );
  if (!values.length) return { min: 0, max: 1 };
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (nonNegative) min = Math.max(0, min);
  if (min === max) {
    const pad = Math.abs(min) * 0.08 || 1;
    const low = nonNegative ? Math.max(0, min - pad) : min - pad;
    return { min: low, max: max + pad };
  }
  return { min, max };
}

export function positionOf(value: number, min: number, max: number): number {
  const span = max - min || 1;
  return Math.max(0, Math.min(100, ((value - min) / span) * 100));
}

export function densitySamples(
  values: number[],
  min: number,
  max: number,
  count = 56,
): number[] {
  const samples = Array.from({ length: count + 1 }, () => 0);
  if (!values.length) return samples;
  const span = max - min || 1;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  const sd = Math.sqrt(variance) || span / 8;
  const bandwidth = Math.max(span / 36, 1.06 * sd * values.length ** -0.2);
  for (let index = 0; index <= count; index += 1) {
    const x = min + (span * index) / count;
    let density = 0;
    for (const value of values) {
      const unit = (x - value) / bandwidth;
      density += Math.exp(-0.5 * unit * unit);
    }
    samples[index] = density;
  }
  const peak = Math.max(...samples, 1e-9);
  return samples.map((value) => value / peak);
}

function curvePath(
  samples: number[],
  width: number,
  top: number,
  bottom: number,
): string {
  if (!samples.length) return "";
  const usable = bottom - top;
  const step = width / Math.max(1, samples.length - 1);
  const y = (value: number) => bottom - value * usable;
  let path = `M 0 ${y(samples[0])}`;
  for (let index = 1; index < samples.length; index += 1) {
    const x = index * step;
    const prevX = (index - 1) * step;
    const mid = (prevX + x) / 2;
    path += ` C ${mid} ${y(samples[index - 1])}, ${mid} ${y(samples[index])}, ${x} ${y(samples[index])}`;
  }
  return path;
}

export function densityPath(
  samples: number[],
  width: number,
  _height: number,
  top: number,
  bottom: number,
): string {
  const curve = curvePath(samples, width, top, bottom);
  if (!curve) return "";
  return `${curve} L ${width} ${bottom} L 0 ${bottom} Z`;
}

export function densityLinePath(
  samples: number[],
  width: number,
  top: number,
  bottom: number,
): string {
  return curvePath(samples, width, top, bottom);
}

export function densityAt(samples: number[], position: number): number {
  if (!samples.length) return 0;
  const index = (position / 100) * (samples.length - 1);
  const left = Math.floor(index);
  const right = Math.min(samples.length - 1, left + 1);
  const mix = index - left;
  return samples[left] * (1 - mix) + samples[right] * mix;
}
