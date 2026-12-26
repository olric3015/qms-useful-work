// Offline tests of the shared module.
import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { encodeAbiParameters, keccak256, pad, toBytes, toHex } from "viem";
import { rng } from "../qubo.ts";
import {
  SIZE, at, energyOf, fastEnergy, flipDeltas, improvingFlips, packBits, parseInfo, parseInstance, parseMatrix, unpackBits,
  type BlockQubo, type Instance,
} from "../../shared/block-qubo.ts";
import { MAX_VECTORS, SUBMITTED_TOPIC, decodeClaim, fetchClaims, leaderboard, rankBlock, type Claim, type ExplorerLog } from "../../shared/leaderboard.ts";
import { tabuSearch } from "../../shared/tabu.ts";

const random = rng(7);
const randomBits = (n: number) => Array.from({ length: n }, () => (random() < 0.5 ? "0" : "1")).join("");
const randomValue = () => BigInt(Math.floor((random() * 2 - 1) * 6e15));
const randomInstance = (n: number): Instance => ({ n, values: BigInt64Array.from({ length: (n * (n + 1)) / 2 }, randomValue) });
const header = "%%MatrixMarket matrix array integer symmetric\n% note\n";

/** Straight from the definition, over the full matrix. */
function naive({ n, values }: Instance, bits: string) {
  let e = 0n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) if (bits[i] === "1" && bits[j] === "1") e += values[at(n, Math.max(i, j), Math.min(i, j))];
  return e;
}

test("the matrix is read column by column from the lower triangle", async () => {
  // Columns: (1 2 3), (4 5), (6)
  const { values, n } = await parseInstance(new Uint8Array(gzipSync(`${header}3 3\n1\n2\n3\n4\n5\n6\n`)), 3);
  assert.equal(energyOf({ n, values }, "111"), 1n + 4n + 6n + 2n * (2n + 3n + 5n));
  assert.equal(energyOf({ n, values }, "011"), 4n + 6n + 2n * 5n);
});

test("wrong sizes and counts are refused", () => {
  assert.throws(() => parseMatrix(`${header}2 2\n1\n2\n`, 2), /has 2 values, expected 3/);
  assert.throws(() => parseMatrix(`${header}2 2\n1\n2\n3\n4\n`, 2), /has 4 values, expected 3/);
  assert.throws(() => parseMatrix(`${header}3 3\n1\n`, 2), /matrix size/);
  assert.throws(() => parseMatrix(`${header}2 2\n1\n2.5\n3\n`, 2), /not an integer/);
  const info = { block_number: 5, problem_size: SIZE, solution: "0".repeat(SIZE), objective_value: "-1" };
  assert.equal(parseInfo(info, 5).objective, -1n);
  assert.throws(() => parseInfo({ ...info, problem_size: 512 }, 5), /problem_size is 512/);
  assert.throws(() => parseInfo({ ...info, solution: "01" }, 5), /expected 1024 bits/);
  assert.throws(() => parseInfo(info, 6), /for block 5/);
});

test("energies and flip deltas match the definition", () => {
  for (const n of [2, 7, 40]) {
    const instance = randomInstance(n);
    const bits = randomBits(n);
    const energy = energyOf(instance, bits);
    assert.equal(energy, naive(instance, bits));
    const deltas = flipDeltas(instance, bits);
    for (let i = 0; i < n; i++)
      assert.equal(deltas[i], naive(instance, bits.slice(0, i) + (bits[i] === "1" ? "0" : "1") + bits.slice(i + 1)) - energy);
    assert.equal(improvingFlips(instance, bits), deltas.filter((d) => d < 0n).length);
  }
});

test("packing round-trips and follows the bit order", () => {
  for (let k = 0; k < 20; k++) { const bits = randomBits(SIZE); assert.equal(unpackBits(packBits(bits)), bits); }
  const one = (i: number) => "0".repeat(i) + "1" + "0".repeat(SIZE - 1 - i);
  assert.deepEqual(packBits(one(0)), [1n, 0n, 0n, 0n]);
  assert.deepEqual(packBits(one(256 + 3)), [0n, 8n, 0n, 0n]);
  assert.deepEqual(packBits(one(1023)), [0n, 0n, 0n, 1n << 255n]);
});

test("tabu search finds the optimum of small problems", () => {
  for (let k = 0; k < 4; k++) {
    const instance = randomInstance(14);
    let best = 0n;
    for (let v = 0; v < 2 ** 14; v++) { const e = energyOf(instance, v.toString(2).padStart(14, "0")); if (e < best) best = e; }
    const result = tabuSearch(instance, { seconds: 0.3, seed: k });
    assert.equal(result.energy, best);
    assert.equal(energyOf(instance, result.bits), best);
  }
});

const log = (block: number, solver: string, bits: string, energy: bigint, blockNumber = 1, index = 0): ExplorerLog => ({
  topics: [SUBMITTED_TOPIC, pad(toHex(block)), pad(solver as `0x${string}`), null],
  data: encodeAbiParameters([{ type: "uint256[4]" }, { type: "int256" }], [packBits(bits), energy]),
  block_number: blockNumber, index, transaction_hash: "0x01",
});
const alice = `0x${"a1".repeat(20)}`;

test("events are decoded", () => {
  assert.equal(SUBMITTED_TOPIC, keccak256(toBytes("Submitted(uint64,address,uint256[4],int256)")));
  const bits = randomBits(SIZE);
  assert.deepEqual(decodeClaim(log(223800, alice, bits, -44860625292409432104n, 9, 3)),
    { qmsBlock: 223800, solver: alice, bits, claimedEnergy: -44860625292409432104n, blockNumber: 9, logIndex: 3, txHash: "0x01" });
  assert.equal(decodeClaim({ ...log(1, alice, bits, 0n), topics: [`0x${"00".repeat(32)}`, null, null, null] }), null);
  assert.equal(decodeClaim({ ...log(1, alice, bits, 0n), data: "0x" }), null);
});

