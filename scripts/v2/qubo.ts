// V2 helper: problem encoders up to 255 variables, int32 packing and a local-search solver.
// Matrix layout and solution bits are the same as in v1 (see ../qubo.ts).
import {
  decodeTour, energyOf, index, rng, tourLength, type Point, type Qubo, type Solution,
} from "../qubo.ts";
export { decodeTour, energyOf, index, rng, tourLength, type Point, type Qubo, type Solution };

export const KIND = { tsp: 0, maxCut: 1, portfolio: 2 } as const;
const INT32_MAX = 2 ** 31 - 1;

/** energy + offset = the problem's own cost, for any feasible solution. */
export interface Problem extends Qubo { offset: number }
export interface Tsp extends Problem { cities: number; dist: number[][] }
export interface MaxCut extends Problem { weights: number[][] }
export interface Portfolio extends Problem { returns: number[]; cov: number[][]; choose: number }

function builder(n: number) {
  if (!Number.isInteger(n) || n < 2 || n > 255) throw new Error("need 2 to 255 variables");
  const q = new Array<number>((n * (n + 1)) / 2).fill(0);
  const add = (a: number, b: number, w: number) => { q[index(n, Math.min(a, b), Math.max(a, b))] += w; };
  return { q, add };
}

/** Same encoding as v1's tspToQubo, without its 6-city limit. */
export function tsp(points: readonly Point[], scale = 100): Tsp {
  const k = points.length;
  if (k < 3) throw new Error("need at least 3 cities");
  const n = k * k;
  const { q, add } = builder(n);
  const dist = points.map((a) => points.map((b) => Math.round(scale * Math.hypot(a[0] - b[0], a[1] - b[1]))));
  const penalty = k * Math.max(...dist.flat()) + 1;
  const v = (c: number, t: number) => c * k + (t % k);
  for (let a = 0; a < k; a++)
    for (let t = 0; t < k; t++) {
      add(v(a, t), v(a, t), -2 * penalty);
      for (let u = t + 1; u < k; u++) {
        add(v(a, t), v(a, u), 2 * penalty);
        add(v(t, a), v(u, a), 2 * penalty);
      }
      for (let b = 0; b < k; b++) if (b !== a) add(v(a, t), v(b, t + 1), dist[a][b]);
    }
  return { n, q, offset: 2 * k * penalty, cities: k, dist };
}

/** Appends unused variables, for example to turn an 11-city TSP (121) into n = 128. */
export function pad(qubo: Qubo, n: number): Qubo {
  const { q, add } = builder(n);
  for (let i = 0; i < qubo.n; i++) for (let j = i; j < qubo.n; j++) add(i, j, qubo.q[index(qubo.n, i, j)]);
  return { n, q };
}

/** Max-Cut: x_i is the side of vertex i. Cut weight = -energy. */
export function maxCut(weights: number[][]): MaxCut {
  const n = weights.length;
  const { q, add } = builder(n);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      add(i, i, -weights[i][j]);
      add(j, j, -weights[i][j]);
      add(i, j, 2 * weights[i][j]);
    }
  return { n, q, offset: 0, weights };
}

export function randomGraph(n: number, density: number, maxWeight: number, random: () => number): number[][] {
  const w = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      if (random() < density) w[i][j] = w[j][i] = 1 + Math.floor(random() * maxWeight);
  return w;
}

/**
 * Portfolio: choose exactly `choose` assets, minimising risk * x'Cx - returns'x.
 * Real inputs are multiplied by `scale` and rounded. The penalty P * (sum x - choose)^2 uses a P
 * larger than any change that adding or removing one asset can make to the objective. Moving one
 * step towards the right count therefore always lowers the energy.
 */
