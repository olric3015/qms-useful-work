// Writes packed QUBOs with bit vectors scored by the off-chain helper, for the Foundry tests.
import { writeFileSync } from "node:fs";
import {
  KIND, energyOf, localSearch, maxCut, pack, pad, portfolio, randomGraph, randomMarket, randomPoints, rng, solveTsp, tsp,
  type Qubo,
} from "./qubo.ts";

const random = rng(19480);
const randomBits = (n: number) => {
  let bits = 0n;
  for (let i = 0; i < n; i++) if (random() < 0.5) bits |= 1n << BigInt(i);
  return bits;
};
const entry = (name: string, kind: number, qubo: Qubo, extra: bigint[] = []) => {
  const { n } = qubo;
  const q = qubo.q.map(BigInt);
  const bits = [0n, (1n << BigInt(n)) - 1n, 1n << BigInt(n - 1), randomBits(n), randomBits(n), ...extra];
  return { name, kind, n, packedQ: pack(qubo), bits: bits.map(String), energies: bits.map((b) => String(energyOf(q, n, b))) };
};
const randomQubo = (n: number, range: number): Qubo =>
  ({ n, q: Array.from({ length: (n * (n + 1)) / 2 }, () => Math.floor(random() * (2 * range + 1)) - range) });

const cases = [2, 3, 5, 9, 36, 64, 100, 110, 111, 128, 172].flatMap((n) =>
  [9, 2 ** 31 - 1].map((range) => entry(`random n=${n} range=${range}`, KIND.maxCut, randomQubo(n, range))));
cases.push(entry("all int32 min n=128", KIND.maxCut, { n: 128, q: new Array(8256).fill(-(2 ** 31)) }));

const six = tsp(randomPoints(6, random));
cases.push(entry("tsp 6 cities", KIND.tsp, six, [solveTsp(six).bits]));
const eleven = tsp(randomPoints(11, random));
cases.push(entry("tsp 11 cities, padded to 128", KIND.tsp, pad(eleven, 128), [solveTsp(eleven).bits]));
const cut = maxCut(randomGraph(128, 0.3, 100, random));
cases.push(entry("max-cut n=128", KIND.maxCut, cut, [localSearch(cut, { restarts: 1 }).bits]));
const market = randomMarket(100, random);
const assets = portfolio(market.returns, market.cov, 12);
cases.push(entry("portfolio 12 of 100", KIND.portfolio, assets, [localSearch(assets, { restarts: 1 }).bits]));

writeFileSync(new URL("../../v2/test/fixtures/qubos.json", import.meta.url), JSON.stringify({ count: cases.length, cases }) + "\n");
console.log(`wrote ${cases.length} QUBOs, ${cases.reduce((s, c) => s + c.bits.length, 0)} scored bit vectors`);
