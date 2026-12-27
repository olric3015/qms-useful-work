// Tabu search with single flips, restarted from a perturbed best solution when it stalls.
// A heuristic: good solutions, no proof that they are optimal. It blocks its thread for the whole
// time limit, so call it from a Web Worker in a browser.
import { at, checkBits, energyOf, type Instance } from "./block-qubo.ts";

export interface SearchOptions {
  seconds: number;
  start?: string; // default: a random solution
  seed?: number;
  /** Called about 5 times a second. `gain` is how far the best energy so far is below the start (float64). */
  onProgress?: (elapsedMs: number, gain: number) => void;
}
export interface SearchResult { bits: string; energy: bigint; startEnergy: bigint; moves: number }

const RESYNC = 4096; // moves between exact recomputations of the local fields
const LOW = 2 ** 26;

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function tabuSearch(instance: Instance, { seconds, start, seed = 1, onProgress }: SearchOptions): SearchResult {
  const { n, values } = instance;
  const random = rng(seed);
  start = start === undefined ? Array.from({ length: n }, () => (random() < 0.5 ? "1" : "0")).join("") : checkBits(start, n);
  const startEnergy = energyOf(instance, start);

  // Each value is also split into high * 2^26 + low. Sums of the parts stay exact in float64.
  const twice = new Float64Array(n * n); // 2 * q[i][j], zero on the diagonal
  const high = new Float64Array(n * n);
  const low = new Float64Array(n * n);
  let largest = 0;
  for (let j = 0; j < n; j++)
    for (let i = j; i < n; i++) {
      const value = values[at(n, i, j)];
      const [a, b] = [i * n + j, j * n + i];
      high[a] = high[b] = Number(value >> 26n);
      low[a] = low[b] = Number(value & BigInt(LOW - 1));
      if (i !== j) twice[a] = twice[b] = 2 * Number(value);
      largest = Math.max(largest, Math.abs(Number(value)));
    }
  const margin = largest * 1e-9; // an "improvement" below this may be rounding noise

  const x = Uint8Array.from(start, Number);
  const delta = new Float64Array(n); // energy change of flipping each bit
  const sign = new Float64Array(n); // 1 if the bit is off, -1 if it is on
  const tabuUntil = new Float64Array(n);
  const sumHigh = new Float64Array(n);
  const sumLow = new Float64Array(n);
  let energy = 0; // relative to startEnergy, which keeps float64 precise
  let moves = 0;

  const resync = () => {
    sumHigh.fill(0);
    sumLow.fill(0);
    for (let i = 0; i < n; i++) {
      if (!x[i]) continue;
      const row = i * n;
      for (let j = 0; j < n; j++) {
        sumHigh[j] += high[row + j];
        sumLow[j] += low[row + j];
      }
    }
    let totalHigh = 0;
    let totalLow = 0;
    for (let i = 0; i < n; i++) {
      const d = i * n + i;
      sign[i] = x[i] ? -1 : 1;
      if (x[i]) { totalHigh += sumHigh[i]; totalLow += sumLow[i]; }
      // The diagonal counts once and all other entries twice.
      const h = x[i] ? 2 * sumHigh[i] - high[d] : 2 * sumHigh[i] + high[d];
      const l = x[i] ? 2 * sumLow[i] - low[d] : 2 * sumLow[i] + low[d];
      delta[i] = sign[i] * (h * LOW + l);
    }
    energy = Number(BigInt(totalHigh) * BigInt(LOW) + BigInt(totalLow) - startEnergy);
  };

  const flip = (i: number) => {
    const row = i * n;
    const s = sign[i];
    energy += delta[i];
    for (let j = 0; j < n; j++) delta[j] += twice[row + j] * s * sign[j];
    delta[i] = -delta[i];
    sign[i] = -s;
    x[i] ^= 1;
    if (++moves % RESYNC === 0) resync();
  };

  resync();
  let best = 0;
  const bestX = x.slice();
  let roundBest = 0; // best since the last perturbation
  let stalled = 0;
  const began = performance.now();
  let reported = began;
  for (let step = 0; ; step++) {
    if (step % 128 === 0) {
      const now = performance.now();
      if (now - began >= seconds * 1000) break;
      if (onProgress && now - reported >= 200) { reported = now; onProgress(now - began, -best); }
    }
    let pick = -1;
    let lowest = Infinity;
    const aspiration = best - energy - margin; // a tabu bit may flip if that gives a new best
    for (let j = 0; j < n; j++) {
      const d = delta[j];
      if (d < lowest && (tabuUntil[j] <= moves || d < aspiration)) { lowest = d; pick = j; }
    }
    if (pick >= 0) {
      flip(pick);
      tabuUntil[pick] = moves + n / 100 + Math.floor(random() * 10);
    } else moves++; // every bit is tabu, which only happens for small n

    if (energy < best - margin) { best = energy; bestX.set(x); }
    if (energy < roundBest - margin) { roundBest = energy; stalled = 0; } else stalled++;
    if (stalled > 20 * n) {
      x.set(bestX);
      resync();
      const count = Math.ceil(n / 100) + Math.floor(random() * (n / 8));
      for (let k = 0; k < count; k++) flip(Math.floor(random() * n));
      tabuUntil.fill(0);
      roundBest = energy;
      stalled = 0;
    }
  }

  const bits = bestX.join("");
  const exact = energyOf(instance, bits);
  return exact < startEnergy ? { bits, energy: exact, startEnergy, moves } : { bits: start, energy: startEnergy, startEnergy, moves };
}
