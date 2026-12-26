// Writes bit strings with their packed words for BestKnownBoard's Foundry tests.
import { mkdirSync, writeFileSync } from "node:fs";
import { root } from "../chain.ts";
import { rng } from "../qubo.ts";
import { SIZE, packBits } from "../../shared/block-qubo.ts";

const random = rng(1024);
const only = (...set: number[]) => Array.from({ length: SIZE }, (_, i) => (set.includes(i) ? "1" : "0")).join("");
const cases = [
  "0".repeat(SIZE), "1".repeat(SIZE), ...[0, 1, 255, 256, 511, 512, 767, 768, 1023].map((i) => only(i)),
  ...Array.from({ length: 5 }, () => Array.from({ length: SIZE }, () => (random() < 0.5 ? "0" : "1")).join("")),
];
mkdirSync(root("bestknown/test/fixtures"), { recursive: true });
writeFileSync(root("bestknown/test/fixtures/bits.json"), JSON.stringify({
  count: cases.length,
  cases: cases.map((bits) => ({ bits, words: packBits(bits).map((w) => `0x${w.toString(16).padStart(64, "0")}`) })),
}) + "\n");
console.log(`wrote ${cases.length} packed bit strings`);
