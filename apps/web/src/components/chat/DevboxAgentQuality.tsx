import { type ReactNode, useEffect, useState } from "react";

import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

/** Server route that forwards the chief of staff's signals feed (see apps/server/src/devboxBoard). */
const DEVBOX_SIGNALS_ROUTE_PATH = "/api/devbox/signals";
const REFRESH_MS = 60_000;

export interface Occurrence {
  readonly id: string;
  readonly turn_at: string;
  readonly thread: string;
  readonly customer: string | null;
  readonly agent: string;
  readonly struggle_key: string;
  readonly category: string | null;
  readonly impact: string;
  readonly run_mode: string | null;
  readonly outcome: string | null;
  readonly severity: string | null;
  readonly case_key: string | null;
  readonly known_ticket: string | null;
  readonly rules: string | null;
  readonly quote: string | null;
  readonly seen: string;
}

interface Agg {
  readonly name: string;
  readonly n30: number;
  readonly n7: number;
  readonly likely: number;
  readonly hurt: number;
  readonly harmless: number;
  readonly threads: number;
  readonly customers: number;
  readonly last: string;
}

interface TrendDay {
  readonly day: string;
  readonly n: number;
  readonly hurt: number;
}

interface CaseRow {
  readonly key: string;
  readonly first_seen: string | null;
  readonly customer: string | null;
  readonly agent: string | null;
  readonly problem: string | null;
  readonly cause: string | null;
  readonly ticket: string | null;
  readonly status: string;
  readonly next_action: string | null;
  readonly tagger_v: string;
  readonly cs_v: string;
}

interface CsRow {
  readonly ticket: string;
  readonly n7: number;
  readonly n30: number;
  readonly customers7: number;
  readonly types: string | null;
  readonly last_signal: string | null;
  readonly ticket_status: string | null;
}

interface Verdict {
  readonly key: string;
  readonly customer: string | null;
  readonly thread: string | null;
  readonly ticket: string | null;
  readonly case_key: string | null;
  readonly struggle: string | null;
  readonly cs: string | null;
  readonly tagger: string | null;
  readonly confidence: string | null;
  readonly evidence: string | null;
  readonly cause: string | null;
  readonly confirm: string | null;
  readonly updated: string;
}

interface Health {
  readonly day: string;
  readonly reviews: number | null;
  readonly tagged: number | null;
  readonly luna_cleared: number | null;
  readonly sol_checked: number | null;
  readonly with_struggles: number | null;
}

interface SignalsData {
  readonly generatedAt: string;
  readonly cases: ReadonlyArray<CaseRow>;
  readonly cs: ReadonlyArray<CsRow>;
  readonly verdicts: ReadonlyArray<Verdict>;
  readonly health: ReadonlyArray<Health>;
  readonly marks: Record<string, string>;
  readonly lane: { readonly finished: string | null; readonly summary: string | null } | null;
  readonly struggles: {
    readonly total30: number;
    readonly byKey: ReadonlyArray<Agg>;
    readonly byCategory: ReadonlyArray<Agg>;
    readonly byAgent: ReadonlyArray<Agg>;
    readonly byRunMode: ReadonlyArray<Agg>;
    readonly byOutcome: ReadonlyArray<Agg>;
    readonly rulesInTension: ReadonlyArray<Agg>;
    /** Newest first. */
    readonly recent: ReadonlyArray<Occurrence>;
    readonly trend: ReadonlyArray<TrendDay>;
  };
  readonly stats: {
    readonly caseStatus: Record<string, number>;
    readonly tagger: Record<string, number>;
    readonly csMonitor: Record<string, number>;
    readonly verdictCs: Record<string, number>;
    readonly verdictTagger: Record<string, number>;
    readonly verdictStruggle: Record<string, number>;
  };
}

async function fetchSignals(signal: AbortSignal): Promise<SignalsData | null> {
  const bearerToken = await readDesktopPrimaryBearerToken().catch(() => null);
  const response = await fetch(resolvePrimaryEnvironmentHttpUrl(DEVBOX_SIGNALS_ROUTE_PATH), {
    credentials: bearerToken ? "omit" : "include",
    ...(bearerToken ? { headers: { authorization: `Bearer ${bearerToken}` } } : {}),
    signal,
  });
  if (!response.ok) return null;
  const body = (await response.json()) as SignalsData;
  return Array.isArray(body.cases) && body.struggles ? body : null;
}

