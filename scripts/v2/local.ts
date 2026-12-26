// A private anvil node with QMS's limits: Osaka, 36M block gas and the EIP-7825 transaction cap.
import { spawn } from "node:child_process";
import { createTestClient, createWalletClient, http, publicActions, walletActions, type Hex } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { qms } from "../chain.ts";
import type { Context } from "./flow.ts";

export async function withAnvil<T>(port: number, extra: string[], main: (node: ReturnType<typeof client>) => Promise<T>): Promise<T> {
  const args = ["--port", String(port), "--chain-id", String(qms.id), "--hardfork", "osaka", "--gas-limit", "36000000", "--enable-tx-gas-limit", "--silent", "--accounts", "12", ...extra];
  const anvil = spawn("anvil", args, { stdio: "ignore" });
  const failed = new Promise<never>((_, reject) => {
    anvil.once("error", reject);
    anvil.once("exit", (code) => reject(new Error(`anvil exited with code ${code}`)));
  });
  failed.catch(() => {});
  try {
    const node = client(port);
    await Promise.race([node.getChainId(), failed]);
    return await Promise.race([main(node), failed]);
  } finally {
    anvil.kill();
  }
}

const transport = (port: number) => http(`http://127.0.0.1:${port}`, { retryCount: 20, retryDelay: 100 });
const client = (port: number) =>
  createTestClient({ chain: qms, mode: "anvil", transport: transport(port), pollingInterval: 50 }).extend(publicActions).extend(walletActions);

/** Anvil's public test accounts. Never uses .env. */
export function localContext(port: number, index: number): Context {
  const account = mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: index });
  const wallet = createWalletClient({ chain: qms, transport: transport(port), account });
  return { pub: client(port) as unknown as Context["pub"], wallet, account };
}

export type Node = Parameters<Parameters<typeof withAnvil>[2]>[0];
export async function mined(node: Node, hash: Hex) {
  const receipt = await node.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("transaction reverted");
  return receipt;
}
