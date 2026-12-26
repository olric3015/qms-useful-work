// Separate file: the exact search over 2^25 states is slow, and node runs test files in parallel.
import { test } from "node:test";
import { checkTsp } from "./check-tsp.ts";
import { CITIES } from "./qubo.ts";

test("5 cities: lowest energy decodes to a valid shortest tour", () => checkTsp(CITIES.slice(0, 5)));
