// Measures full transaction gas (calldata included) from receipts on a local anvil node.
import { spawn } from "node:child_process";
import { createTestClient, http, publicActions, walletActions, type Hex } from "viem";
import { foundry } from "viem/chains";
import { artifact, run } from "./chain.ts";
import { CITIES, solve, tspToQubo } from "./qubo.ts";

run(async () => {
  const port = 18545;
  const anvil = spawn("anvil", ["--port", String(port), "--gas-limit", "36000000", "--hardfork", "prague", "--silent"], { stdio: "ignore" });
  const spawnError = new Promise<never>((_, reject) => anvil.once("error", reject));
  try {
    const client = createTestClient({ chain: foundry, mode: "anvil", transport: http(`http://127.0.0.1:${port}`, { retryCount: 20, retryDelay: 100 }) })
      .extend(publicActions).extend(walletActions);
    const [account] = await Promise.race([client.getAddresses(), spawnError]);
    const { abi, bytecode } = artifact();
    const mined = async (hash: Hex) => {
      const receipt = await client.waitForTransactionReceipt({ hash, pollingInterval: 50 });
      if (receipt.status !== "success") throw new Error("transaction reverted");
      return receipt;
    };

    const deployed = await mined(await client.deployContract({ abi, bytecode, account }));
    const address = deployed.contractAddress!;
    console.log(`deployment: ${deployed.gasUsed.toLocaleString("en-US")} gas\n`);
    console.log("| cities | n | q values | postJob | submit, best tour | submit, all bits set |");
    console.log("|---:|---:|---:|---:|---:|---:|");

    // The very first job pays 17,100 extra to make jobCount nonzero. Post it here, outside the table.
    const later = (await client.getBlock()).timestamp + 86400n;
    await mined(await client.writeContract({ address, abi, account, functionName: "postJob", args: [[-1n], 1, later], value: 1n }));

    let jobId = 1n;
    for (const k of [3, 4, 5, 6]) {
      const tsp = tspToQubo(CITIES.slice(0, k));
      const { bits, energy } = solve(tsp);
      const deadline = (await client.getBlock()).timestamp + 86400n;
      const post = () => client.writeContract({
        address, abi, account, functionName: "postJob", args: [tsp.q.map(BigInt), tsp.n, deadline], value: 1n,
      }).then(mined);
      // Both submissions are the first on a fresh job, so both pay for storing the best solution.
      const submit = (id: bigint, x: bigint) =>
        client.writeContract({ address, abi, account, functionName: "submit", args: [id, x] }).then(mined);

      const posted = await post();
      const best = await submit(jobId, bits);
      const onChain = await client.readContract({ address, abi, functionName: "energyOf", args: [jobId, bits] });
      if (onChain !== BigInt(energy)) throw new Error(`energy mismatch at n=${tsp.n}`);
      await post();
      const worst = await submit(jobId + 1n, (1n << BigInt(tsp.n)) - 1n);
      jobId += 2n;

      const cells = [posted, best, worst].map((r) => r.gasUsed.toLocaleString("en-US"));
      console.log(`| ${k} | ${tsp.n} | ${tsp.q.length} | ${cells.join(" | ")} |`);
    }
  } finally {
    anvil.kill();
  }
});