const instance = randomInstance(SIZE);
const solution = randomBits(SIZE);
const qubo: BlockQubo = { block: 5, solution, objective: energyOf(instance, solution), instance };
const [a, b] = [randomBits(SIZE), randomBits(SIZE)].sort((x, y) => (energyOf(instance, x) < energyOf(instance, y) ? -1 : 1));
const [ea, eb] = [energyOf(instance, a), energyOf(instance, b)]; // ea < eb
const claim = (bits: string, energy: bigint, blockNumber: number, logIndex = 0) => decodeClaim(log(5, alice, bits, energy, blockNumber, logIndex))!;
const position = (c: Claim | null) => c && [c.blockNumber, c.logIndex];

test("float64 energies stay within the margin", () => {
  const { energy, margin } = fastEnergy(instance);
  for (let k = 0; k < 20; k++) {
    const bits = randomBits(SIZE);
    const error = BigInt(energy(bits)) - energyOf(instance, bits);
    assert.ok((error < 0n ? -error : error) <= BigInt(Math.floor(margin)));
  }
  assert.ok(margin < 1e11, "the margin is tiny next to typical differences of 1e15");
});

test("30 fake low claims do not hide a real one", () => {
  const low = -(10n ** 21n);
  const distinct = Array.from({ length: 30 }, (_, k) => claim(randomBits(SIZE), low - BigInt(k), 1, k));
  const entry = rankBlock(qubo, [...distinct, claim(a, ea, 2)]);
  assert.deepEqual([entry.best!.bits, entry.best!.claimedEnergy], [a, ea]);
  assert.deepEqual([entry.claims, entry.vectors, entry.ignored], [31, 31, 0]);
  // Also when the fakes copy the real solution's own bits.
  const copies = Array.from({ length: 30 }, (_, k) => claim(a, low - BigInt(k), 1, k));
  assert.deepEqual(position(rankBlock(qubo, [...copies, claim(a, ea, 2)]).best), [2, 0]);
});

test("ranking: exact energy required, ties go to the earliest", async () => {
  const entry = rankBlock(qubo, [claim(b, eb, 1), claim(a, ea, 12, 0), claim(a, ea, 11, 7), claim(a, ea, 11, 2)]);
  assert.deepEqual(position(entry.best), [11, 2]);
  assert.deepEqual([entry.claims, entry.vectors, entry.minerEnergy], [4, 2, qubo.objective]);
  // The better solution has a wrong energy, so the other one wins.
  const wrong = rankBlock(qubo, [claim(a, ea + 1n, 1), claim(b, eb, 2)]);
  assert.deepEqual([wrong.best!.bits, wrong.rejected], [b, 1]);
  assert.equal(rankBlock(qubo, [claim(a, ea + 1n, 2)]).best, null);

  const loaded: number[] = [];
  const all: Claim[] = [{ ...claim(b, eb, 1), qmsBlock: 9 }, claim(a, ea, 1)];
  const entries = await leaderboard(all, async (block) => { loaded.push(block); return { ...qubo, block }; });
  assert.deepEqual(loaded, [5, 9]);
  assert.deepEqual(entries.map((e) => e.best!.claimedEnergy), [ea, eb]);
});

test("different solutions that float64 cannot tell apart are ordered exactly", () => {
  // Bit 0 adds 1 and bit 1 adds nothing, on top of about 1e18 from bit 2.
  const values = new BigInt64Array(instance.values.length);
  values[at(SIZE, 0, 0)] = 1n;
  values[at(SIZE, 2, 2)] = -(10n ** 18n);
  const flat: BlockQubo = { ...qubo, instance: { n: SIZE, values } };
  const bits = (start: string) => start.padEnd(SIZE, "0");
  const e = -(10n ** 18n);
  const entry = rankBlock(flat, [claim(bits("101"), e + 1n, 1), claim(bits("011"), e, 3), claim(bits("001"), e, 2)]);
  assert.deepEqual([position(entry.best), entry.best!.claimedEnergy], [[2, 0], e]);
});

test("only the first 2000 distinct solutions of a block are scored", () => {
  const bits = (k: number) => k.toString(2).padStart(SIZE, "0");
  const fakes = Array.from({ length: MAX_VECTORS }, (_, k) => claim(bits(k), 7n, 1, k));
  const inside = rankBlock(qubo, [...fakes.slice(1), claim(a, ea, 2)]);
  assert.deepEqual([inside.best!.bits, inside.ignored], [a, 0]);
  const outside = rankBlock(qubo, [...fakes, claim(a, ea, 2)]);
  assert.deepEqual([outside.best, outside.ignored], [null, 1]);
});

test("claims are read from every explorer page", async (t) => {
  const bits = randomBits(SIZE);
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    urls.push(url);
    return Response.json(urls.length === 1
      ? { items: [log(5, alice, bits, 1n, 8, 0), log(5, alice, bits, 2n, 7, 1)], next_page_params: { block_number: 7, index: 1, items_count: 50 } }
      : { items: [log(5, alice, bits, 2n, 7, 1), log(5, alice, bits, 3n, 6, 0)], next_page_params: null });
  });
  const claims = await fetchClaims("0xabc", "http://explorer");
  assert.deepEqual(claims.map((c) => c.claimedEnergy), [1n, 2n, 3n]);
  assert.deepEqual(urls, ["http://explorer/api/v2/addresses/0xabc/logs", "http://explorer/api/v2/addresses/0xabc/logs?block_number=7&index=1&items_count=50"]);
});
