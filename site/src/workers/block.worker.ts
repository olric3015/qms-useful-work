// Holds one block's matrix, so parsing, ranking and searching never block the page.
import { energyOf, packBits, parseInfo, parseInstance, unpackBits, type BlockQubo, type Words } from "../../../shared/block-qubo.ts";
import { rankBlock, type BoardEntry, type Claim } from "../../../shared/leaderboard.ts";
import { tabuSearch } from "../../../shared/tabu.ts";
import { proxied } from "../lib/proxy.ts";

export type BlockRequest =
  | { type: "load"; block: number }
  | { type: "rank"; claims: Claim[] }
  | { type: "solve"; seconds: number; start: string | undefined; seed: number };
export type BlockReply =
  | { type: "download"; fraction: number }
  | { type: "search"; elapsedMs: number; gain: number }
  | { type: "loaded"; solution: string; published: bigint; minerEnergy: bigint; megabytes: number; gzip: boolean }
  | { type: "ranked"; entry: BoardEntry }
  | { type: "solved"; bits: string; words: Words; energy: bigint; startEnergy: bigint; moves: number }
  | { type: "error"; message: string };

const reply = (message: BlockReply) => (self as unknown as Worker).postMessage(message);
let qubo: BlockQubo | null = null;

async function download(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  // Content-Length counts compressed bytes if the server also set Content-Encoding, hence the cap at 1.
  const total = Number(response.headers.get("content-length")) || 4_330_000;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  let told = 0;
  const reader = response.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value as Uint8Array<ArrayBuffer>);
    size += value.length;
    if (size - told > total / 50) { told = size; reply({ type: "download", fraction: Math.min(1, size / total) }); }
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

async function handle(request: BlockRequest) {
  if (request.type === "load") {
    const { block } = request;
    const info = parseInfo(await (await proxied(`/qubo/${block}`, block)).json(), block);
    const bytes = await download(await proxied(`/qubo/${block}/instance`, block));
    qubo = { ...info, instance: await parseInstance(bytes) };
    reply({
      type: "loaded", solution: info.solution, published: info.objective, minerEnergy: energyOf(qubo.instance, info.solution),
      megabytes: bytes.length / 1e6, gzip: bytes[0] === 0x1f && bytes[1] === 0x8b,
    });
    return;
  }
  if (!qubo) throw new Error("The matrix is not loaded yet.");
  if (request.type === "rank") {
    reply({ type: "ranked", entry: rankBlock(qubo, request.claims) });
    return;
  }
  const { seconds, start, seed } = request;
  const result = tabuSearch(qubo.instance, {
    seconds, start, seed, onProgress: (elapsedMs, gain) => reply({ type: "search", elapsedMs, gain }),
  });
  // Scores the exact words that will be submitted, with BigInt, separately from the search.
  const words = packBits(result.bits);
  const energy = energyOf(qubo.instance, unpackBits(words));
  if (energy !== result.energy) throw new Error("The final check failed: the recomputed energy is different.");
  reply({ type: "solved", bits: result.bits, words, energy, startEnergy: result.startEnergy, moves: result.moves });
}

self.onmessage = ({ data }: MessageEvent<BlockRequest>) => {
  handle(data).catch((error) => reply({
    type: "error",
    message: error instanceof TypeError && /fetch|network/i.test(error.message)
      ? "The download failed. Check your connection and try again." : String(error?.message ?? error),
  }));
};
