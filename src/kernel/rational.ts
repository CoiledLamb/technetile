import { GeometryError } from './errors';
import type { Rat } from './types';

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/** Normalised rational: reduced by gcd, denominator > 0, sign on numerator. */
export function rat(n: number, d: number): Rat {
  if (!Number.isInteger(n) || !Number.isInteger(d) || d === 0) {
    throw new GeometryError('rat-invalid', `${n}/${d}`);
  }
  if (n === 0) return [0, 1];
  const k = gcd(n, d) * (d < 0 ? -1 : 1);
  return [n / k, d / k];
}

export const ratValue = (r: Rat): number => r[0] / r[1];
export const ratAdd = (x: Rat, y: Rat): Rat => rat(x[0] * y[1] + y[0] * x[1], x[1] * y[1]);
export const ratSub = (x: Rat, y: Rat): Rat => rat(x[0] * y[1] - y[0] * x[1], x[1] * y[1]);
export const ratMul = (x: Rat, y: Rat): Rat => rat(x[0] * y[0], x[1] * y[1]);