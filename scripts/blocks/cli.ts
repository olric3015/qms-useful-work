// Tools for the QUBOs of real QMS blocks. Reads only; sends no transactions.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { root, run } from "../chain.ts";
import { checkBits, energyOf, improvementPercent, improvingFlips, packBits, SIZE } from "../../shared/block-qubo.ts";
import { fetchClaims, leaderboard } from "../../shared/leaderboard.ts";
import { tabuSearch } from "../../shared/tabu.ts";
import { loadBlock } from "./cache.ts";

const USAGE = `usage:
  npm run qubo -- verify <block> [bitsFile]
  npm run qubo -- solve <block> --seconds S [--from-miner] [--seed N]
  npm run qubo -- gap <block>
  npm run qubo -- pack <bitsFile>
  npm run qubo -- leaderboard <boardAddress>`;

const readBits = (path: string) => checkBits(readFileSync(path, "utf8").trim());

run(async () => {
  const { positionals: [command, target, file], values: options } = parseArgs({
    allowPositionals: true,
    options: { seconds: { type: "string" }, seed: { type: "string", default: "1" }, "from-miner": { type: "boolean", default: false } },
  });
  if (!command || !target) throw new Error(USAGE);
  if (command === "pack") return void packBits(readBits(target)).forEach((w) => console.log(`0x${w.toString(16).padStart(64, "0")}`));
  if (command === "leaderboard") {
    for (const { qmsBlock, minerEnergy, best, claims, vectors, ignored, rejected } of await leaderboard(await fetchClaims(target), loadBlock))
      console.log(`block ${qmsBlock}: miner ${minerEnergy}, best ${best ? `${best.claimedEnergy} by ${best.solver}` : "none valid"} (${claims} claims, ${vectors} solutions, ${rejected} rejected, ${ignored} over the limit)`);
    return;
  }
  if (!["verify", "solve", "gap"].includes(command) || !/^\d+$/.test(target)) throw new Error(USAGE);

  const seconds = Number(options.seconds);
  const seed = Number(options.seed);
  if (command === "solve" && (!(seconds > 0) || !Number.isInteger(seed))) throw new Error(USAGE);
  const { block, instance, solution, objective } = await loadBlock(Number(target));

  if (command === "verify") {
    const energy = energyOf(instance, file ? readBits(file) : solution);
    console.log(`energy          ${energy}\nobjective_value ${objective}`);
    if (energy === objective) console.log("equal");
    else if (file) console.log(`${energy < objective ? "lower (better)" : "higher (worse)"} than the miner by ${energy < objective ? objective - energy : energy - objective}`);
    else throw new Error("the miner's energy does not match objective_value");
  } else if (command === "gap") {
    console.log(`${improvingFlips(instance, solution)} of ${SIZE} single flips improve the miner's solution`);
  } else {
    const result = tabuSearch(instance, { seconds, seed, start: options["from-miner"] ? solution : undefined });
    console.log(`miner  ${objective}\nstart  ${result.startEnergy}\nfound  ${result.energy} (${improvementPercent(objective, result.energy).toFixed(4)}% vs miner, ${result.moves} moves)`);
    const path = root(`solutions/${block}.txt`);
    if (existsSync(path) && energyOf(instance, readBits(path)) <= result.energy) return console.log(`kept ${path}: it is at least as good`);
    mkdirSync(root("solutions"), { recursive: true });
    writeFileSync(path, result.bits + "\n");
    console.log(`saved ${path}`);
  }
});
