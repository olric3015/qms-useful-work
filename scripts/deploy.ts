// Deploys UsefulWorkBoard, posts one 4-city job and submits the helper's solution.
import { mkdirSync, writeFileSync } from "node:fs";
import { formatEther, parseEther, parseEventLogs, type Hex } from "viem";
import { deploymentFile, artifact, connect, qms, retry, root, run } from "./chain.ts";
import { CITIES, decodeTour, solve, tourLength, tspToQubo } from "./qubo.ts";

const REWARD = parseEther(process.env.REWARD || "0.001");
const JOB_SECONDS = 600n;

run(async () => {
  const { abi, bytecode } = artifact();
  const { pub, wallet, account } = await connect();
  const balance = await pub.getBalance({ address: account.address });
  console.log(`account ${account.address}, balance ${formatEther(balance)} QMS`);
  if (balance <= REWARD) throw new Error("Balance is too low for the reward plus gas. Fund the account first.");

  const mined = async (label: string, hash: Hex) => {
    console.log(`${label} tx: ${hash}`);
    const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success") throw new Error(`${label} transaction reverted`);
    console.log(`  mined in block ${receipt.blockNumber}, gas ${receipt.gasUsed}`);
    return receipt;
  };

  const record: Record<string, unknown> = { chainId: qms.id };
  const save = () => {
    mkdirSync(root("deployments"), { recursive: true });
    writeFileSync(deploymentFile(), JSON.stringify(record, null, 2) + "\n");
  };

  const deployTx = await wallet.deployContract({ abi, bytecode });
  const address = (await mined("deploy", deployTx)).contractAddress!;
  console.log(`  UsefulWorkBoard at ${address}`);
  Object.assign(record, { address, deployTx });
  save();

  const tsp = tspToQubo(CITIES.slice(0, 4));
  const solution = solve(tsp);
  const tour = decodeTour(solution.bits, 4);
  if (!tour) throw new Error("solver did not return a valid tour");
  console.log(`tour ${tour.join(" -> ")}, length ${tourLength(tour, tsp.dist) / 100}, energy ${solution.energy}`);

  const deadline = (await pub.getBlock()).timestamp + JOB_SECONDS;
  const post = { address, abi, functionName: "postJob", args: [tsp.q.map(BigInt), tsp.n, deadline], value: REWARD } as const;
  // retry() wraps only the gas estimate, so a transaction is never sent twice.
  const postGas = await retry(() => pub.estimateContractGas({ ...post, account }));
  const postTx = await wallet.writeContract({ ...post, gas: (postGas * 12n) / 10n });
  const posted = await mined("postJob", postTx);
  const [event] = parseEventLogs({ abi, logs: posted.logs, eventName: "JobPosted" });
  const jobId = (event as unknown as { args: { jobId: bigint } }).args.jobId;
  Object.assign(record, { jobId: String(jobId), deadline: String(deadline), postTx });
  save();

  const submit = { address, abi, functionName: "submit", args: [jobId, solution.bits] } as const;
  const submitGas = await retry(() => pub.estimateContractGas({ ...submit, account }));
  const submitTx = await wallet.writeContract({ ...submit, gas: (submitGas * 12n) / 10n });
  const submitted = await mined("submit", submitTx);
  Object.assign(record, { submitTx });
  save();

  const [solver, energy, bits] = await pub.readContract({
    address, abi, functionName: "bestOf", args: [jobId], blockNumber: submitted.blockNumber,
  }) as [string, bigint, bigint];
  if (solver !== account.address || energy !== BigInt(solution.energy) || bits !== solution.bits)
    throw new Error("on-chain best solution does not match the helper");
  console.log(`job ${jobId}: on-chain best is ${energy}, equal to the helper's energy`);
  console.log(`run "npm run settle" after ${new Date(Number(deadline) * 1000).toISOString()}`);
});
