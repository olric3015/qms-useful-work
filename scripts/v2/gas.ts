// V2 gas table: full transaction gas, calldata included, from receipts on a local anvil node.
import { keccak256 } from "viem";
import { run } from "../chain.ts";
import { TX_GAS_CAP, artifactV2, commitHash } from "./flow.ts";
import { mined, withAnvil } from "./local.ts";
import { KIND, pack, pad, randomPoints, rng, solveTsp, tsp } from "./qubo.ts";

run(() => withAnvil(18562, [], async (node) => {
  const { abi, bytecode } = artifactV2();
  const [client, ...solvers] = await node.getAddresses();
  const deployed = await mined(node, await node.deployContract({ abi, bytecode, account: client }));
  const address = deployed.contractAddress!;
  const send = async (account: `0x${string}`, functionName: string, args: unknown[], value = 0n) =>
    (await mined(node, await node.writeContract({ address, abi, account, functionName, args, value, gas: TX_GAS_CAP }))).gasUsed;
  const read = (functionName: string, args: unknown[]) => node.readContract({ address, abi, functionName, args });
  const bond = 10n ** 14n;
  const salt = keccak256("0x01");
  const post = async (n: number, packed: string, kind: number) => {
    const now = (await node.getBlock()).timestamp;
    const jobId = await read("jobCount", []) as bigint;
    const gas = await send(client, "postJob", [packed, n, now + 1000n, now + 2000n, bond, kind, "0x"], 10n ** 15n);
    return { gas, jobId, commitDeadline: now + 1000n, revealDeadline: now + 2000n };
  };
  await post(2, `0x${"01".repeat(12)}`, 0); // makes jobCount nonzero, so all rows are comparable

  console.log(`deployment: ${deployed.gasUsed.toLocaleString("en-US")} gas\n`);
  console.log("| n | packedQ bytes | postJob | commit | reveal, TSP tour | reveal, all bits 1 | finalize | withdraw |");
  console.log("|---:|---:|---:|---:|---:|---:|---:|---:|");
  const maxN = Number(await read("MAX_N", []));
  for (const n of [...new Set([36, 64, 100, 128, maxN])]) {
    const k = Math.floor(Math.sqrt(n));
    const problem = tsp(randomPoints(k, rng(n)));
    const { bits, energy } = solveTsp(problem);
    const packed = pack(pad(problem, n));
    const all = (1n << BigInt(n)) - 1n;
    // Two jobs, one per solution, each revealed by a fresh account that then becomes the best.
    const measure = async (solver: `0x${string}`, x: bigint) => {
      const job = await post(n, packed, KIND.tsp);
      const commit = await send(solver, "commit", [job.jobId, commitHash(job.jobId, x, salt, solver)], bond);
      await node.setNextBlockTimestamp({ timestamp: job.commitDeadline });
      const reveal = await send(solver, "reveal", [job.jobId, x, salt]);
      await node.setNextBlockTimestamp({ timestamp: job.revealDeadline });
      const finalize = await send(client, "finalize", [job.jobId]);
      const withdraw = await send(solver, "withdraw", []);
      return { ...job, commit, reveal, finalize, withdraw };
    };
    const best = await measure(solvers.shift()!, bits);
    if (await read("energyOf", [best.jobId, bits]) !== BigInt(energy)) throw new Error(`energy mismatch at n=${n}`);
    const worst = await measure(solvers.shift()!, all);
    const cells = [best.gas, best.commit, best.reveal, worst.reveal, best.finalize, best.withdraw].map((g) => g.toLocaleString("en-US"));
    console.log(`| ${n} (${k} cities${k * k < n ? ", padded" : ""}) | ${(packed.length - 2) / 2} | ${cells.join(" | ")} |`);
  }
}));
