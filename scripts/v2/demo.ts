// SENDS TRANSACTIONS. Runs one 6-city TSP job on the contract deployed by deploy.ts:
// post, commit, reveal, finalize, withdraw. Takes a little over 6 minutes.
//
//   node scripts/v2/demo.ts            start a new job
//   node scripts/v2/demo.ts <jobId>    continue a job that was interrupted
import { formatEther, parseEther, stringToHex, type Hex } from "viem";
import { connect, run } from "../chain.ts";
import { Board } from "./flow.ts";
import { KIND, decodeTour, solveTsp, tourLength, tsp } from "./qubo.ts";
import { loadRecord, saveRecord } from "./record.ts";
import { CITIES } from "../qubo.ts";

const REWARD = parseEther("0.001");
const BOND = parseEther("0.0001");
const WINDOW = 180n;

run(async () => {
  const record = loadRecord();
  if (!record.address) throw new Error("no V2 deployment recorded; run deploy.ts first");
  const ctx = await connect();
  const board = new Board(ctx, record.abi as never, record.address);

  const problem = tsp(CITIES);
  const solution = solveTsp(problem);
  console.log(`tour ${solution.tour.join(" -> ")}, length ${tourLength(solution.tour, problem.dist) / 100}, energy ${solution.energy}`);

  let id = process.argv[2];
  if (id === undefined) {
    let postTx = "";
    const posted = await board.postJob({
      qubo: problem, kind: KIND.tsp, reward: REWARD, bond: BOND, commitSeconds: WINDOW, revealSeconds: WINDOW,
      meta: stringToHex(JSON.stringify({ cities: CITIES })),
    }, (hash) => { postTx = hash; });
    id = String(posted.jobId);
    record.jobs[id] = {
      postTx, commitDeadline: String(posted.commitDeadline), revealDeadline: String(posted.revealDeadline),
    };
    saveRecord(record);
  }
  const job = record.jobs[id];
  if (!job) throw new Error(`job ${id} is not in the deployment record`);
  const jobId = BigInt(id);
  const note = (step: string) => (hash: Hex) => { job[step] = hash; saveRecord(record); };

  if (!job.commitTx) await board.commit(jobId, solution.bits, BOND, note("commitTx"));
  if (!job.revealTx) {
    const { energy } = await board.reveal(jobId, BigInt(job.commitDeadline), note("revealTx"));
    if (energy !== BigInt(solution.energy)) throw new Error("on-chain energy does not match the helper");
    const tour = decodeTour(solution.bits, problem.cities)!;
    console.log(`  on-chain energy ${energy} matches; tour ${tour.join(" -> ")}`);
  }
  if (!job.finalizeTx) {
    const { recipient, reward, forfeitedBonds } = await board.finalize(jobId, BigInt(job.revealDeadline), note("finalizeTx"));
    console.log(`  ${recipient} credited ${formatEther(reward + forfeitedBonds)} QMS`);
  }
  if (!job.withdrawTx) {
    const { amount } = await board.withdraw(note("withdrawTx"));
    console.log(`  withdrew ${formatEther(amount)} QMS`);
  }
  console.log(JSON.stringify(job, null, 2));
});
