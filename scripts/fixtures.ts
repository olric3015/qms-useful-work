// Writes random QUBOs scored by the off-chain helper. The Solidity tests check
// that the contract computes the same energies.
import { writeFileSync } from "node:fs";
import { energyOf, rng } from "./qubo.ts";

const random = rng(19480);
const below = (max: number) => Math.floor(random() * max);

const cases = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 16, 25, 36].flatMap((n) =>
  [10, 1_000_000].map((range) => {
    const q = Array.from({ length: (n * (n + 1)) / 2 }, () => BigInt(below(2 * range + 1) - range));
    const all = (1n << BigInt(n)) - 1n;
    const picks = Array.from({ length: 6 }, () => BigInt(below(2 ** 26)) * BigInt(below(2 ** 26)) & all);
    const bits = [0n, all, ...picks];
    return {
      n,
      q: q.map(String),
      bits: bits.map(String),
      energies: bits.map((b) => String(energyOf(q, n, b))),
    };
  }));

writeFileSync(
  new URL("../test/fixtures/qubos.json", import.meta.url),
  JSON.stringify({ count: cases.length, cases }) + "\n",
);
console.log(`wrote ${cases.length} QUBOs, ${cases.length * 8} scored bit vectors`);
