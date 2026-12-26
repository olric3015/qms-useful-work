// Exercises the functions behind deploy.ts and demo.ts on a local anvil node with real block times.
import assert from "node:assert/strict";
import { readdirSync, rmSync } from "node:fs";
import { test } from "node:test";
import { stringToHex } from "viem";
import { root } from "../chain.ts";
import { CITIES } from "../qubo.ts";
import { Board, artifactV2, loadSecret, saveSecret, waitForChainTime } from "./flow.ts";
import { localContext, withAnvil } from "./local.ts";
import { KIND, solveTsp, tsp } from "./qubo.ts";

test("deploy, post, commit, reveal, finalize and withdraw, timed by the chain", () =>
  // The node's clock starts an hour behind the local one, so any use of the local clock would fail.
  withAnvil(18563, ["--block-time", "1", "--timestamp", String(Math.floor(Date.now() / 1000) - 3600)], async (node) => {
    const { abi, bytecode } = artifactV2();
    const lines: string[] = [];
    const board = new Board(localContext(18563, 0), abi, undefined, (line) => lines.push(line));
    await board.deploy(bytecode);
    const problem = tsp(CITIES);
    const solution = solveTsp(problem);
    const [reward, bond] = [10n ** 15n, 10n ** 14n];
    const { pub, account } = board.ctx;

    const job = await board.postJob({
      qubo: problem, kind: KIND.tsp, reward, bond, commitSeconds: 6n, revealSeconds: 5n, meta: stringToHex("{}"),
    });
    const secretFiles = () => readdirSync(root(".secrets")).filter((f) => f.includes(board.address.toLowerCase()));
    try {
      await board.commit(job.jobId, solution.bits, bond);
      assert.equal(secretFiles().length, 1);
      // Saving again returns the same salt, and a different solution is refused.
      const secret = loadSecret(19480, board.address, job.jobId, account.address);
      assert.deepEqual(saveSecret(19480, board.address, job.jobId, account.address, solution.bits), secret);
      assert.throws(() => saveSecret(19480, board.address, job.jobId, account.address, 1n), /different solution/);

      const revealed = await board.reveal(job.jobId, job.commitDeadline, undefined, 200);
      assert.equal(revealed.energy, BigInt(solution.energy));
      assert.equal(revealed.isBest, true);
      const finalized = await board.finalize(job.jobId, job.revealDeadline, undefined, 200);
      assert.equal(finalized.recipient, account.address);
      assert.equal(await board.read("creditOf", [account.address]), reward + bond);
      assert.equal((await board.withdraw()).amount, reward + bond);
      assert.equal(await pub.getBalance({ address: board.address }), 0n);
      assert.ok(!lines.join("\n").includes(secret.salt), "salt must not be logged");
      await waitForChainTime(pub, 0n);
      assert.ok((await node.getBlock()).timestamp < BigInt(Math.floor(Date.now() / 1000) - 3000));
    } finally {
      for (const f of secretFiles()) rmSync(root(`.secrets/${f}`)); // only this test's contract
    }
  }));