export function useDevboxSignals(): SignalsData | null {
  const [data, setData] = useState<SignalsData | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the signals feed and listens for window focus while mounted
  useEffect(() => {
    let controller = new AbortController();
    const load = () => {
      controller.abort();
      controller = new AbortController();
      fetchSignals(controller.signal)
        .then(setData)
        .catch(() => {});
    };
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, []);
  return data;
}

type Lens = "agents" | "customers";

function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 90) return `${minutes} min ago`;
  if (minutes < 2880) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
}

function sum(record: Record<string, number>): number {
  return Object.values(record).reduce((a, b) => a + b, 0);
}

function Section({
  title,
  hint,
  children,
  className,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border p-3.5", className)}>
      <div className="mb-2.5 flex items-baseline gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        {hint ? <span className="text-2xs text-muted-foreground">{hint}</span> : null}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex min-w-32 flex-1 flex-col rounded-xl border px-4 py-3">
      <span className="text-2xl font-semibold tabular-nums leading-tight">{value}</span>
      <span className="text-2xs text-muted-foreground">{label}</span>
      {sub ? <span className="mt-0.5 text-2xs text-muted-foreground">{sub}</span> : null}
    </div>
  );
}

/** One horizontal bar per row; an optional split colours the hurt part. */
function BarRows({
  rows,
  empty,
  onPick,
}: {
  rows: ReadonlyArray<Agg>;
  empty: string;
  onPick?: (row: Agg) => void;
}) {
  const max = Math.max(1, ...rows.map((row) => row.n30));
  if (rows.length === 0) return <p className="text-xs text-muted-foreground">{empty}</p>;
  return (
    <div className="flex flex-col gap-1.5">
      {rows.map((row) => (
        <button
          key={row.name}
          type="button"
          onClick={() => onPick?.(row)}
          className="group flex flex-col gap-0.5 rounded-sm text-left hover:bg-accent/40"
        >
          <span className="flex items-baseline gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate">{row.name}</span>
            <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
              {row.n7} this week, {row.n30} in 30 days, {row.customers} customers
            </span>
          </span>
          <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <span
              className="h-full bg-destructive"
              style={{ width: `${(row.hurt / max) * 100}%` }}
            />
            <span
              className="h-full bg-muted-foreground/50"
              style={{ width: `${((row.n30 - row.hurt) / max) * 100}%` }}
            />
          </span>
        </button>
      ))}
    </div>
  );
}

/** 30 days of struggles per day; the hurt share is drawn on top. */
function TrendChart({ trend, now }: { trend: ReadonlyArray<TrendDay>; now: number }) {
  if (trend.length === 0) {
    return <p className="text-xs text-muted-foreground">No history stored yet.</p>;
  }
  const byDay = new Map(trend.map((entry) => [entry.day, entry]));
  const days: TrendDay[] = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now - i * 86_400_000).toISOString().slice(0, 10);
    days.push(byDay.get(d) ?? { day: d, n: 0, hurt: 0 });
  }
  const max = Math.max(1, ...days.map((entry) => entry.n));
  const w = 10;
  return (
    <svg
      viewBox={`0 0 ${days.length * w} 64`}
      className="h-20 w-full"
      role="img"
      aria-label="Struggles per day"
    >
      {days.map((entry, index) => {
        const h = (entry.n / max) * 56;
        const hh = (entry.hurt / max) * 56;
        return (
          <g key={entry.day}>
            <title>{`${entry.day}: ${entry.n} struggles, ${entry.hurt} hurt`}</title>
            <rect
              x={index * w + 1}
              y={60 - h}
              width={w - 3}
              height={Math.max(h, entry.n ? 1 : 0)}
              className="fill-muted-foreground/40"
              rx={1}
            />
            <rect
              x={index * w + 1}
              y={60 - hh}
              width={w - 3}
              height={hh}
              className="fill-destructive"
              rx={1}
            />
          </g>
        );
      })}
      <line x1={0} x2={days.length * w} y1={61} y2={61} className="stroke-border" />
    </svg>
  );
}

