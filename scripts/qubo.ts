// QUBO helper: scoring, TSP encoding and decoding, and solvers.
//
// A QUBO is stored as the contract expects it: upper-triangular, row-major,
// length n*(n+1)/2. A solution is a bigint in which bit i = x_i.

export type Point = readonly [number, number];
export interface Qubo { n: number; q: number[] }
export interface Solution { bits: bigint; energy: number }
export interface TspQubo extends Qubo {
  cities: number;
  dist: number[][];
  penalty: number;
  /** energy + offset = tour length, for any valid tour */
  offset: number;
}

/** Position of q[i][j], i <= j, in the flat array. */
export const index = (n: number, i: number, j: number) => i * n - (i * (i - 1)) / 2 + (j - i);

export function energyOf(q: readonly bigint[], n: number, bits: bigint): bigint {
  let energy = 0n;
  for (let i = 0; i < n; i++)
    for (let j = i; j < n; j++)
      if ((bits >> BigInt(i)) & 1n && (bits >> BigInt(j)) & 1n) energy += q[index(n, i, j)];
  return energy;
}

/** Small seeded generator (mulberry32), so every run is reproducible. */
export function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One-hot TSP encoding: x[c*k + t] = 1 means city c is visited at step t.
 *
 *   E = sum of d(a,b) * x[a,t] * x[b,t+1]
 *     + A * sum over cities (1 - sum_t x[c,t])^2
 *     + A * sum over steps  (1 - sum_c x[c,t])^2
 *
 * The constant 2kA is dropped and returned as `offset`. Distances are rounded
 * to integers after multiplying by `scale`. A = k * maxDistance + 1 is more than
 * any valid tour can cost, so breaking a constraint never pays off.
 */
export function tspToQubo(points: readonly Point[], scale = 100): TspQubo {
  const k = points.length;
  if (k < 3 || k > 6) throw new Error("need 3 to 6 cities (k*k <= 36 variables)");
  const n = k * k;
  const dist = points.map((a) => points.map((b) => Math.round(scale * Math.hypot(a[0] - b[0], a[1] - b[1]))));
  const penalty = k * Math.max(...dist.flat()) + 1;
  const q = new Array<number>((n * (n + 1)) / 2).fill(0);
  const v = (c: number, t: number) => c * k + (t % k);
  const add = (a: number, b: number, w: number) => { q[index(n, Math.min(a, b), Math.max(a, b))] += w; };

  for (let a = 0; a < k; a++)
    for (let t = 0; t < k; t++) {
      add(v(a, t), v(a, t), -2 * penalty); // linear part of both constraints
      for (let u = t + 1; u < k; u++) {
        add(v(a, t), v(a, u), 2 * penalty); // same city at two steps
        add(v(t, a), v(u, a), 2 * penalty); // two cities at the same step
      }
      for (let b = 0; b < k; b++) if (b !== a) add(v(a, t), v(b, t + 1), dist[a][b]);
    }
  return { n, q, cities: k, dist, penalty, offset: 2 * k * penalty };
}

/** City order, or null if the bits are not a valid tour. */
export function decodeTour(bits: bigint, k: number): number[] | null {
  const tour: number[] = [];
  for (let t = 0; t < k; t++) {
    const here = [...Array(k).keys()].filter((c) => (bits >> BigInt(c * k + t)) & 1n);
    if (here.length !== 1 || tour.includes(here[0])) return null;
    tour.push(here[0]);
  }
  return bits >> BigInt(k * k) ? null : tour;
}

export const tourLength = (tour: readonly number[], dist: number[][]) =>
  tour.reduce((sum, c, t) => sum + dist[c][tour[(t + 1) % tour.length]], 0);

/** Exact shortest tour by trying every permutation. Independent of the QUBO; used as a check. */
export function shortestTour(dist: number[][]): { tour: number[]; length: number } {
  let best = { tour: [] as number[], length: Infinity };
  const walk = (tour: number[]) => {
    if (tour.length === dist.length) {
      const length = tourLength(tour, dist);
      if (length < best.length) best = { tour, length };
      return;
    }
    for (let c = 1; c < dist.length; c++) if (!tour.includes(c)) walk([...tour, c]);
  };
  walk([0]);
  return best;
}

/** field[i] = energy change of switching x_i on, given the other bits. */
function flipper({ n, q }: Qubo) {
  const w = Array.from({ length: n }, (_, i) =>
    Float64Array.from({ length: n }, (_, j) => (i === j ? 0 : q[index(n, Math.min(i, j), Math.max(i, j))])));
  const x = new Uint8Array(n);
  const field = Float64Array.from({ length: n }, (_, i) => q[index(n, i, i)]);
  const delta = (i: number) => (x[i] ? -field[i] : field[i]);
  const flip = (i: number) => {
    const sign = x[i] ? -1 : 1;
    x[i] ^= 1;
    const row = w[i];
    for (let j = 0; j < n; j++) field[j] += sign * row[j];
  };
  const bits = () => x.reduce((acc, b, i) => (b ? acc | (1n << BigInt(i)) : acc), 0n);
  return { delta, flip, bits };
}

/** Exact: visits all 2^n states in Gray-code order, one flip at a time. */
export function bruteForce(qubo: Qubo): Solution {
  if (qubo.n > 25) throw new Error("brute force is limited to n <= 25");
  const s = flipper(qubo);
  let energy = 0;
  let best: Solution = { bits: 0n, energy: 0 };
  for (let step = 1; step < 2 ** qubo.n; step++) {
    const i = 31 - Math.clz32(step & -step);
    energy += s.delta(i);
    s.flip(i);
    if (energy < best.energy) best = { bits: s.bits(), energy };
  }
  return best;
}

/** Heuristic: simulated annealing with restarts. Not guaranteed to be optimal. */
export function anneal(qubo: Qubo, { restarts = 60, sweeps = 1500, seed = 1 } = {}): Solution {
  const random = rng(seed);
  const hot = Math.max(...qubo.q.map(Math.abs), 1);
  const cold = Math.max(hot / 2000, 0.1);
  let best: Solution = { bits: 0n, energy: 0 };
  for (let r = 0; r < restarts; r++) {
    const s = flipper(qubo);
    let energy = 0;
    for (let sweep = 0; sweep < sweeps; sweep++) {
      const temperature = hot * (cold / hot) ** (sweep / (sweeps - 1));
      for (let i = 0; i < qubo.n; i++) {
        const d = s.delta(i);
        if (d <= 0 || random() < Math.exp(-d / temperature)) {
          s.flip(i);
          energy += d;
          if (energy < best.energy) best = { bits: s.bits(), energy };
        }
      }
    }
  }
  return best;
}

/** Exact up to n = 25, annealing above that. */
export const solve = (qubo: Qubo): Solution => (qubo.n <= 25 ? bruteForce(qubo) : anneal(qubo));

/** Fixed example cities; the first k are used for a k-city job. */
export const CITIES: readonly Point[] = [[0, 0], [6, 1], [1, 5], [7, 6], [3, 9], [9, 3]];
