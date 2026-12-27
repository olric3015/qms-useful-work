// Ranks every claim on BestKnownBoard with the shared code and saves the result for the site, so that
// visitors do not have to download 4 MB per block. The site uses a result only while the block's
// claims are exactly the same, and anyone can repeat the check in the browser.
import { writeFileSync } from "node:fs";
import { loadBlock } from "../../scripts/blocks/cache.ts";
import { fetchClaims, rankBlock } from "../../shared/leaderboard.ts";

const BOARD = "0xe14bad0c735ca56783877563dd2a4d90e4a5fdcc";
const SAMPLE = 223943; // drawn on the home page

const claims = await fetchClaims(BOARD);
const blocks: Record<string, { claims: string[]; minerEnergy: string; best: string | null }> = {};
let sample = {};
for (const block of [...new Set(claims.map((c) => c.qmsBlock))].sort((a, b) => a - b)) {
  const qubo = await loadBlock(block);
  const entry = rankBlock(qubo, claims);
  if (entry.minerEnergy !== qubo.objective) throw new Error(`block ${block}: the published energy is wrong`);
  const id = (c: { blockNumber: number; logIndex: number }) => `${c.blockNumber}-${c.logIndex}`;
  blocks[block] = {
    claims: claims.filter((c) => c.qmsBlock === block).map(id).sort(),
    minerEnergy: String(entry.minerEnergy), best: entry.best && id(entry.best),
  };
  if (block === SAMPLE) sample = { block, miner: qubo.solution, found: entry.best!.bits };
  console.log(block, entry.best ? "valid" : "no valid claim");
}
writeFileSync(new URL("../src/data/verified.json", import.meta.url),
  JSON.stringify({ checkedAt: new Date().toISOString(), sample, blocks }, null, 1) + "\n");