/** A stacked bar for a verdict tally, with the counts under it. */
function Tally({
  title,
  counts,
  tone,
}: {
  title: string;
  counts: Record<string, number>;
  tone: Record<string, string>;
}) {
  const total = Math.max(1, sum(counts));
  const entries = Object.entries(counts).filter(([, n]) => n > 0);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="font-medium">{title}</span>
        <span className="text-2xs text-muted-foreground">{sum(counts)} cases</span>
      </div>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
        {entries.map(([name, n]) => (
          <span
            key={name}
            className={cn("h-full", tone[name] ?? "bg-muted-foreground/40")}
            style={{ width: `${(n / total) * 100}%` }}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
        {entries.map(([name, n]) => (
          <span key={name} className="inline-flex items-center gap-1">
            <span className={cn("size-1.5 rounded-full", tone[name] ?? "bg-muted-foreground/40")} />
            {name} {n}
          </span>
        ))}
      </div>
    </div>
  );
}

const GOOD = "bg-success";
const MID = "bg-warning";
const BAD = "bg-destructive";
const TAGGER_TONE: Record<string, string> = {
  caught: GOOD,
  partial: MID,
  missed: BAD,
  "not tagged": "bg-muted-foreground/60",
  "n/a": "bg-muted-foreground/30",
};
const CS_TONE: Record<string, string> = {
  escalated: GOOD,
  confirmed: GOOD,
  dismissed: MID,
  "false-positive": MID,
  missed: BAD,
  quiet: "bg-muted-foreground/60",
  "not flagged": "bg-muted-foreground/60",
  unverified: "bg-muted-foreground/60",
  "n/a": "bg-muted-foreground/30",
  other: "bg-muted-foreground/40",
};

function Chip({
  label,
  value,
  tone,
}: {
  label: string;
  value: string | null;
  tone: Record<string, string>;
}) {
  if (!value) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-2xs">
      <span className={cn("size-1.5 rounded-full", tone[value] ?? "bg-muted-foreground/40")} />
      <span className="text-muted-foreground">{label}</span> {value}
    </span>
  );
}

const STRUGGLE_TONE: Record<string, string> = {
  hurt: BAD,
  harmless: GOOD,
  unclear: "bg-muted-foreground/60",
};

function VerdictRow({ verdict, onAsk }: { verdict: Verdict; onAsk: (text: string) => void }) {
  return (
    <div className="flex flex-col gap-1 border-t py-2.5 first:border-t-0">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-medium">
          {verdict.customer || verdict.case_key || verdict.key}
        </span>
        {verdict.thread ? (
          <span className="text-2xs text-muted-foreground">{verdict.thread}</span>
        ) : null}
        {verdict.ticket ? (
          <span className="text-2xs text-muted-foreground">{verdict.ticket}</span>
        ) : null}
        <span className="ml-auto text-2xs text-muted-foreground">
          {verdict.confidence ? `${verdict.confidence}, ` : ""}
          {ago(verdict.updated)}
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Chip label="struggle" value={verdict.struggle} tone={STRUGGLE_TONE} />
        <Chip label="CS Monitor" value={verdict.cs} tone={CS_TONE} />
        <Chip label="tagger" value={verdict.tagger} tone={TAGGER_TONE} />
      </div>
      {verdict.evidence ? (
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{verdict.evidence}</p>
      ) : null}
      {verdict.cause ? (
        <p className="text-xs [overflow-wrap:anywhere]">
          <span className="text-muted-foreground">Likely cause: </span>
          {verdict.cause}
          {verdict.confirm ? (
            <span className="text-muted-foreground"> To confirm: {verdict.confirm}</span>
          ) : null}
        </p>
      ) : null}
      <button
        type="button"
        onClick={() =>
          onAsk(
            `Struggle cross-check ${verdict.customer ?? ""} ${verdict.thread ?? verdict.key}: struggle ${verdict.struggle}, CS Monitor ${verdict.cs}, tagger ${verdict.tagger}. What should I do about it?`,
          )
        }
        className="w-fit cursor-pointer text-2xs text-muted-foreground hover:text-foreground"
      >
        Ask the chief of staff
      </button>
    </div>
  );
}

function CaseRows({
  cases,
  onAsk,
}: {
  cases: ReadonlyArray<CaseRow>;
  onAsk: (text: string) => void;
}) {
  if (cases.length === 0) return <p className="text-xs text-muted-foreground">No open cases.</p>;
  return (
    <div className="flex flex-col">
      {cases.map((c) => (
        <div key={c.key} className="flex flex-col gap-0.5 border-t py-2 first:border-t-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium">{c.key}</span>
            <Badge size="sm" variant={c.status === "open" ? "warning" : "secondary"}>
              {c.status}
            </Badge>
            <span className="text-2xs text-muted-foreground">{c.customer}</span>
            {c.ticket ? <span className="text-2xs text-muted-foreground">{c.ticket}</span> : null}
            <span className="ml-auto flex gap-1">
              <Chip label="tagger" value={c.tagger_v} tone={TAGGER_TONE} />
              <Chip label="CS" value={c.cs_v} tone={CS_TONE} />
            </span>
          </div>
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.problem}</p>
          {c.cause ? (
            <p className="text-2xs text-muted-foreground [overflow-wrap:anywhere]">
              Cause: {c.cause}
            </p>
          ) : null}
          {c.next_action ? (
            <p className="text-2xs [overflow-wrap:anywhere]">Next: {c.next_action}</p>
          ) : null}
          <button
            type="button"
            onClick={() =>
              onAsk(`Struggle case ${c.key} (${c.status}, ${c.customer}): what is the next step?`)
            }
            className="w-fit cursor-pointer text-2xs text-muted-foreground hover:text-foreground"
          >
            Ask the chief of staff
          </button>
        </div>
      ))}
    </div>
  );
}

