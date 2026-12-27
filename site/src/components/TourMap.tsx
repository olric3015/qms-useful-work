import type { Point } from "../../../scripts/v2/qubo.ts";

/** Cities, and the tour through them if one is given. */
export function TourMap({ cities, tour }: { cities: Point[]; tour: number[] | null }) {
  const xs = cities.map((c) => c[0]);
  const ys = cities.map((c) => c[1]);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  const span = Math.max(Math.max(...xs) - left, Math.max(...ys) - top) || 1;
  const width = Math.max(...xs) - left;
  const height = Math.max(...ys) - top;
  const at = (c: number) => [
    30 + ((cities[c][0] - left + (span - width) / 2) / span) * 260, 30 + ((cities[c][1] - top + (span - height) / 2) / span) * 260,
  ];
  return (
    <svg class="tour" viewBox="0 0 320 320" role="img"
      aria-label={tour ? `Tour through ${cities.length} cities: ${tour.map((c) => c + 1).join(", ")}` : `${cities.length} cities, no tour yet`}>
      {tour && <polygon points={tour.map((c) => at(c).join(",")).join(" ")} />}
      {cities.map((_, c) => {
        const [x, y] = at(c);
        return <g key={c}><circle cx={x} cy={y} r="10" /><text x={x} y={y + 3.5}>{c + 1}</text></g>;
      })}
    </svg>
  );
}
