// Finds the largest n whose worst-case postJob uses at most 80% of min(block limit, tx cap), by
// measuring receipts of a temporary build in which the contract's own MAX_N check is lifted.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root, run } from "../chain.ts";
import { TX_GAS_CAP, artifactV2 } from "./flow.ts";
import { mined, withAnvil } from "./local.ts";

const BLOCK_GAS_LIMIT = 36_000_000n; // QMS testnet, read on 2026-12-26
const cap = BLOCK_GAS_LIMIT < TX_GAS_CAP ? BLOCK_GAS_LIMIT : TX_GAS_CAP;
const limit = (cap * 8n) / 10n;

run(async () => {
  const dir = mkdtempSync(join(tmpdir(), "qms-max-n-"));
  try {
    // Not fs.cpSync: it crashes Node 22 on Windows when the path has non-ASCII characters.
    writeFileSync(join(dir, "foundry.toml"), readFileSync(root("v2/foundry.toml")));
    mkdirSync(join(dir, "src"));
    const source = readFileSync(root("v2/src/UsefulWorkBoardV2.sol"), "utf8");
    const current = Number(/MAX_N = (\d+);/.exec(source)![1]);
    writeFileSync(join(dir, "src/UsefulWorkBoardV2.sol"), source.replace(/MAX_N = \d+;/, "MAX_N = 255;"));
    execFileSync("forge", ["build", "--root", dir], { stdio: "ignore" });
    const { abi, bytecode } = artifactV2(join(dir, "out/UsefulWorkBoardV2.sol/UsefulWorkBoardV2.json"));

    await withAnvil(18561, [], async (node) => {
      const [account] = await node.getAddresses();
      const cost = async (n: number, byte: string) => {
        // A fresh contract each time: the first job is the most expensive one.
        const address = (await mined(node, await node.deployContract({ abi, bytecode, account }))).contractAddress!;
        const now = (await node.getBlock()).timestamp;
        const hash = await node.writeContract({
          address, abi, account, functionName: "postJob", value: 1n, gas: TX_GAS_CAP,
          args: [`0x${byte.repeat(2 * n * (n + 1))}`, n, now + 1000n, now + 2000n, 10n ** 14n, 0, `0x${"ff".repeat(4096)}`],
        });
        return (await mined(node, hash)).gasUsed;
      };
      let low = 128, high = 190; // cost(low) fits, cost(high) does not
      if ((await cost(low, "ff")) > limit || (await cost(high, "ff")) <= limit) throw new Error("search range is wrong");
      while (high - low > 1) {
        const mid = (low + high) >> 1;
        if ((await cost(mid, "ff")) <= limit) low = mid; else high = mid;
      }
      console.log(`limit: ${limit} gas (80% of ${cap})`);
      for (const n of [low, low + 1]) console.log(`n=${n}: worst-case postJob ${await cost(n, "ff")}`);
      console.log(`largest n: ${low}; contract has MAX_N = ${current}`);
      if (low !== current) throw new Error("MAX_N in the contract does not match the measurement");
    });
  } finally {
    rmSync(dir, { recursive: true, force: true }); // only the temporary copy made above
  }
});
