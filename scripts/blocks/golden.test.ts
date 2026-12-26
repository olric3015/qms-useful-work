// Checks known energies of real blocks. Downloads about 4 MB per block on the first run.
import assert from "node:assert/strict";
import { test } from "node:test";
import { energyOf } from "../../shared/block-qubo.ts";
import { loadBlock } from "./cache.ts";

for (const [block, expected] of [
  [223800, -44860625292409432104n], [1000, -41864634270304085118n], [120000, -49412488195484521596n],
] as const)
  test(`block ${block}`, async () => {
    const { instance, solution, objective } = await loadBlock(block);
    assert.equal(energyOf(instance, solution), expected);
    assert.equal(objective, expected);
  });