export function portfolio(returns: number[], cov: number[][], choose: number, risk = 1, scale = 10_000): Portfolio {
  const n = returns.length;
  if (!Number.isInteger(choose) || choose < 0 || choose > n) throw new Error("choose must be between 0 and the number of assets");
  const { q, add } = builder(n);
  for (let i = 0; i < n; i++) {
    add(i, i, Math.round(scale * (risk * cov[i][i] - returns[i])));
    for (let j = i + 1; j < n; j++) add(i, j, Math.round(scale * 2 * risk * cov[i][j]));
  }
  let largest = 0;
  for (let i = 0; i < n; i++) {
    let change = 0;
    for (let j = 0; j < n; j++) change += Math.abs(q[index(n, Math.min(i, j), Math.max(i, j))]);
    largest = Math.max(largest, change);
  }
  const penalty = largest + 1;
  for (let i = 0; i < n; i++) {
    add(i, i, penalty * (1 - 2 * choose));
    for (let j = i + 1; j < n; j++) add(i, j, 2 * penalty);
  }
  return { n, q, offset: penalty * choose * choose, returns, cov, choose };
}

/** Random market with one common factor, which gives a valid covariance matrix. */
export function randomMarket(m: number, random: () => number) {
  const beta = Array.from({ length: m }, () => 0.1 + 0.3 * random());
  const returns = beta.map((b) => 0.02 + 0.3 * b * random());
  const cov = beta.map((a, i) => beta.map((b, j) => a * b * 0.5 + (i === j ? 0.01 + 0.05 * random() : 0)));
  return { returns, cov };
}

export function chosen(bits: bigint, n: number): number[] {
  return Array.from({ length: n }, (_, i) => i).filter((i) => (bits >> BigInt(i)) & 1n);
}

/**
 * Makes every coefficient an integer that fits int32. Values in range are only rounded. If one is
 * too large, all are scaled down by the same factor (`scale` < 1), which can change close rankings.
 */
export function fitInt32(qubo: Qubo): Qubo & { scale: number } {
  if (!qubo.q.every(Number.isFinite)) throw new Error("coefficients must be finite numbers");
  const max = qubo.q.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const scale = max > INT32_MAX ? INT32_MAX / max : 1;
  return { n: qubo.n, q: qubo.q.map((v) => Math.round(v * scale) || 0), scale };
}

/** Big-endian int32, 4 bytes per coefficient, as postJob expects. Throws rather than truncates. */
export function pack({ n, q }: Qubo): `0x${string}` {
  if (q.length !== (n * (n + 1)) / 2) throw new Error("wrong number of coefficients");
  const buffer = Buffer.alloc(4 * q.length);
  q.forEach((v, i) => {
    if (!Number.isInteger(v) || v < -INT32_MAX - 1 || v > INT32_MAX)
      throw new Error(`coefficient ${i} is not an int32; use fitInt32 first`);
    buffer.writeInt32BE(v, 4 * i);
  });
  return `0x${buffer.toString("hex")}`;
}

export function unpack(hex: string, n: number): Qubo {
  const buffer = Buffer.from(hex.slice(2), "hex");
  return { n, q: Array.from({ length: buffer.length / 4 }, (_, i) => buffer.readInt32BE(4 * i)) };
}

/**
 * Simulated annealing with single flips and swaps (one bit on, one off), then greedy descent.
 * A heuristic: good solutions, no proof that they are optimal.
 */
