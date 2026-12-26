// Settles the job recorded by deploy.ts, once its deadline has passed.
import { readFileSync, writeFileSync } from "node:fs";
import type { Address } from "viem";
import { deploymentFile, artifact, connect, run } from "./chain.ts";

run(async () => {
  const { pub, wallet } = await connect(); // loads .env first
  const record = JSON.parse(readFileSync(deploymentFile(), "utf8"));
  const { timestamp } = await pub.getBlock();
  if (timestamp <= BigInt(record.deadline))
    throw new Error(`Too early: ${BigInt(record.deadline) - timestamp + 1n} seconds left.`);
  const hash = await wallet.writeContract({
    address: record.address as Address, abi: artifact().abi, functionName: "settle", args: [BigInt(record.jobId)],
  });
  console.log(`settle tx: ${hash}`);
  const { status } = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (status !== "success") throw new Error("settle transaction reverted");
  writeFileSync(deploymentFile(), JSON.stringify({ ...record, settleTx: hash }, null, 2) + "\n");
});
