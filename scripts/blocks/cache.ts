// Block downloads for Node, cached in .qubo-cache/ (git-ignored).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { retry, root } from "../chain.ts";
import { EXPLORER, infoUrl, instanceUrl, parseInfo, parseInstance, type BlockQubo } from "../../shared/block-qubo.ts";

async function cached<T>(name: string, url: string, parse: (bytes: Uint8Array<ArrayBuffer>) => T | Promise<T>): Promise<T> {
  const path = root(`.qubo-cache/${name}`);
  if (existsSync(path)) return parse(new Uint8Array(readFileSync(path)));
  const bytes = await retry(async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }, 3);
  const parsed = await parse(bytes); // nothing is cached unless it is valid
  mkdirSync(root(".qubo-cache"), { recursive: true });
  writeFileSync(`${path}.${process.pid}.tmp`, bytes);
  renameSync(`${path}.${process.pid}.tmp`, path);
  return parsed;
}

export async function loadBlock(block: number): Promise<BlockQubo> {
  const info = await cached(`${block}.json`, infoUrl(block), (b) => parseInfo(JSON.parse(new TextDecoder().decode(b)), block));
  const instance = await cached(`${block}.mtx.gz`, instanceUrl(block), (b) => parseInstance(b));
  return { ...info, instance };
}

export async function latestBlock(): Promise<number> {
  const response = await fetch(`${EXPLORER}/api/v2/main-page/blocks`);
  const height = response.ok ? (await response.json())[0]?.height : undefined;
  if (!Number.isInteger(height)) throw new Error("could not read the latest block from the explorer");
  return height;
}
