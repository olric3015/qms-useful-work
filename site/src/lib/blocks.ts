// BestKnownBoard claims, block info through the /qubo proxy, and the cache of checked blocks.
import { signal } from "@preact/signals";
import { parseInfo, type BlockInfo } from "../../../shared/block-qubo.ts";
import { fetchClaims, type BoardEntry, type Claim } from "../../../shared/leaderboard.ts";
import verified from "../data/verified.json";
import type { BlockReply, BlockRequest } from "../workers/block.worker.ts";
import { ADDRESS, EXPLORER } from "./chain.ts";
import { errorText } from "./errors.ts";
import { proxied } from "./proxy.ts";

/** Result of ranking a block's claims, valid only for exactly these claims. */
export interface Checked { claims: string[]; minerEnergy: string; best: string | null; where: "browser" | "build" }

export const claimId = (c: Claim) => `${c.blockNumber}-${c.logIndex}`;
export const claims = signal<Claim[] | null>(null);
export const claimsError = signal("");
export const checked = signal<Record<string, Checked>>({});

const STORE = "qms-checked-v1";
export function loadChecked() {
  const built = Object.fromEntries(Object.entries(verified.blocks).map(([b, c]) => [b, { ...c, where: "build" as const }]));
  let local = {};
  try { local = JSON.parse(localStorage.getItem(STORE) ?? "{}"); } catch { /* start without it */ }
  checked.value = { ...built, ...local };
}

export function saveChecked(entry: BoardEntry, own: Claim[]) {
  const result: Checked = {
    claims: own.map(claimId).sort(), minerEnergy: String(entry.minerEnergy), best: entry.best && claimId(entry.best), where: "browser",
  };
  checked.value = { ...checked.value, [entry.qmsBlock]: result };
  const local = Object.fromEntries(Object.entries(checked.value).filter(([, c]) => c.where === "browser"));
  try { localStorage.setItem(STORE, JSON.stringify(local)); } catch { /* only a cache */ }
}

/** The stored result for a block, or null if its claims have changed since. */
export function checkedFor(block: number, all: Claim[]): (Checked & { claim: Claim | null }) | null {
  const own = all.filter((c) => c.qmsBlock === block);
  const c = checked.value[block];
  if (!c || c.claims.join() !== own.map(claimId).sort().join()) return null;
  return { ...c, claim: own.find((x) => claimId(x) === c.best) ?? null };
}

export async function refreshClaims() {
  try {
    claims.value = await fetchClaims(ADDRESS.bestKnown);
    claimsError.value = "";
  } catch (error) {
    claimsError.value = errorText(error);
  }
}

const infos = new Map<number, Promise<BlockInfo>>();
export function blockInfo(block: number): Promise<BlockInfo> {
  let info = infos.get(block);
  if (!info) {
    info = proxied(`/qubo/${block}`, block).then(async (r) => parseInfo(await r.json(), block));
    info.catch(() => infos.delete(block));
    infos.set(block, info);
  }
  return info;
}

export async function recentBlocks(): Promise<number[]> {
  const response = await fetch(`${EXPLORER}/api/v2/blocks?type=block`);
  if (!response.ok) throw new Error(`The explorer answered ${response.status}.`);
  const { items } = await response.json() as { items: { height: number }[] };
  return items.map((b) => b.height);
}

type Of<T extends BlockReply["type"]> = Extract<BlockReply, { type: T }>;

/** One block's matrix in a Web Worker. Requests run one after another. */
export class BlockWorker {
  private worker = new Worker(new URL("../workers/block.worker.ts", import.meta.url), { type: "module" });
  onDownload?: (fraction: number) => void;
  onSearch?: (elapsedMs: number, gain: number) => void;

  private ask<T extends BlockReply["type"]>(request: BlockRequest, type: T): Promise<Of<T>> {
    return new Promise((resolve, reject) => {
      this.worker.onerror = (e) => reject(new Error(e.message || "The solver stopped unexpectedly."));
      this.worker.onmessage = ({ data }: MessageEvent<BlockReply>) => {
        if (data.type === "download") this.onDownload?.(data.fraction);
        else if (data.type === "search") this.onSearch?.(data.elapsedMs, data.gain);
        else if (data.type === "error") reject(new Error(data.message));
        else if (data.type === type) resolve(data as Of<T>);
      };
      this.worker.postMessage(request);
    });
  }
  load = (block: number) => this.ask({ type: "load", block }, "loaded");
  rank = async (own: Claim[]) => (await this.ask({ type: "rank", claims: own }, "ranked")).entry;
  solve = (seconds: number, start: string | undefined, seed: number) => this.ask({ type: "solve", seconds, start, seed }, "solved");
  stop() { this.worker.terminate(); }
}

/** Downloads a block and checks its claims in this browser. */
export async function checkBlock(block: number, all: Claim[]) {
  const worker = new BlockWorker();
  try {
    await worker.load(block);
    const own = all.filter((c) => c.qmsBlock === block);
    saveChecked(await worker.rank(own), own);
  } finally {
    worker.stop();
  }
}