function CsTable({ rows }: { rows: ReadonlyArray<CsRow> }) {
  const shown = rows.filter((r) => r.n7 > 0).slice(0, 12);
  if (shown.length === 0)
    return <p className="text-xs text-muted-foreground">No CS Monitor signals this week.</p>;
  const max = Math.max(1, ...shown.map((r) => r.n7));
  return (
    <div className="flex flex-col gap-1.5">
      {shown.map((r) => (
        <a
          key={r.ticket}
          href={`https://linear.app/boldstream/issue/${r.ticket}`}
          target="_blank"
          rel="noreferrer"
          className="flex flex-col gap-0.5 rounded-sm hover:bg-accent/40"
        >
          <span className="flex items-baseline gap-2 text-xs">
            <span className="font-medium">{r.ticket}</span>
            <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
              {r.types}
            </span>
            <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
              {r.n7} this week, {r.n30} in 30 days, {r.customers7} customers
              {r.ticket_status ? `, ticket ${r.ticket_status}` : ""}
            </span>
          </span>
          <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <span className="h-full bg-warning" style={{ width: `${(r.n7 / max) * 100}%` }} />
          </span>
        </a>
      ))}
    </div>
  );
}

/** The Agent quality view: where the models struggle, and what the customers got. */
export function AgentQualityPanel({ onAsk }: { onAsk: (text: string) => void }) {
  const data = useDevboxSignals();
  const [lens, setLens] = useState<Lens>("agents");
  if (!data) {
    return <p className="text-sm text-muted-foreground">The signals feed is not reachable.</p>;
  }
  const s = data.struggles;
  const now = new Date(data.generatedAt).getTime();
  const hurt = s.byOutcome.find((o) => o.name === "hurt")?.n30 ?? 0;
  const judged = hurt + (s.byOutcome.find((o) => o.name === "harmless")?.n30 ?? 0);
  const last7 = s.trend.filter((d) => now - new Date(d.day).getTime() < 7 * 86_400_000);
  const n7 = last7.reduce((a, d) => a + d.n, 0);
  const openCases = data.cases.filter((c) => c.status === "open" || c.status === "investigating");
  const health = data.health[0];
  const taggerCaught = data.stats.tagger.caught ?? 0;
  const taggerTotal =
    (data.stats.tagger.caught ?? 0) +
    (data.stats.tagger.partial ?? 0) +
    (data.stats.tagger.missed ?? 0);
  const csTotal =
    (data.stats.csMonitor.escalated ?? 0) +
    (data.stats.csMonitor.dismissed ?? 0) +
    (data.stats.csMonitor.missed ?? 0);
  const csCaught = data.stats.csMonitor.escalated ?? 0;
  const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "-");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3">
        <Stat label="Struggles, 7 days" value={String(n7)} sub={`${s.total30} in 30 days`} />
        <Stat
          label="Hurt customers"
          value={pct(hurt, judged)}
          sub={judged > 0 ? `${hurt} of ${judged} judged` : "no outcomes stored yet"}
        />
        <Stat
          label="Open cases"
          value={String(openCases.length)}
          sub={`${data.cases.length} tracked in total`}
        />
        <Stat
          label="Tagger caught"
          value={pct(taggerCaught, taggerTotal)}
          sub={`${taggerCaught} of ${taggerTotal} cases, tracker`}
        />
        <Stat
          label="CS Monitor caught"
          value={pct(csCaught, csTotal)}
          sub={`${csCaught} of ${csTotal} cases, tracker`}
        />
        <Stat
          label="Last prod scan"
          value={ago(data.marks.struggle_scan)}
          sub={`CS scan ${ago(data.marks.cs_scan)}`}
        />
      </div>
      <ToggleGroup
        aria-label="Lens"
        value={[lens]}
        onValueChange={(next) => {
          const value = next[0];
          if (value) setLens(value as Lens);
        }}
      >
        <Toggle value="agents">Where agents struggle</Toggle>
        <Toggle value="customers">What customers got</Toggle>
      </ToggleGroup>

      {lens === "agents" ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <Section
            title="Struggles per day"
            hint="last 30 days, hurt in red"
            className="lg:col-span-2"
          >
            <TrendChart trend={s.trend} now={now} />
          </Section>
          <Section
            title="Which struggles"
            hint="by key, worst this week first; red = hurt a customer"
          >
            <BarRows
              rows={s.byKey}
              empty="No struggles stored yet. The next prod scan fills this."
            />
          </Section>
          <Section title="Which agents" hint="prompt that carried the turn">
            <BarRows rows={s.byAgent} empty="No struggles stored yet." />
          </Section>
          <Section
            title="Run mode"
            hint="unattended gates are run-mode effects, not instruction problems"
          >
            <BarRows rows={s.byRunMode} empty="No struggles stored yet." />
          </Section>
          <Section title="Category">
            <BarRows rows={s.byCategory} empty="No categories stored yet." />
          </Section>
          {s.rulesInTension.length > 0 ? (
            <Section
              title="Rules in tension"
              hint="instructions that keep clashing"
              className="lg:col-span-2"
            >
              <BarRows rows={s.rulesInTension} empty="" />
            </Section>
          ) : null}
          <Section
            title="Tagger coverage"
            hint={health ? `reviews on ${health.day}` : "no health stored yet"}
          >
            {health && health.reviews ? (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <span className="text-muted-foreground">Reviews</span>
                <span className="tabular-nums">{health.reviews}</span>
                <span className="text-muted-foreground">Tagged</span>
                <span className="tabular-nums">{health.tagged}</span>
                <span className="text-muted-foreground">Cleared by Luna</span>
                <span className="tabular-nums">{health.luna_cleared}</span>
                <span className="text-muted-foreground">Checked by Sol</span>
                <span className="tabular-nums">{health.sol_checked}</span>
                <span className="text-muted-foreground">With struggles</span>
                <span className="tabular-nums">{health.with_struggles}</span>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Stored by the next prod scan.</p>
            )}
          </Section>
          <Section title="Fix pipeline" hint="case status, from the tracker">
            <Tally
              title="Cases"
              counts={data.stats.caseStatus}
              tone={{
                open: BAD,
                investigating: MID,
                ticketed: MID,
                known: "bg-muted-foreground/60",
                closed: GOOD,
                "no-action": "bg-muted-foreground/30",
              }}
            />
          </Section>
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          <Section
            title="Who was right"
            hint="tracker verdicts over all cases"
            className="lg:col-span-2"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Tally title="Struggle tagger" counts={data.stats.tagger} tone={TAGGER_TONE} />
              <Tally title="CS Monitor" counts={data.stats.csMonitor} tone={CS_TONE} />
            </div>
            {Object.keys(data.stats.verdictCs).length > 0 ? (
              <div className="mt-3 grid gap-4 border-t pt-3 sm:grid-cols-3">
                <Tally
                  title="Lane cross-checks: struggle"
                  counts={data.stats.verdictStruggle}
                  tone={STRUGGLE_TONE}
                />
                <Tally
                  title="Lane cross-checks: CS Monitor"
                  counts={data.stats.verdictCs}
                  tone={CS_TONE}
                />
                <Tally
                  title="Lane cross-checks: tagger"
                  counts={data.stats.verdictTagger}
                  tone={TAGGER_TONE}
                />
              </div>
            ) : null}
          </Section>
          <Section
            title="Cross-check board"
            hint="struggle against CS Monitor against tagger, per thread"
            className="lg:col-span-2"
          >
            {data.verdicts.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No cross-checks stored yet. The signals lane writes them.
              </p>
            ) : (
              data.verdicts
                .slice(0, 12)
                .map((v) => <VerdictRow key={v.key} verdict={v} onAsk={onAsk} />)
            )}
          </Section>
          <Section title="Open cases" hint={`${openCases.length} need a decision`}>
            <CaseRows cases={openCases.slice(0, 8)} onAsk={onAsk} />
          </Section>
          <Section
            title="CS Monitor by ticket"
            hint="signals this week; their label is a claim, not a cause"
          >
            <CsTable rows={data.cs} />
          </Section>
        </div>
      )}
    </div>
  );
}
