import assert from "node:assert/strict";
import { test } from "node:test";
import { bruteForce, shortestTour } from "../qubo.ts";
import {
  chosen, decodeTour, energyOf, fitInt32, index, localSearch, maxCut, pack, pad, portfolio, randomGraph,
  randomMarket, randomPoints, rng, solveTsp, tourLength, tsp, unpack,
} from "./qubo.ts";

const exact = (p: { n: number; q: number[] }, bits: bigint) => Number(energyOf(p.q.map(BigInt), p.n, bits));

test("tsp: search finds the shortest tour, checked against every permutation", () => {
  const random = rng(3);
  for (const k of [3, 4, 5, 6, 7, 8, 9]) {
    const p = tsp(randomPoints(k, random));
    const s = solveTsp(p);
    assert.deepEqual(decodeTour(s.bits, k), s.tour);
    assert.equal(tourLength(s.tour, p.dist), shortestTour(p.dist).length);
    assert.equal(s.energy + p.offset, tourLength(s.tour, p.dist));
  }
});

test("tsp: generic bit search agrees for 6 cities, and padding keeps the energy", () => {
  const p = tsp(randomPoints(6, rng(5)));
  const s = solveTsp(p);
  assert.equal(localSearch(p).energy, s.energy);
  const padded = pad(p, 50);
  assert.equal(exact(padded, s.bits), s.energy);
});

test("maxCut: energy is minus the cut, and search matches brute force", () => {
  const random = rng(8);
  for (let r = 0; r < 5; r++) {
    const p = maxCut(randomGraph(14, 0.5, 20, random));
    const s = localSearch(p);
    let cut = 0;
    for (let i = 0; i < p.n; i++) for (let j = i + 1; j < p.n; j++)
      if (((s.bits >> BigInt(i)) ^ (s.bits >> BigInt(j))) & 1n) cut += p.weights[i][j];
    assert.equal(cut, -s.energy);
    assert.equal(s.energy, bruteForce(p).energy);
  }
});

test("portfolio: search matches brute force and picks exactly k assets", () => {
  const random = rng(9);
  for (const k of [0, 3, 7, 14]) {
    const { returns, cov } = randomMarket(14, random);
    const p = portfolio(returns, cov, k);
    const s = localSearch(p);
    assert.equal(s.energy, bruteForce(p).energy);
    assert.equal(chosen(s.bits, 14).length, k);
  }
});

test("search at n = 128 returns consistent, feasible solutions", () => {
  const random = rng(10);
  const cut = maxCut(randomGraph(128, 0.2, 50, random));
  const c = localSearch(cut, { restarts: 2 });
  assert.equal(exact(cut, c.bits), c.energy);
  // Any locally optimal cut has at least half of the total weight.
  const total = cut.weights.flat().reduce((a, b) => a + b, 0) / 2;
  assert.ok(-c.energy >= total / 2);

  const { returns, cov } = randomMarket(128, random);
  const p = portfolio(returns, cov, 20);
  const s = localSearch(p, { restarts: 2 });
  assert.equal(exact(p, s.bits), s.energy);
  assert.equal(chosen(s.bits, 128).length, 20);
  pack(cut); pack(p);
});

test("pack: big-endian int32, range checks and scaling", () => {
  assert.equal(pack({ n: 2, q: [1, -1, -(2 ** 31)] }), "0x00000001ffffffff80000000");
  assert.deepEqual(unpack("0x00000001ffffffff80000000", 2).q, [1, -1, -(2 ** 31)]);
  assert.throws(() => pack({ n: 2, q: [1, 2 ** 31, 0] }), /not an int32/);
  assert.throws(() => pack({ n: 2, q: [1, 0.5, 0] }), /not an int32/);
  assert.throws(() => pack({ n: 2, q: [1] }), /number of coefficients/);
  const fitted = fitInt32({ n: 2, q: [2 ** 40, -(2 ** 40), 2 ** 39] });
  assert.ok(fitted.scale < 1);
  assert.deepEqual(unpack(pack(fitted), 2).q, fitted.q);
  assert.equal(fitInt32({ n: 2, q: [5, -7, 0] }).scale, 1);
  assert.equal(index(128, 127, 127), (128 * 129) / 2 - 1);
});
