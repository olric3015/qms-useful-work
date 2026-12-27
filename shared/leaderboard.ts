// Best known solutions, computed from BestKnownBoard's events. The contract checks no energies, so
// every claim is recomputed here.
import { EXPLORER, energyOf, fastEnergy, unpackBits, type BlockQubo } from "./block-qubo.ts";

/** keccak256("Submitted(uint64,address,uint256[4],int256)") */
export const SUBMITTED_TOPIC = "0x013a116e6eb9fbd2035fbaa0b356f3ac503a5580eef108ddf4caba334abe04ff";
export const MAX_VECTORS = 2000; // distinct solutions scored per block, earliest first

export interface Claim {
  qmsBlock: number; solver: string; bits: string; claimedEnergy: bigint;
  blockNumber: number; logIndex: number; txHash: string;
}
export interface BoardEntry {
  qmsBlock: number;
  minerEnergy: bigint;
  best: Claim | null; // null if no scored claim was valid
  claims: number;
  vectors: number; // distinct solutions among the claims
  ignored: number; // distinct solutions beyond MAX_VECTORS, which were not scored
  rejected: number; // solutions ranked above the best one without a valid claim
}
/** The fields used from a Blockscout log item. */
export interface ExplorerLog {
  topics: (string | null)[]; data: string; block_number: number; index: number; transaction_hash: string;
}

/** Returns null for other events and for malformed data. */
export function decodeClaim(log: ExplorerLog): Claim | null {
  const [topic, block, solver] = log.topics;
  if (topic?.toLowerCase() !== SUBMITTED_TOPIC || !block || !solver || !/^0x[0-9a-f]{320}$/i.test(log.data)) return null;
  const word = (i: number) => BigInt(`0x${log.data.slice(2 + 64 * i, 66 + 64 * i)}`);
  return {
    qmsBlock: Number(BigInt(block)), // the contract requires a past block, so this is a safe integer
    solver: `0x${solver.slice(-40)}`.toLowerCase(),
    bits: unpackBits([word(0), word(1), word(2), word(3)]),
    claimedEnergy: BigInt.asIntN(256, word(4)),
    blockNumber: log.block_number, logIndex: log.index, txHash: log.transaction_hash,
  };
}

/** Reads all logs of a contract. Uses Blockscout because the public RPC limits log ranges to 100 blocks. */
export async function fetchLogs(address: string, base = EXPLORER): Promise<ExplorerLog[]> {
  const logs = new Map<string, ExplorerLog>(); // keyed, because pages can overlap when new logs arrive
  let query = "";
  for (;;) {
    const url = `${base}/api/v2/addresses/${address}/logs${query}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    const page = await response.json() as { items: ExplorerLog[]; next_page_params: Record<string, unknown> | null };
    for (const log of page.items) logs.set(`${log.block_number}-${log.index}`, log);
    if (!page.next_page_params) return [...logs.values()];
    const next = `?${new URLSearchParams(Object.entries(page.next_page_params).map(([k, v]) => [k, String(v)]))}`;
    if (next === query) throw new Error("the explorer returned the same page twice");
    query = next;
  }
}

export const fetchClaims = async (board: string, base = EXPLORER): Promise<Claim[]> =>
  (await fetchLogs(board, base)).map(decodeClaim).filter((claim) => claim !== null);

const earliest = (a: Claim, b: Claim) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex;

/**
 * Ranks solutions by their real energy; claimed energies do not affect the order, so false claims
 * cannot push a real one out. A claim is valid only if its claimed energy is exactly right.
 * Identical solutions are scored once, and the earliest valid claim represents them: keeping just
 * the earliest claim would let someone block a solution by copying it with a false energy.
 */
export function rankBlock(qubo: BlockQubo, claims: Claim[]): BoardEntry {
  const own = claims.filter((c) => c.qmsBlock === qubo.block).sort(earliest);
  const byBits = new Map<string, Claim[]>();
  for (const claim of own) {
    const group = byBits.get(claim.bits);
    if (group) group.push(claim); else byBits.set(claim.bits, [claim]);
  }
  const { energy, margin } = fastEnergy(qubo.instance);
  const ranked = [...byBits].slice(0, MAX_VECTORS)
    .map(([bits, group]) => ({ bits, group, approx: energy(bits) }))
    .sort((a, b) => a.approx - b.approx);

  let best: Claim | null = null;
  let limit = Infinity;
  let rejected = 0;
  for (const { bits, group, approx } of ranked) {
    if (approx > limit) break;
    const exact = energyOf(qubo.instance, bits);
    const claim = group.find((c) => c.claimedEnergy === exact);
    if (!claim) { if (!best) rejected++; continue; }
    // Float64 cannot order energies this close, so everything within the margin is compared exactly.
    if (!best) limit = approx + 2 * margin;
    if (!best || exact < best.claimedEnergy || (exact === best.claimedEnergy && earliest(claim, best) < 0)) best = claim;
  }
  return {
    qmsBlock: qubo.block, minerEnergy: energyOf(qubo.instance, qubo.solution), best, claims: own.length,
    vectors: byBits.size, ignored: Math.max(0, byBits.size - MAX_VECTORS), rejected,
  };
}

/** `load` is fetchBlock in a browser, or the cached loader in Node. */
export async function leaderboard(claims: Claim[], load: (block: number) => Promise<BlockQubo>): Promise<BoardEntry[]> {
  const blocks = [...new Set(claims.map((c) => c.qmsBlock))].sort((a, b) => a - b);
  const entries: BoardEntry[] = [];
  for (const block of blocks) entries.push(rankBlock(await load(block), claims)); // one matrix in memory at a time
  return entries;
}
