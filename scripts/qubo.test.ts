import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTsp } from "./check-tsp.ts";
import { CITIES, anneal, bruteForce, decodeTour, energyOf, rng, type Point } from "./qubo.ts";

const randomPoints = (k: number, random: () => number): Point[] =>
  Array.from({ length: k }, () => [random() * 10, random() * 10] as const);

for (const k of [3, 4, 6])
  test(`${k} cities: lowest energy decodes to a valid shortest tour`, () => checkTsp(CITIES.slice(0, k)));

test("random city sets decode to shortest tours", () => {
  const random = rng(7);
  for (const k of [3, 4]) for (let i = 0; i < 20; i++) checkTsp(randomPoints(k, random));
  for (let i = 0; i < 5; i++) checkTsp(randomPoints(6, random));
});

test("brute force matches a naive scan, and annealing matches brute force", () => {
  const random = rng(11);
  for (let r = 0; r < 20; r++) {
    const n = 8;
    const q = Array.from({ length: 36 }, () => Math.floor(random() * 201) - 100);
    const big = q.map(BigInt);
    let naive = 0n;
    for (let b = 0n; b < 1n << BigInt(n); b++) {
      const e = energyOf(big, n, b);
      if (e < naive) naive = e;
    }
    const exact = bruteForce({ n, q });
    assert.equal(BigInt(exact.energy), naive);
    assert.equal(energyOf(big, n, exact.bits), naive);
    assert.equal(anneal({ n, q }).energy, exact.energy);
  }
});

test("decodeTour rejects invalid assignments", () => {
  assert.equal(decodeTour(0n, 3), null);
  assert.equal(decodeTour(0b111n, 3), null); // city 0 at every step
  assert.equal(decodeTour(0b111_111_111n, 3), null);
  assert.deepEqual(decodeTour(0b100_010_001n, 3), [0, 1, 2]);
});
