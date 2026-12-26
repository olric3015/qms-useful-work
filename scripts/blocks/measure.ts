// Measures how much tabu search improves miners' solutions. Reads only; sends no transactions.
// Writes research/miner-gap.json and research/miner-gap.md.
import { mkdirSync, writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { root, run } from "../chain.ts";
import { energyOf, improvementPercent, improvingFlips } from "../../shared/block-qubo.ts";
import { tabuSearch } from "../../shared/tabu.ts";
import { latestBlock, loadBlock } from "./cache.ts";

const FIRST = 1000;
const COUNT = 20;
const SECONDS = 30;
const SEED = 1;
const WORKERS = 4;

async function measure(block: number) {
  const { instance, solution, objective } = await loadBlock(block);
  if (energyOf(instance, solution) !== objective) throw new Error(`block ${block}: the miner's energy does not match objective_value`);
  const { energy, bits, moves } = tabuSearch(instance, { seconds: SECONDS, start: solution, seed: SEED });
  if (energyOf(instance, bits) !== energy) throw new Error(`block ${block}: energy mismatch`);
  return {
    block, minerEnergy: String(objective), improvingFlips: improvingFlips(instance, solution),
    energy: String(energy), improvementPercent: improvementPercent(objective, energy), moves, bits,
  };
}
type Row = Awaited<ReturnType<typeof measure>>;

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};

async function main() {
  const latest = await latestBlock();
  const last = latest - 100;
  const queue = Array.from({ length: COUNT }, (_, k) => FIRST + Math.round((k * (last - FIRST)) / (COUNT - 1)));
  const rows: Row[] = [];
  await Promise.all(Array.from({ length: WORKERS }, () => new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url));
    const next = () => { const block = queue.shift(); if (block === undefined) { void worker.terminate(); resolve(); } else worker.postMessage(block); };
    worker.on("error", reject);
    worker.on("message", (row: Row) => {
      rows.push(row);
      console.log(`block ${row.block}: ${row.improvingFlips} improving flips, ${row.improvementPercent.toFixed(4)}% lower`);
      next();
    });
    next();
  })));
  rows.sort((a, b) => a.block - b.block);

  const stats = (pick: (r: Row) => number) => { const v = rows.map(pick); return { median: median(v), min: Math.min(...v), max: Math.max(...v) }; };
  const summary = { improvingFlips: stats((r) => r.improvingFlips), improvementPercent: stats((r) => r.improvementPercent) };
  const method = { latestBlock: latest, seconds: SECONDS, seed: SEED, parallelSearches: WORKERS, start: "miner solution" };
  mkdirSync(root("research"), { recursive: true });
  writeFileSync(root("research/miner-gap.json"), JSON.stringify({ measuredAt: new Date().toISOString(), method, summary, rows }, null, 2) + "\n");

  const { improvingFlips: f, improvementPercent: p } = summary;
  writeFileSync(root("research/miner-gap.md"), `# Miner solutions compared with ${SECONDS} s of tabu search

${COUNT} blocks of QMS testnet, evenly spread from block ${FIRST} to ${last} (latest block ${latest} minus 100),
measured on ${new Date().toISOString().slice(0, 10)}. Each block's QUBO has 1024 variables, and lower energy is better.

- **Improving flips**: single-bit flips, out of 1024, that lower the energy of the miner's solution.
- **Our energy**: the best energy after ${SECONDS} s of tabu search on one CPU thread, started from the miner's
  solution (seed ${SEED}, ${WORKERS} searches in parallel on one computer). It is not proven to be optimal.
- **Improvement**: (miner energy - our energy) / |miner energy|.

Every miner energy was recomputed from the matrix and equals the published \`objective_value\`.

| Block | Miner energy | Improving flips | Our energy | Improvement |
|---:|---:|---:|---:|---:|
${rows.map((r) => `| ${r.block} | ${r.minerEnergy} | ${r.improvingFlips} | ${r.energy} | ${r.improvementPercent.toFixed(4)}% |`).join("\n")}

| | Median | Min | Max |
|---|---:|---:|---:|
| Improving flips | ${f.median} | ${f.min} | ${f.max} |
| Improvement | ${p.median.toFixed(4)}% | ${p.min.toFixed(4)}% | ${p.max.toFixed(4)}% |

Search moves per block: ${Math.min(...rows.map((r) => r.moves))} to ${Math.max(...rows.map((r) => r.moves))}. The solutions found are in
[miner-gap.json](miner-gap.json). Repeat with \`npm run qubo:measure\`; results may vary, because the
search is limited by time.
`);
  console.log(JSON.stringify(summary, null, 2));
}

if (isMainThread) run(main);
else parentPort!.on("message", async (block: number) => parentPort!.postMessage(await measure(block)));
