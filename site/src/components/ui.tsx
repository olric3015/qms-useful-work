import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { TransactionReceipt } from "viem";
import { EXPLORER, FAUCET, addressUrl, txUrl } from "../lib/chain.ts";
import { errorText } from "../lib/errors.ts";
import { minus, short, shortEnergy } from "../lib/format.ts";
import { account, connect, sendTx, switchNetwork, wrongChain, type Call, type TxState } from "../lib/wallet.ts";

export const Ext = ({ href, children, class: c }: { href: string; children: ComponentChildren; class?: string }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" class={c}>{children}</a>
);
export const Address = ({ value }: { value: string }) => <Ext href={addressUrl(value)} class="mono">{short(value)}</Ext>;
export const Tx = ({ hash, label }: { hash: string; label?: string }) => (
  <Ext href={txUrl(hash)} class={label ? undefined : "mono"}>{label ?? short(hash)}</Ext>
);
/** An energy in readable form. If it had to be shortened, the exact value is in the tooltip. */
export const Energy = ({ value, strong, id }: { value: bigint | string; strong?: boolean; id?: string }) => {
  const exact = minus(String(value));
  const text = shortEnergy(value);
  return <span class={strong ? "mono strong" : "mono"} id={id} title={text === exact ? undefined : exact}>{text}</span>;
};
export const BlockLink = ({ block }: { block: number }) => <Ext href={`${EXPLORER}/block/${block}`}>View on explorer</Ext>;

export const Notice = ({ children, tone = "info", retry }: {
  children: ComponentChildren; tone?: "info" | "error"; retry?: () => void;
}) => (
  <div class={`notice ${tone}`} role={tone === "error" ? "alert" : "note"}>
    <div>{children}</div>
    {retry && <button type="button" class="quiet" onClick={retry}>Try again</button>}
  </div>
);

export const Progress = ({ value, label }: { value: number; label: ComponentChildren }) => (
  <div class="progress">
    <div class="progress-label">{label}</div>
    <div class="track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <div style={{ width: `${Math.min(100, value * 100)}%` }} />
    </div>
  </div>
);

export const Fact = ({ label, children }: { label: string; children: ComponentChildren }) => (
  <div class="fact"><dt>{label}</dt><dd>{children}</dd></div>
);

const STEP: Record<TxState["step"], string> = {
  estimating: "Estimating gas…", wallet: "Confirm in your wallet…", mining: "Waiting for the transaction to be mined…",
  done: "Done.", failed: "",
};

export const ConnectButton = () => <button type="button" class="primary" onClick={connect}>Connect wallet</button>;

/** Sends one transaction. Until the wallet is ready, it offers to connect or to switch network instead. */
export function TxButton({ label, call, onDone, disabled, quiet }: {
  label: string; call: () => Call | Promise<Call>; onDone?: (receipt: TransactionReceipt) => void; disabled?: boolean; quiet?: boolean;
}) {
  const [state, setState] = useState<TxState | null>(null);
  const busy = state !== null && state.step !== "done" && state.step !== "failed";
  const run = async () => {
    setState({ step: "estimating" });
    let request: Call;
    try { request = await call(); } catch (error) { setState({ step: "failed", error: errorText(error) }); return; }
    const receipt = await sendTx(request, setState);
    if (receipt) onDone?.(receipt);
  };
  const button = !account.value ? <button type="button" class={quiet ? "quiet" : "primary"} onClick={connect}>Connect wallet</button>
    : wrongChain.value ? <button type="button" class={quiet ? "quiet" : "primary"} onClick={switchNetwork}>Switch to QMS testnet</button>
    : <button type="button" class={quiet ? "quiet" : "primary"} disabled={disabled || busy} onClick={run}>{label}</button>;
  return (
    <div class="tx">
      {button}
      {state && (
        <p class={state.step === "failed" ? "tx-state error" : "tx-state"} role="status">
          {state.error ?? STEP[state.step]} {state.hash && <Tx hash={state.hash} label="View transaction" />}
          {state.error?.includes("faucet") && <Ext href={FAUCET}>Open the faucet</Ext>}
        </p>
      )}
    </div>
  );
}
