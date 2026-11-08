import { useState } from "react";

import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { type Occurrence, useDevboxSignals } from "./DevboxAgentQuality";

type Filter = "all" | "likely" | "hurt" | "pending";

function minutesBetween(now: number, iso: string): number {
  return Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
}

function agoLabel(minutes: number): string {
  if (minutes < 90) return `${minutes} min ago`;
  if (minutes < 2880) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function bucketOf(now: number, iso: string): string {
  const minutes = minutesBetween(now, iso);
  if (minutes < 60) return "Last hour";
  const d = new Date(iso);
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return "Earlier today";
  const yesterday = new Date(now - 86_400_000);
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return "Earlier this week";
}

function impactVariant(impact: string): "error" | "warning" | "secondary" {
  if (impact === "likely") return "error";
  if (impact === "possible") return "warning";
  return "secondary";
}

function outcomeVariant(outcome: string): "error" | "success" | "secondary" {
  if (outcome === "hurt") return "error";
  if (outcome === "harmless") return "success";
  return "secondary";
}

/**
 * The last 24 hours as one line: every struggle is a tick at the moment it happened (red when it hurt),
 * so gaps and bursts read at a glance. Nothing here is decoration: the x axis is time.
 */
function DayStrip({ items, now }: { items: ReadonlyArray<Occurrence>; now: number }) {
  const width = 288;
  const day = items
    .map((item) => ({ item, ago: minutesBetween(now, item.turn_at) }))
    .filter(({ ago }) => ago < 1440);
  return (
    <div className="flex flex-col gap-1">
      <svg
        viewBox={`0 0 ${width} 22`}
        className="h-9 w-full"
        role="img"
        aria-label="Struggles over the last 24 hours"
      >
        {[0, 6, 12, 18, 24].map((hours) => (
          <line
            key={hours}
            x1={(hours / 24) * width}
            x2={(hours / 24) * width}
            y1={0}
            y2={22}
            className="stroke-border"
            strokeWidth={0.5}
          />
        ))}
        <line x1={0} x2={width} y1={21} y2={21} className="stroke-border" />
        {day.map(({ item, ago }) => {
          const x = width - (ago / 1440) * width;
          const hurt = item.outcome === "hurt";
          return (
            <line
              key={item.id}
              x1={x}
              x2={x}
              y1={hurt ? 3 : 9}
              y2={21}
              strokeWidth={1.5}
              strokeLinecap="round"
              className={hurt ? "stroke-destructive" : "stroke-muted-foreground/60"}
            />
          );
        })}
        <circle cx={width - 1.5} cy={21} r={2} className="fill-foreground" />
      </svg>
      <div className="flex justify-between text-2xs text-muted-foreground">
        <span>24 h ago</span>
        <span>12 h ago</span>
        <span>now</span>
      </div>
    </div>
  );
}

function FeedRow({
  item,
  now,
  onAsk,
}: {
  item: Occurrence;
  now: number;
  onAsk: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const minutes = minutesBetween(now, item.turn_at);
  const fresh = minutesBetween(now, item.seen) < 25 && minutes < 180;
  const outcome = item.outcome || "pending";
  return (
    <div className="flex gap-3 border-t py-2.5 first:border-t-0">
      <div className="flex w-16 shrink-0 flex-col text-right">
        <span className="text-xs font-medium tabular-nums">{clock(item.turn_at)}</span>
        <span className="text-2xs text-muted-foreground">{agoLabel(minutes)}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {fresh ? (
            <Badge variant="info" size="sm">
              New
            </Badge>
          ) : null}
          <span className="text-sm font-medium">{item.customer || "unknown customer"}</span>
          <span className="text-xs text-muted-foreground">{item.agent}</span>
          {item.run_mode && item.run_mode !== "app chat" ? (
            <span className="text-2xs text-muted-foreground">{item.run_mode}</span>
          ) : null}
          <span className="ml-auto flex items-center gap-1">
            <Badge variant={impactVariant(item.impact)} size="sm">
              {item.impact || "none"}
            </Badge>
            <Badge variant={outcomeVariant(outcome)} size="sm">
              {outcome}
            </Badge>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 text-xs">
          <span className="font-mono text-2xs">{item.struggle_key}</span>
          {item.category ? (
            <span className="text-2xs text-muted-foreground">{item.category}</span>
          ) : null}
          {item.known_ticket ? (
            <span className="text-2xs text-muted-foreground">known: {item.known_ticket}</span>
          ) : null}
          {item.case_key ? (
            <span className="text-2xs text-muted-foreground">case {item.case_key}</span>
          ) : null}
          <span className="text-2xs text-muted-foreground">thread {item.thread}</span>
        </div>
        {item.quote ? (
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            className={cn(
              "cursor-pointer text-left text-xs text-muted-foreground [overflow-wrap:anywhere]",
              !open && "line-clamp-2",
            )}
          >
            “{item.quote}”
          </button>
        ) : null}
        {open && item.rules ? (
          <p className="text-2xs text-muted-foreground [overflow-wrap:anywhere]">
            Rules in tension: {item.rules}
          </p>
        ) : null}
        <button
          type="button"
          onClick={() =>
            onAsk(
              `Struggle ${item.struggle_key} at ${item.customer ?? "a customer"} (${item.agent}, thread ${item.thread}, ${clock(item.turn_at)}): did it hurt, and what should we do?`,
            )
          }
          className="w-fit cursor-pointer text-2xs text-muted-foreground hover:text-foreground"
        >
          Ask the chief of staff
        </button>
      </div>
    </div>
  );
}

/** The live feed: struggles as they arrive, newest first, with a plain answer to "was there one in the last hour?". */
export function StruggleFeed({ onAsk }: { onAsk: (text: string) => void }) {
  const data = useDevboxSignals();
  const [filter, setFilter] = useState<Filter>("all");
  if (!data)
    return <p className="text-sm text-muted-foreground">The signals feed is not reachable.</p>;

  const now = new Date(data.generatedAt).getTime();
  const all = data.struggles.recent;
  const lastHour = all.filter((o) => minutesBetween(now, o.turn_at) < 60);
  const last24 = all.filter((o) => minutesBetween(now, o.turn_at) < 1440);
  const hurtHour = lastHour.filter((o) => o.outcome === "hurt").length;
  const ingestAt = data.marks.struggle_tail ?? data.marks.struggle_scan;
  const ingestMin = ingestAt ? minutesBetween(now, ingestAt) : null;
  const ingestTone =
    ingestMin === null
      ? "bg-destructive"
      : ingestMin < 25
        ? "bg-success"
        : ingestMin < 90
          ? "bg-warning"
          : "bg-destructive";
  const newest = all[0];

  const shown = all.filter((o) => {
    if (filter === "likely") return o.impact === "likely";
    if (filter === "hurt") return o.outcome === "hurt";
    if (filter === "pending") return !o.outcome;
    return true;
  });
  const buckets = ["Last hour", "Earlier today", "Yesterday", "Earlier this week"];

  return (
    <div className="flex flex-col gap-4">
      <div
        className={cn(
          "flex flex-col gap-3 rounded-xl border p-4",
          lastHour.length > 0 && "border-warning",
        )}
      >
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-lg font-medium">
            {lastHour.length === 0
              ? "No struggle in the last hour."
              : `${lastHour.length} ${lastHour.length === 1 ? "struggle" : "struggles"} in the last hour${hurtHour > 0 ? `, ${hurtHour} hurt a customer` : ""}.`}
          </h2>
          <span className="text-xs text-muted-foreground">
            {last24.length === 0
              ? "None in the last 24 hours either."
              : `${last24.length} in the last 24 hours.`}
          </span>
        </div>
        <DayStrip items={all} now={now} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>
            {newest
              ? `Newest was ${agoLabel(minutesBetween(now, newest.turn_at))} at ${newest.customer ?? "an unknown customer"} (${newest.struggle_key}).`
              : "Nothing stored yet."}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className={cn("size-1.5 rounded-full", ingestTone)} />
            {ingestMin === null
              ? "Prod was never checked."
              : `Prod checked ${agoLabel(ingestMin)}. A turn shows up 10 to 25 minutes after it happens.`}
          </span>
        </div>
      </div>

      <ToggleGroup
        aria-label="Filter"
        value={[filter]}
        onValueChange={(next) => {
          const value = next[0];
          if (value) setFilter(value as Filter);
        }}
      >
        <Toggle value="all">All</Toggle>
        <Toggle value="likely">Likely impact</Toggle>
        <Toggle value="hurt">Hurt</Toggle>
        <Toggle value="pending">Not judged yet</Toggle>
      </ToggleGroup>

      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No struggles match this filter.</p>
      ) : (
        buckets.map((bucket) => {
          const items = shown.filter((o) => bucketOf(now, o.turn_at) === bucket);
          if (items.length === 0) return null;
          return (
            <section key={bucket}>
              <h3 className="mb-1 flex items-baseline gap-2 text-xs font-medium text-muted-foreground">
                {bucket}
                <span className="text-2xs tabular-nums">{items.length}</span>
              </h3>
              <div className="rounded-xl border px-3">
                {items.map((item) => (
                  <FeedRow key={item.id} item={item} now={now} onAsk={onAsk} />
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
