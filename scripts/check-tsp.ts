import assert from "node:assert/strict";
import { decodeTour, energyOf, shortestTour, solve, tourLength, tspToQubo, type Point } from "./qubo.ts";

/** The lowest-energy bits must decode to a valid tour of the independently computed shortest length. */
export function checkTsp(points: readonly Point[]) {
  const tsp = tspToQubo(points);
  const { bits, energy } = solve(tsp);
  const tour = decodeTour(bits, tsp.cities);
  assert.ok(tour, "best bit vector is not a valid tour");
  assert.equal(energyOf(tsp.q.map(BigInt), tsp.n, bits), BigInt(energy));
  assert.equal(energy + tsp.offset, tourLength(tour, tsp.dist));
  assert.equal(tourLength(tour, tsp.dist), shortestTour(tsp.dist).length);
}
