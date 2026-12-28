import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { stringToHex, toEventSelector, toFunctionSelector, type AbiEvent, type AbiFunction } from "viem";
import { ADDRESS, bestKnownAbi, boardAbi } from "../src/lib/chain.ts";
import { shortEnergy } from "../src/lib/format.ts";
import { parseCities } from "../src/lib/jobs.ts";
import { createSecret, parseSecret } from "../src/lib/secrets.ts";

const json = (path: string) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8"));

for (const [name, abi, file, address] of [
  ["V2", boardAbi, "deployments/qms-testnet-v2.json", ADDRESS.v2],
  ["BestKnownBoard", bestKnownAbi, "deployments/qms-testnet-bestknown.json", ADDRESS.bestKnown],
] as const)
  test(`${name}: address and ABI match the deployment`, () => {
    const deployed = json(file);
    assert.equal(address, deployed.address.toLowerCase());
    const describe = (item: { type: string; name?: string; outputs?: unknown; stateMutability?: string }) =>
      item.type === "function" ? `${toFunctionSelector(item as AbiFunction)} ${item.stateMutability}`
        : item.type === "event" ? `${toEventSelector(item as AbiEvent)} ${(item as AbiEvent).inputs.map((i) => !!i.indexed)}` : `${item.type} ${item.name}`;
    const known = new Set(deployed.abi.map(describe));
    for (const item of abi) assert.ok(known.has(describe(item)), `${item.type} ${item.name}`);
  });

test("a backup file is accepted only for its own job, account and commitment", () => {
  const account = "0xE62a558366366B0F447f3fdFBd20de67E04EE129";
  const secret = createSecret(7n, 12345n, account);
  const text = JSON.stringify(secret);
  assert.equal(parseSecret(text, 7n, account, secret.hash).salt, secret.salt);
  assert.throws(() => parseSecret(text, 8n, account, secret.hash), /job 7/);
  assert.throws(() => parseSecret(text, 7n, ADDRESS.v1, secret.hash), /another account/);
  assert.throws(() => parseSecret(JSON.stringify({ ...secret, bits: "1" }), 7n, account, secret.hash), /does not match/);
  assert.throws(() => parseSecret("hello", 7n, account, secret.hash), /not a backup file/);
  assert.notEqual(createSecret(7n, 12345n, account).salt, secret.salt);
});

test("only large energies are shortened", () => {
  assert.equal(shortEnergy(-46087629175995698826n), "−4.61e19");
  assert.equal(shortEnergy("-999999999999"), "−999999999999");
  assert.equal(shortEnergy(-65553n), "−65553");
  assert.equal(shortEnergy(0n), "0");
});

test("city coordinates from strangers are checked", () => {
  const cities = [[0, 0], [1, 2], [3, 1]];
  const meta = (value: unknown) => stringToHex(JSON.stringify(value));
  assert.deepEqual(parseCities(meta({ cities }), 9), cities);
  assert.equal(parseCities(meta({ cities }), 8), null);
  assert.equal(parseCities(meta({ cities: [[0, "x"], [1, 2], [3, 1]] }), 9), null);
  assert.equal(parseCities("0xff00", 9), null);
  assert.equal(parseCities(meta(null), 9), null);
});
