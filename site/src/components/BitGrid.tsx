// A 1024-bit solution as a 32 x 32 grid. Bits that differ from the reference are drawn in the accent color.
export function BitGrid({ bits, reference, label }: { bits: string; reference?: string; label: string }) {
  const path = (match: (i: number) => boolean) => {
    let d = "";
    for (let i = 0; i < bits.length; i++) if (match(i)) d += `M${(i % 32) * 10 + 1} ${Math.floor(i / 32) * 10 + 1}h8v8h-8z`;
    return d;
  };
  const changed = (i: number) => reference !== undefined && bits[i] !== reference[i];
  return (
    <svg class="bitgrid" viewBox="0 0 320 320" role="img" aria-label={label}>
      <path class="off" d={path((i) => bits[i] === "0" && !changed(i))} />
      <path class="on" d={path((i) => bits[i] === "1" && !changed(i))} />
      <path class="changed" d={path(changed)} />
    </svg>
  );
}
export const differences = (a: string, b: string) => [...a].filter((c, i) => c !== b[i]).length;
