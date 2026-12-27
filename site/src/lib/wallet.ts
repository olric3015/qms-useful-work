// Browser wallet through EIP-1193. Keys stay in the wallet; this site never asks for one.
import { computed, signal } from "@preact/signals";
import {
  createWalletClient, custom, getAddress, numberToHex, type Abi, type Address, type EIP1193Provider, type Hex, type TransactionReceipt,
} from "viem";
import { EXPLORER, RPC, TX_GAS_CAP, client, qms } from "./chain.ts";
import { errorText } from "./errors.ts";

type Provider = EIP1193Provider & { on?: (event: string, listener: (value: never) => void) => void };
const provider = () => (window as { ethereum?: Provider }).ethereum;

export const account = signal<Address | null>(null);
const chainId = signal<number | null>(null);
export const wrongChain = computed(() => account.value !== null && chainId.value !== null && chainId.value !== qms.id);
export const walletError = signal("");

function need(): Provider {
  const p = provider();
  if (!p) throw new Error("No browser wallet found. Install one that adds window.ethereum, such as MetaMask, and reload.");
  return p;
}

const setAccounts = (list: readonly string[]) => { account.value = list[0] ? getAddress(list[0]) : null; };
const readChain = async () => { chainId.value = Number(await need().request({ method: "eth_chainId" })); };

export function watchWallet() {
  const p = provider();
  if (!p) return;
  p.on?.("accountsChanged", (list: never) => setAccounts(list as string[]));
  p.on?.("chainChanged", (id: never) => { chainId.value = Number(id); });
  p.request({ method: "eth_accounts" }).then(async (list) => { setAccounts(list); await readChain(); }).catch(() => {});
}

/** Runs a wallet action and shows its error in the header. */
async function guarded(action: () => Promise<void>) {
  walletError.value = "";
  try { await action(); } catch (error) { walletError.value = errorText(error); }
}

export const connect = () => guarded(async () => {
  setAccounts(await need().request({ method: "eth_requestAccounts" }));
  await readChain();
});

export async function addNetwork() {
  await need().request({
    method: "wallet_addEthereumChain",
    params: [{
      chainId: numberToHex(qms.id), chainName: qms.name, rpcUrls: [RPC], blockExplorerUrls: [EXPLORER],
      nativeCurrency: qms.nativeCurrency,
    }],
  });
  await readChain();
}

export const switchNetwork = () => guarded(async () => {
  try {
    await need().request({ method: "wallet_switchEthereumChain", params: [{ chainId: numberToHex(qms.id) }] });
  } catch (error) {
    const e = error as { code?: number; data?: { originalError?: { code?: number } } };
    if (e.code !== 4902 && e.data?.originalError?.code !== 4902) throw error;
    await addNetwork(); // the wallet does not know the network yet
  }
  await readChain();
});

export interface TxState {
  step: "estimating" | "wallet" | "mining" | "done" | "failed";
  hash?: Hex;
  error?: string;
}
export interface Call { address: Address; abi: Abi; functionName: string; args: readonly unknown[]; value?: bigint }

/**
 * Estimates gas on the public RPC, asks the wallet to send, and waits for the receipt.
 * Returns null after a failure, which `report` has then described.
 */
export async function sendTx(call: Call, report: (state: TxState) => void): Promise<TransactionReceipt | null> {
  let hash: Hex | undefined;
  try {
    const from = account.value;
    if (!from) throw new Error("Connect a wallet first.");
    await readChain();
    if (chainId.value !== qms.id) throw new Error("Your wallet is on another network. Switch it to QMS testnet first.");

    report({ step: "estimating" });
    const estimate = await client.estimateContractGas({ ...call, account: from } as never);
    if (estimate > TX_GAS_CAP)
      throw new Error(`This transaction needs ${estimate.toLocaleString("en-US")} gas. QMS allows at most 16,777,216 in one transaction.`);
    const padded = (estimate * 12n) / 10n;

    report({ step: "wallet" });
    const wallet = createWalletClient({ chain: qms, transport: custom(need(), { retryCount: 0 }) });
    hash = await wallet.writeContract({
      ...call, account: from, chain: qms, gas: padded > TX_GAS_CAP ? TX_GAS_CAP : padded,
    } as never);

    report({ step: "mining", hash });
    const receipt = await client.waitForTransactionReceipt({
      hash, timeout: 180_000, onReplaced: ({ transaction }) => { hash = transaction.hash; report({ step: "mining", hash }); },
    });
    hash = receipt.transactionHash;
    if (receipt.status !== "success") throw new Error("The transaction was mined but reverted.");
    report({ step: "done", hash });
    return receipt;
  } catch (error) {
    const timedOut = (error as Error).name === "WaitForTransactionReceiptTimeoutError";
    report({
      step: "failed", hash,
      error: timedOut ? "Not mined after 3 minutes. It may still go through, so check the explorer before you send it again." : errorText(error),
    });
    return null;
  }
}
