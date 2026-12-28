import { formatEther } from "viem";

export const short = (hex: string) => `${hex.slice(0, 6)}…${hex.slice(-4)}`;
export const minus = (text: string) => text.replace(/^-/, "−");
/** Energies of 13 digits or more in short form, such as −4.61e19. Smaller ones stay exact. */
export function shortEnergy(value: bigint | string): string {
  const exact = String(value);
  return minus(exact.replace("-", "").length > 12 ? Number(exact).toExponential(2).replace("e+", "e") : exact);
}
export const qmsAmount = (wei: bigint) => `${formatEther(wei)} QMS`;
export const percent = (value: number, digits = 2) => `${minus(value.toFixed(digits))}%`;
export const count = (value: number) => value.toLocaleString("en-US");
export const plural = (value: number, word: string) => `${count(value)} ${word}${value === 1 ? "" : "s"}`;

export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}
export const dateTime = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