export function localSearch(qubo: Qubo, { restarts = 12, sweeps = 1200, seed = 1 } = {}): Solution {
  const { n, q } = qubo;
  const random = rng(seed);
  const w = Array.from({ length: n }, (_, i) =>
    Float64Array.from({ length: n }, (_, j) => (i === j ? 0 : q[index(n, Math.min(i, j), Math.max(i, j))])));
  const sizes = q.map(Math.abs).filter((v) => v > 0).sort((a, b) => a - b);
  if (!sizes.length) return { bits: 0n, energy: 0 };
  const hot = sizes[sizes.length - 1];
  const cold = Math.max(0.05, sizes[Math.floor(sizes.length / 20)] / 20);

  let bestEnergy = 0;
  let bestX = new Uint8Array(n);
  for (let r = 0; r < restarts; r++) {
    const x = new Uint8Array(n);
    const field = Float64Array.from({ length: n }, (_, i) => q[index(n, i, i)]);
    let energy = 0;
    const flip = (i: number, d: number) => {
      const sign = x[i] ? -1 : 1;
      x[i] ^= 1;
      energy += d;
      const row = w[i];
      for (let j = 0; j < n; j++) field[j] += sign * row[j];
    };
    const delta = (i: number) => (x[i] ? -field[i] : field[i]);
    /** Energy change of flipping both i and j when exactly one of them is on. */
    const swapDelta = (i: number, j: number) => delta(i) + delta(j) - w[i][j];
    const swap = (i: number, j: number, d: number) => { flip(i, 0); flip(j, d); };

    for (let sweep = 0; sweep < sweeps; sweep++) {
      const temperature = hot * (cold / hot) ** (sweep / Math.max(1, sweeps - 1));
      const accept = (d: number) => d <= 0 || random() < Math.exp(-d / temperature);
      for (let i = 0; i < n; i++) {
        const d = delta(i);
        if (accept(d)) flip(i, d);
        const j = Math.floor(random() * n);
        if (x[i] !== x[j]) {
          const s = swapDelta(i, j);
          if (accept(s)) swap(i, j, s);
        }
      }
      if (energy < bestEnergy) { bestEnergy = energy; bestX = x.slice(); }
    }
    for (let improved = true; improved;) {
      improved = false;
      for (let i = 0; i < n; i++) {
        const d = delta(i);
        if (d < 0) { flip(i, d); improved = true; }
        for (let j = i + 1; j < n; j++)
          if (x[i] !== x[j]) {
            const s = swapDelta(i, j);
            if (s < 0) { swap(i, j, s); improved = true; }
          }
      }
    }
    if (energy < bestEnergy) { bestEnergy = energy; bestX = x.slice(); }
  }
  return { bits: bestX.reduce((acc, b, i) => (b ? acc | (1n << BigInt(i)) : acc), 0n), energy: bestEnergy };
}

/**
 * TSP-specific local search: 2-opt and city moves on whole tours, then encoded as bits. The
 * one-hot penalties make a generic bit-flip search weak on larger TSPs.
 */
export function solveTsp(problem: Tsp, { restarts = 200, seed = 1 } = {}): Solution & { tour: number[] } {
  const { cities: k, dist, q, n } = problem;
  const random = rng(seed);
  let best = { tour: [] as number[], length: Infinity };
  for (let r = 0; r < restarts; r++) {
    let tour = Array.from({ length: k }, (_, i) => i);
    for (let i = k - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [tour[i], tour[j]] = [tour[j], tour[i]];
    }
    let length = tourLength(tour, dist);
    for (let improved = true; improved;) {
      improved = false;
      for (let i = 0; i < k; i++)
        for (let j = 0; j < k; j++) {
          if (i === j) continue;
          const rest = tour.filter((_, t) => t !== i);
          const moved = [...rest.slice(0, j), tour[i], ...rest.slice(j)];
          const reversed = i < j ? [...tour.slice(0, i), ...tour.slice(i, j + 1).reverse(), ...tour.slice(j + 1)] : moved;
          for (const next of [moved, reversed]) {
            const l = tourLength(next, dist);
            if (l < length) { tour = next; length = l; improved = true; }
          }
        }
    }
    if (length < best.length) best = { tour, length };
  }
  const bits = best.tour.reduce((acc, c, t) => acc | (1n << BigInt(c * k + t)), 0n);
  return { bits, energy: Number(energyOf(q.map(BigInt), n, bits)), tour: best.tour };
}

export const randomPoints = (k: number, random: () => number): Point[] =>
  Array.from({ length: k }, () => [Math.round(random() * 1000) / 100, Math.round(random() * 1000) / 100] as const);
