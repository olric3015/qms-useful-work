// UsefulWorkBoardV2 jobs, rebuilt from the contract's events.
import { signal } from "@preact/signals";
import { decodeEventLog, hexToString, type Address, type Hex, type TransactionReceipt } from "viem";
import { fetchLogs, type ExplorerLog } from "../../../shared/leaderboard.ts";
import type { Point } from "../../../scripts/v2/qubo.ts";
import { ADDRESS, boardAbi } from "./chain.ts";
import { errorText } from "./errors.ts";

export const KINDS = ["TSP", "Max-Cut", "Portfolio"] as const;
export interface Commit { solver: Address; order: bigint; hash: Hex; tx: string }
export interface Reveal { solver: Address; order: bigint; bits: bigint; energy: bigint; tx: string }
export interface Job {
  id: bigint; client: Address; n: number; kind: number; reward: bigint; bond: bigint;
  commitDeadline: number; revealDeadline: number; tx: string;
  cities: Point[] | null;
  commits: Commit[]; reveals: Reveal[]; best: Reveal | null;
  finalized: { recipient: Address; reward: bigint; forfeited: bigint; tx: string } | null;
}
export type Phase = "commit" | "reveal" | "ended" | "finalized";
export const PHASE_LABEL: Record<Phase, string> = {
  commit: "Commit open", reveal: "Reveal open", ended: "Ended", finalized: "Finalized",
};
export const phaseOf = (job: Job, now: number): Phase =>
  job.finalized ? "finalized" : now < job.commitDeadline ? "commit" : now < job.revealDeadline ? "reveal" : "ended";

/** City coordinates from a TSP job's meta. Anyone can write anything there, so the shape is checked. */
export function parseCities(meta: Hex, n: number): Point[] | null {
  try {
    const { cities } = JSON.parse(hexToString(meta)) as { cities?: unknown };
    if (!Array.isArray(cities) || cities.length < 3 || cities.length ** 2 > n) return null;
    const ok = cities.every((c) => Array.isArray(c) && c.length === 2 && c.every((v) => typeof v === "number" && Math.abs(v) < 1e6));
    return ok ? cities as Point[] : null;
  } catch {
    return null;
  }
}

export function buildJobs(logs: ExplorerLog[]): Job[] {
  const jobs = new Map<bigint, Job>();
  const sorted = [...logs].sort((a, b) => a.block_number - b.block_number || a.index - b.index);
  for (const log of sorted) {
    let event;
    try {
      event = decodeEventLog({ abi: boardAbi, topics: log.topics.filter((t) => t !== null) as [Hex, ...Hex[]], data: log.data as Hex });
    } catch { continue; }
    const tx = log.transaction_hash;
    if (event.eventName === "Withdrawn") continue;
    if (event.eventName === "JobPosted") {
      const a = event.args;
      jobs.set(a.jobId, {
        id: a.jobId, client: a.client, n: a.n, kind: a.kind, reward: a.reward, bond: a.bond,
        commitDeadline: Number(a.commitDeadline), revealDeadline: Number(a.revealDeadline), tx,
        cities: a.kind === 0 ? parseCities(a.meta, a.n) : null,
        commits: [], reveals: [], best: null, finalized: null,
      });
      continue;
    }
    const job = jobs.get(event.args.jobId);
    if (!job) continue;
    if (event.eventName === "Committed") {
      const { solver, order, h } = event.args;
      job.commits.push({ solver, order, hash: h, tx });
    } else if (event.eventName === "Revealed") {
      const { solver, order, bits, energy, isBest } = event.args;
      const reveal = { solver, order, bits, energy, tx };
      job.reveals.push(reveal);
      if (isBest) job.best = reveal;
    } else {
      const { recipient, reward, forfeitedBonds } = event.args;
      job.finalized = { recipient, reward, forfeited: forfeitedBonds, tx };
    }
  }
  return [...jobs.values()].sort((a, b) => Number(b.id - a.id));
}

const known = new Map<string, ExplorerLog>();
export const jobs = signal<Job[] | null>(null);
export const jobsError = signal("");

function add(logs: ExplorerLog[]) {
  for (const log of logs) known.set(`${log.block_number}-${log.index}`, log);
  jobs.value = buildJobs([...known.values()]);
}

export async function refreshJobs() {
  try {
    add(await fetchLogs(ADDRESS.v2));
    jobsError.value = "";
  } catch (error) {
    jobsError.value = errorText(error);
  }
}

/** Shows our own transaction at once; the explorer needs a few seconds to index it. */
export const addReceipt = (receipt: TransactionReceipt) =>
  add(receipt.logs.filter((l) => l.address.toLowerCase() === ADDRESS.v2).map((l) => ({
    topics: [...l.topics], data: l.data, block_number: Number(l.blockNumber), index: l.logIndex, transaction_hash: l.transactionHash,
  })));
