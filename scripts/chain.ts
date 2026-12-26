// Shared chain access. The private key is read from .env and is never logged.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, http, type Abi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const root = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
// With RPC_URL set (a rehearsal on another node), results go to a separate, git-ignored file.
export const deploymentFile = () => root(`deployments/${process.env.RPC_URL ? "local" : "qms-testnet"}.json`);

const RPC = "https://rpc.testnet.qms.finance";
export const qms = defineChain({
  id: 19480,
  name: "QMS Testnet",
  nativeCurrency: { name: "QMS", symbol: "QMS", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
  testnet: true,
});

export function artifact(): { abi: Abi; bytecode: Hex } {
  const json = JSON.parse(readFileSync(root("out/UsefulWorkBoard.sol/UsefulWorkBoard.json"), "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object };
}

export async function connect() {
  if (existsSync(root(".env"))) process.loadEnvFile(root(".env")); // does not override existing variables
  const raw = (process.env.PRIVATE_KEY ?? "").trim();
  if (!raw) throw new Error("PRIVATE_KEY is empty. Fill it in in .env, then run this again.");
  const key = (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("PRIVATE_KEY in .env is not 32 bytes of hex.");

  const transport = http(process.env.RPC_URL || RPC, { retryCount: 5 });
  const account = privateKeyToAccount(key);
  const pub = createPublicClient({ chain: qms, transport });
  const wallet = createWalletClient({ chain: qms, transport, account });
  const id = await pub.getChainId();
  if (id !== qms.id) throw new Error(`Refusing to continue: RPC has chain id ${id}, expected ${qms.id}.`);
  return { pub, wallet, account };
}

/** The public RPC is load-balanced, so a node may briefly lag behind a mined transaction. */
export async function retry<T>(action: () => Promise<T>, attempts = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await action();
    } catch (error) {
      if (i >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

export function run(main: () => Promise<void>) {
  main().catch((error) => {
    console.error("FAILED:", error?.shortMessage ?? error?.message ?? "unknown error");
    process.exitCode = 1;
  });
}
