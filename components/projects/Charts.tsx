"use client";

// Stats charts on Chart.js v4, the design system's charting library.
// Chrome follows DESIGN-SYSTEM.md "Chart chrome & marks": no axis borders, the
// value axis is the only gridline (Neutral-3 hairline), 12px Neutral-5 ticks,
// white tooltip with a Neutral-3 border, legend bottom-left with round swatches,
// bars capped at 20px (horizontal) / 24px (vertical) with a 4px rounded end.
// Every chart has a "View as table" toggle with the same numbers.

import { useEffect, useRef, useState } from "react";
import { BarController, BarElement, CategoryScale, Chart, Legend, LinearScale, Tooltip, type ChartConfiguration } from "chart.js";
import { Table as TableIcon, ChartBar } from "@phosphor-icons/react";

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

/** Series colours: Water/Navy first (single series), Fire/Orange second. Validated for colour-blind separation and 3:1 contrast. */
export const SERIES = ["#1473E6", "#FF5825"];
const INK = "#080808";
const MUTED = "#5a5a5a";
const GRID = "#d8d8d8";
const hover = (c: string) => `color-mix(in srgb, ${c} 85%, ${INK})`;

export type Series = { label: string; values: number[]; color?: string };

export function BarChart({
  title,
  desc,
  labels,
  series,
  horizontal,
  format = (n) => n.toLocaleString("en-MY"),
  height,
  tableHead,
}: {
  title: string;
  desc?: string;
  labels: string[];
  series: Series[];
  horizontal?: boolean;
  format?: (n: number) => string;
  height?: number;
  /** Column title for the labels in the table view. */
  tableHead?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [table, setTable] = useState(false);
  // Redraw only when the numbers change, not on every render.
  const key = JSON.stringify([labels, series, horizontal]);
  const fmt = useRef(format);
  useEffect(() => {
    fmt.current = format;
  });
  const h = height ?? (horizontal ? Math.max(180, labels.length * (series.length > 1 ? 44 : 32) + 48) : 240);

  useEffect(() => {
    if (table || !canvas.current) return;
    const font = { family: getComputedStyle(document.body).fontFamily, size: 12, weight: 400 as const };
    const value = horizontal ? "x" : "y";
    const category = horizontal ? "y" : "x";
    const config: ChartConfiguration<"bar"> = {
      type: "bar",
      data: {
        labels,
        datasets: series.map((s, i) => {
          const color = s.color ?? SERIES[i] ?? SERIES[0];
          return {
            label: s.label,
            data: s.values,
            backgroundColor: color,
            hoverBackgroundColor: hover(color),
            borderRadius: horizontal ? { topRight: 4, bottomRight: 4 } : { topLeft: 4, topRight: 4 },
            borderSkipped: "start",
            maxBarThickness: horizontal ? 20 : 24,
            categoryPercentage: series.length > 1 ? 0.7 : 0.8,
            barPercentage: series.length > 1 ? 0.9 : 0.85,
          };
        }),
      },
      options: {
        indexAxis: horizontal ? "y" : "x",
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 400 },
        interaction: { mode: "index", intersect: false, axis: category as "x" | "y" },
        scales: {
          [category]: { border: { display: false }, grid: { display: false }, ticks: { color: MUTED, font, autoSkip: !horizontal, maxRotation: 0 } },
          [value]: { beginAtZero: true, border: { display: false }, grid: { color: GRID, lineWidth: 1 }, ticks: { color: MUTED, font, precision: 0, callback: (v) => fmt.current(Number(v)) } },
        },
        plugins: {
          legend: {
            display: series.length > 1,
            position: "bottom",
            align: "start",
            labels: { color: MUTED, font, usePointStyle: true, pointStyle: "circle", boxWidth: 10, boxHeight: 10, padding: 16 },
          },
          tooltip: {
            backgroundColor: "#ffffff",
            borderColor: GRID,
            borderWidth: 1,
            cornerRadius: 8,
            padding: 10,
            titleColor: INK,
            bodyColor: MUTED,
            titleFont: { ...font, size: 13, weight: 700 },
            bodyFont: { ...font, size: 12 },
            usePointStyle: true,
            boxWidth: 8,
            boxHeight: 8,
            callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${fmt.current(Number(ctx.raw))}` },
          },
        },
      },
    };
    const chart = new Chart(canvas.current, config);
    return () => chart.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, key]);

  return (
    <div className="panel chart-card">
      <div className="chart-head">
        <div style={{ minWidth: 0 }}>
          <h3>{title}</h3>
          {desc && <p className="meta">{desc}</p>}
        </div>
        <button type="button" className="btn btn-secondary btn-sm" aria-pressed={table} onClick={() => setTable(!table)}>
          {table ? <ChartBar /> : <TableIcon />} {table ? "View as chart" : "View as table"}
        </button>
      </div>
      {table ? (
        <div className="chart-table" style={{ minHeight: h }}>
          <table>
            <thead>
              <tr>
                <th>{tableHead ?? ""}</th>
                {series.map((s) => (
                  <th key={s.label} style={{ textAlign: "right" }}>
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.map((l, i) => (
                <tr key={l}>
                  <td>{l}</td>
                  {series.map((s) => (
                    <td key={s.label} style={{ textAlign: "right" }}>
                      {format(s.values[i] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart-canvas" style={{ height: h }}>
          <canvas ref={canvas} role="img" aria-label={`${title}. ${labels.map((l, i) => `${l}: ${series.map((s) => format(s.values[i] ?? 0)).join(", ")}`).join("; ")}`} />
        </div>
      )}
    </div>
  );
}
