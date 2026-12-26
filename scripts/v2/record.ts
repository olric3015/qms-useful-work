// Deployment record: address, ABI, deploy block and job data, saved after every step.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { root } from "../chain.ts";

// With RPC_URL set (another node), results go to a separate, git-ignored file.
const path = () => root(`deployments/${process.env.RPC_URL ? "local-v2" : "qms-testnet-v2"}.json`);

export interface DeploymentRecord {
  chainId: number;
  address?: `0x${string}`;
  deployTx?: string;
  deployBlock?: number;
  abi: unknown;
  jobs: Record<string, Record<string, string>>;
}

export const loadRecord = (): DeploymentRecord => JSON.parse(readFileSync(path(), "utf8"));
export function saveRecord(record: DeploymentRecord) {
  mkdirSync(root("deployments"), { recursive: true });
  writeFileSync(path(), JSON.stringify(record, null, 2) + "\n");
}

/** Always checks the testnet record, even with RPC_URL set: that URL may also point at the testnet. */
export function assertNotDeployed() {
  const file = "deployments/qms-testnet-v2.json";
  if (!existsSync(root(file))) return;
  const { address } = JSON.parse(readFileSync(root(file), "utf8")) as DeploymentRecord;
  if (address) throw new Error(`${file} already has a V2 contract at ${address}. Pass --force to deploy another one.`);
}
