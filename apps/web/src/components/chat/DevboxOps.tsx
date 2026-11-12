import { BellOffIcon, ActivityIcon, ExternalLinkIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { cn } from "../../lib/utils";
import { SidebarHeaderIconButton } from "../sidebar/SidebarThreadHeader";
import { Badge } from "../ui/badge";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { AgentQualityPanel } from "./DevboxAgentQuality";
import { buildOpsPrompt } from "./DevboxPrompts";
import { StruggleFeed } from "./DevboxStruggleFeed";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

/** Server route that forwards the chief of staff's ops board (see apps/server/src/devboxBoard). */
const DEVBOX_OPS_ROUTE_PATH = "/api/devbox/ops";
const REFRESH_MS = 60_000;

type OpsStatus = "OK" | "WARN" | "FAIL" | "UNKNOWN";

interface OpsItem {
  readonly label: string;
  readonly sub?: string | null;
  readonly url?: string | null;
}

interface OpsCheck {
  readonly source: string;
  readonly key: string;
  readonly status: OpsStatus;
  readonly severity: string | null;
  readonly summary: string | null;
  readonly url: string | null;
  readonly owner: string | null;
  readonly origin: string | null;
  readonly age_min: number;
  readonly stale: boolean;
  /** Set in the browser: Marcus muted this check and it has not got worse since. */
  readonly muted?: boolean;
  readonly muteUntil?: number;
  /** Optional list the check carries, shown as link rows (PRs, tickets, cases). Sentry rows also carry
   *  their 7-day numbers and last production event (written by the chief of staff's sentry lane). */
  readonly detail?: {
    readonly items: ReadonlyArray<OpsItem>;
    readonly events_7d?: number;
    readonly users_7d?: number;
    readonly last_prod?: string;
  } | null;
}

interface OpsData {
  readonly checks: ReadonlyArray<OpsCheck>;
  /** Up to five problems, worst first. */
  readonly top: ReadonlyArray<OpsCheck>;
  readonly generatedAt: string;
}

const SOURCE_LABELS: Record<string, string> = {
  prs: "Pull requests",
  vercel: "Vercel",
  supabase: "Supabase",
  ci: "CI",
  sentry: "Sentry",
  struggles: "Struggles",
  "cs-monitor": "CS Monitor",
};

type OpsTab = "overview" | "code" | "infra" | "monitoring" | "struggles" | "stats";

/** The tabs group the sources the way Marcus works: reviews and CI, hosting, watching customers. */
const AREAS: ReadonlyArray<{ id: Exclude<OpsTab, "overview">; label: string; sources: string[] }> =
  [
    { id: "code", label: "Code", sources: ["prs", "ci"] },
    { id: "infra", label: "Infra", sources: ["vercel", "supabase"] },
    { id: "monitoring", label: "Sentry", sources: ["sentry"] },
    { id: "struggles", label: "Struggles", sources: ["struggles"] },
    { id: "stats", label: "Stats", sources: ["cs-monitor"] },
  ];

type MutePreset = "1h" | "4h" | "tomorrow" | "week";

interface Mute {
  readonly until: number;
  readonly status: string;
  readonly severity: string;
}

const MUTES_KEY = "devbox-ops-mutes";

function readMutes(): Record<string, Mute> {
  try {
    return JSON.parse(window.localStorage.getItem(MUTES_KEY) ?? "{}") as Record<string, Mute>;
  } catch {
    return {};
  }
}

function writeMutes(mutes: Record<string, Mute>): void {
  try {
    window.localStorage.setItem(MUTES_KEY, JSON.stringify(mutes));
  } catch {
    // Private window or blocked storage: the mute just lasts until the page reloads.
  }
}

function muteUntil(preset: MutePreset): number {
  const now = Date.now();
  if (preset === "1h") return now + 3_600_000;
  if (preset === "4h") return now + 4 * 3_600_000;
  if (preset === "week") return now + 7 * 86_400_000;
  const morning = new Date(now);
  morning.setHours(7, 0, 0, 0);
  if (morning.getTime() <= now) morning.setDate(morning.getDate() + 1);
  return morning.getTime();
}

const MUTE_CHOICES: ReadonlyArray<{ preset: MutePreset; label: string }> = [
  { preset: "1h", label: "Mute for 1 hour" },
  { preset: "4h", label: "Mute for 4 hours" },
  { preset: "tomorrow", label: "Mute until 07:00" },
  { preset: "week", label: "Mute for a week" },
];

const STATUS_ORDER: ReadonlyArray<OpsStatus> = ["FAIL", "WARN", "UNKNOWN", "OK"];

async function fetchOps(signal: AbortSignal): Promise<OpsData | null> {
  const bearerToken = await readDesktopPrimaryBearerToken().catch(() => null);
  const response = await fetch(resolvePrimaryEnvironmentHttpUrl(DEVBOX_OPS_ROUTE_PATH), {
    credentials: bearerToken ? "omit" : "include",
    ...(bearerToken ? { headers: { authorization: `Bearer ${bearerToken}` } } : {}),
    signal,
  });
  if (!response.ok) return null;
  const body = (await response.json()) as OpsData;
  return Array.isArray(body.checks) && Array.isArray(body.top) ? body : null;
}

function useDevboxOps(): OpsData | null {
  const [ops, setOps] = useState<OpsData | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the ops board service and listens for window focus while mounted
  useEffect(() => {
    let controller = new AbortController();
    const load = () => {
      controller.abort();
      controller = new AbortController();
      fetchOps(controller.signal)
        .then(setOps)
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
  return ops;
}

function statusVariant(status: OpsStatus): "success" | "warning" | "error" | "secondary" {
  if (status === "OK") return "success";
  if (status === "WARN") return "warning";
  if (status === "FAIL") return "error";
  return "secondary";
}

function dotClass(status: OpsStatus): string {
  if (status === "OK") return "bg-success";
  if (status === "WARN") return "bg-warning";
  if (status === "FAIL") return "bg-destructive";
  return "bg-muted-foreground/60";
}

/** A stale row counts as unknown: its source stopped reporting. */
function effectiveStatus(check: OpsCheck): OpsStatus {
  return check.stale && check.status === "OK" ? "UNKNOWN" : check.status;
}

function agoLabel(minutes: number): string {
  if (minutes < 90) return `${minutes} min ago`;
  if (minutes < 2880) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / 1440)} d ago`;
}

function worstStatus(checks: ReadonlyArray<OpsCheck>): OpsStatus {
  for (const status of STATUS_ORDER) {
    if (checks.some((check) => !check.muted && effectiveStatus(check) === status)) return status;
  }
  return "OK";
}

function checkKey(check: OpsCheck): string {
  return `${check.source}/${check.key}`;
}

interface MuteActions {
  readonly onMute: (check: OpsCheck, preset: MutePreset) => void;
  readonly onUnmute: (check: OpsCheck) => void;
}

function CheckActions({
  check,
  onAsk,
  mute,
}: {
  check: OpsCheck;
  onAsk: (check: OpsCheck) => void;
  mute: MuteActions;
}) {
  return (
    <div className="flex items-center gap-3 text-2xs text-muted-foreground">
      <span className={cn(check.stale && "text-warning-foreground")}>
        {check.stale ? "Stale, " : ""}checked {agoLabel(check.age_min)}
        {check.origin ? ` (${check.origin})` : ""}
      </span>
      {check.url ? (
        <a
          href={check.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 hover:text-foreground"
        >
          Evidence <ExternalLinkIcon className="size-3" />
        </a>
      ) : null}
      <button
        type="button"
        onClick={() => onAsk(check)}
        className="inline-flex cursor-pointer items-center gap-0.5 hover:text-foreground"
      >
        Copy prompt for an agent <CopyIcon className="size-3" />
      </button>
      {check.muted ? (
        <button
          type="button"
          onClick={() => mute.onUnmute(check)}
          className="inline-flex cursor-pointer items-center gap-0.5 hover:text-foreground"
        >
          Muted until{" "}
          {new Date(check.muteUntil ?? 0).toLocaleString([], {
            weekday: "short",
            hour: "2-digit",
            minute: "2-digit",
          })}
          , unmute
        </button>
      ) : check.status !== "OK" ? (
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                aria-label="Mute this check for a while"
                className="inline-flex cursor-pointer items-center gap-0.5 hover:text-foreground"
              />
            }
          >
            Mute <BellOffIcon className="size-3" />
          </MenuTrigger>
          <MenuPopup align="end">
            {MUTE_CHOICES.map((choice) => (
              <MenuItem key={choice.preset} onClick={() => mute.onMute(check, choice.preset)}>
                {choice.label}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </div>
  );
}

const SEVERITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2 };

/** "source-file-context-mismatch" -> "Source file context mismatch". */
function problemLabel(key: string): string {
  const words = key.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function sinceLabel(iso: string | undefined): string {
  if (!iso) return "-";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return "-";
  return agoLabel(Math.max(0, Math.round(ms / 60_000)));
}

/** Most important first: muted last, then P0/P1/P2, then users hit, then events. */
function sentryOrder(a: OpsCheck, b: OpsCheck): number {
  if (Boolean(a.muted) !== Boolean(b.muted)) return a.muted ? 1 : -1;
  const sev = (SEVERITY_RANK[a.severity ?? ""] ?? 3) - (SEVERITY_RANK[b.severity ?? ""] ?? 3);
  if (sev !== 0) return sev;
  const users = (b.detail?.users_7d ?? -1) - (a.detail?.users_7d ?? -1);
  if (users !== 0) return users;
  return (b.detail?.events_7d ?? -1) - (a.detail?.events_7d ?? -1);
}

/** The Sentry tab as one table, most important first; a row opens its summary, issues and actions. */
function SentryTable({
  checks,
  onAsk,
  mute,
}: {
  checks: ReadonlyArray<OpsCheck>;
  onAsk: (check: OpsCheck) => void;
  mute: MuteActions;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const rows = [...checks].sort(sentryOrder);
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[640px] text-left text-xs">
        <thead className="border-b bg-muted/40 text-2xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Priority</th>
            <th className="px-3 py-2 font-medium">Problem</th>
            <th className="px-3 py-2 text-right font-medium">Users 7d</th>
            <th className="px-3 py-2 text-right font-medium">Events 7d</th>
            <th className="px-3 py-2 font-medium">Last seen</th>
            <th className="px-3 py-2 font-medium">Ticket</th>
            <th className="px-3 py-2 font-medium">Owner</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((check) => {
            const key = checkKey(check);
            const status = effectiveStatus(check);
            const ticket = check.summary?.match(/\bBOL-\d+\b/)?.[0];
            const isOpen = open === key;
            const items = check.detail?.items ?? [];
            return [
              <tr
                key={key}
                onClick={() => setOpen(isOpen ? null : key)}
                className={cn(
                  "cursor-pointer hover:bg-accent/40",
                  isOpen && "bg-accent/30",
                  check.muted && "opacity-60",
                )}
              >
                <td className="px-3 py-2">
                  <Badge variant={statusVariant(status)} size="sm">
                    {check.severity || status}
                  </Badge>
                </td>
                <td className="px-3 py-2 font-medium">{problemLabel(check.key)}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {check.detail?.users_7d ?? "-"}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {check.detail?.events_7d ?? "-"}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                  {sinceLabel(check.detail?.last_prod)}
                </td>
                <td className="px-3 py-2">
                  {ticket ? (
                    <a
                      href={`https://linear.app/boldstream/issue/${ticket}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => event.stopPropagation()}
                      className="hover:underline"
                    >
                      {ticket}
                    </a>
                  ) : (
                    <span className="text-muted-foreground">none</span>
                  )}
                </td>
                <td className="px-3 py-2 text-muted-foreground">{check.owner || "-"}</td>
              </tr>,
              isOpen ? (
                <tr key={`${key}:open`} className="bg-accent/10">
                  <td colSpan={7} className="px-3 py-3">
                    <div className="flex flex-col gap-2">
                      {check.summary ? (
                        <p className="text-xs [overflow-wrap:anywhere]">{check.summary}</p>
                      ) : null}
                      {items.length > 0 ? (
                        <ul className="flex flex-col gap-0.5">
                          {items.map((item) => (
                            <li key={item.label} className="text-2xs">
                              {item.url ? (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="hover:underline"
                                >
                                  {item.label}
                                </a>
                              ) : (
                                item.label
                              )}
                              {item.sub ? (
                                <span className="text-muted-foreground"> - {item.sub}</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <CheckActions check={check} onAsk={onAsk} mute={mute} />
                    </div>
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Counter tile at the top: how many checks sit in each state. */
function StatTile({ status, count }: { status: OpsStatus; count: number }) {
  return (
    <div
      className={cn(
        "flex flex-1 items-center gap-3 rounded-xl border px-4 py-3",
        count === 0 && "opacity-50",
      )}
    >
      <span className={cn("size-2.5 shrink-0 rounded-full", dotClass(status))} />
      <div className="flex flex-col leading-tight">
        <span className="text-2xl font-semibold tabular-nums">{count}</span>
        <span className="text-2xs text-muted-foreground">{status}</span>
      </div>
    </div>
  );
}

/** Alert card for one of the worst problems: summary visible, evidence and ask one click away. */
function AlertCard({
  check,
  onAsk,
  mute,
}: {
  check: OpsCheck;
  onAsk: (check: OpsCheck) => void;
  mute: MuteActions;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border p-3.5">
      <div className="flex items-center gap-2">
        <Badge variant={statusVariant(effectiveStatus(check))} size="sm">
          {effectiveStatus(check)}
        </Badge>
        {check.severity ? (
          <span className="text-2xs text-muted-foreground">{check.severity}</span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-right text-xs font-medium">
          {SOURCE_LABELS[check.source] ?? check.source} / {check.key}
        </span>
      </div>
      <p className="line-clamp-4 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {check.summary}
      </p>
      <div className="mt-auto">
        <CheckActions check={check} onAsk={onAsk} mute={mute} />
      </div>
    </div>
  );
}

/** One check with everything: summary, its list of PRs/tickets/cases, evidence and the ask. */
function CheckCard({
  check,
  onAsk,
  mute,
}: {
  check: OpsCheck;
  onAsk: (check: OpsCheck) => void;
  mute: MuteActions;
}) {
  const status = effectiveStatus(check);
  const items = check.detail?.items ?? [];
  return (
    <div className={cn("flex flex-col gap-2 rounded-xl border p-3.5", check.muted && "opacity-60")}>
      <div className="flex items-center gap-2">
        <span className={cn("size-2 shrink-0 rounded-full", dotClass(status))} />
        <h4 className="min-w-0 flex-1 truncate text-sm font-medium">{check.key}</h4>
        {check.severity ? (
          <span className="text-2xs text-muted-foreground">{check.severity}</span>
        ) : null}
        <Badge variant={statusVariant(status)} size="sm">
          {status}
        </Badge>
      </div>
      {check.summary ? (
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{check.summary}</p>
      ) : null}
      {items.length > 0 ? (
        <ul className="flex flex-col divide-y rounded-lg border">
          {items.map((item) => {
            const body = (
              <>
                <span className="block truncate text-xs">{item.label}</span>
                {item.sub ? (
                  <span className="block truncate text-2xs text-muted-foreground">{item.sub}</span>
                ) : null}
              </>
            );
            return (
              <li key={item.label} className="min-w-0">
                {item.url ? (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block px-2.5 py-1.5 hover:bg-accent/50"
                  >
                    {body}
                  </a>
                ) : (
                  <div className="px-2.5 py-1.5">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="mt-auto pt-1">
        <CheckActions check={check} onAsk={onAsk} mute={mute} />
      </div>
    </div>
  );
}

/** Overview tile for one area: health at a glance; a click opens the area's tab. */
function AreaTile({
  label,
  checks,
  onOpen,
}: {
  label: string;
  checks: ReadonlyArray<OpsCheck>;
  onOpen: () => void;
}) {
  const worst = worstStatus(checks);
  const bad = checks.filter((check) => !check.muted && effectiveStatus(check) !== "OK");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex cursor-pointer flex-col gap-2 rounded-xl border p-3.5 text-left hover:bg-accent/40"
    >
      <span className="flex items-center gap-2">
        <span className={cn("size-2.5 shrink-0 rounded-full", dotClass(worst))} />
        <span className="text-sm font-medium">{label}</span>
        <span className="ml-auto text-2xs text-muted-foreground">
          {checks.length - bad.length}/{checks.length} OK
        </span>
      </span>
      {bad.length > 0 ? (
        <span className="flex flex-col gap-0.5">
          {bad.slice(0, 4).map((check) => (
            <span key={checkKey(check)} className="flex items-center gap-1.5 text-xs">
              <span
                className={cn("size-1.5 shrink-0 rounded-full", dotClass(effectiveStatus(check)))}
              />
              <span className="truncate text-muted-foreground">
                {check.source} / {check.key}
              </span>
            </span>
          ))}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">All clear</span>
      )}
    </button>
  );
}

/** Sidebar button that opens the ops board dashboard. Hidden when the service is off. */
export function DevboxOpsButton() {
  const ops = useDevboxOps();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<OpsTab>("overview");
  const [mutes, setMutes] = useState(readMutes);
  if (!ops) return null;

  // A mute holds until its time is up OR the check changes status or severity (it comes back when it gets worse).
  const nowMs = new Date(ops.generatedAt).getTime();
  const view: ReadonlyArray<OpsCheck> = ops.checks.map((check) => {
    const m = mutes[checkKey(check)];
    const muted =
      m !== undefined &&
      m.until > nowMs &&
      m.status === check.status &&
      m.severity === (check.severity ?? "");
    return muted ? { ...check, muted, muteUntil: m.until } : check;
  });
  const topList = ops.top.filter(
    (check) => !view.find((v) => checkKey(v) === checkKey(check))?.muted,
  );
  const mute: MuteActions = {
    onMute: (check, preset) => {
      const until = muteUntil(preset);
      const next = {
        ...mutes,
        [checkKey(check)]: { until, status: check.status, severity: check.severity ?? "" },
      };
      setMutes(next);
      writeMutes(next);
      toastManager.add({ type: "info", title: "Muted. It comes back if it gets worse." });
    },
    onUnmute: (check) => {
      const next = { ...mutes };
      delete next[checkKey(check)];
      setMutes(next);
      writeMutes(next);
    },
  };

  const worst = worstStatus(view);
  const counts = STATUS_ORDER.map((status) => ({
    status,
    count: view.filter((check) => !check.muted && effectiveStatus(check) === status).length,
  }));
  const needLook = view.filter((check) => !check.muted && effectiveStatus(check) !== "OK").length;

  // Like the board: the question goes into the composer when there is one, else the clipboard.
  const copyPrompt = (text: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        // The dashboard gets out of the way so the prompt can be pasted into a fresh agent.
        setOpen(false);
        toastManager.add({ type: "info", title: "Prompt copied. Paste it into a fresh agent." });
      })
      .catch(() => toastManager.add({ type: "error", title: "Could not copy the prompt" }));
  };
  const ask = (check: OpsCheck) => copyPrompt(buildOpsPrompt(check));

  const areaChecks = (sources: ReadonlyArray<string>) =>
    view.filter((check) => sources.includes(check.source));
  const areaWorst = (sources: ReadonlyArray<string>) => worstStatus(areaChecks(sources));
  const activeArea = AREAS.find((area) => area.id === tab) ?? null;

  return (
    <>
      <SidebarHeaderIconButton
        label={needLook > 0 ? `Ops board: ${needLook} to look at` : "Ops board: all clear"}
        onClick={() => setOpen(true)}
      >
        <ActivityIcon />
        {worst !== "OK" ? (
          <span
            aria-hidden
            className={cn("absolute right-1 top-1 size-1.5 rounded-full", dotClass(worst))}
          />
        ) : null}
      </SidebarHeaderIconButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle>Ops board</DialogTitle>
            <DialogDescription>
              Filled by the chief of staff's collector and birds. Updated{" "}
              {new Date(ops.generatedAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
              .
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <ToggleGroup
                aria-label="Ops area"
                value={[tab]}
                onValueChange={(next) => {
                  const value = next[0];
                  if (value) setTab(value as OpsTab);
                }}
              >
                <Toggle value="overview">Overview</Toggle>
                {AREAS.map((area) => (
                  <Toggle key={area.id} value={area.id}>
                    <span
                      className={cn("size-1.5 rounded-full", dotClass(areaWorst(area.sources)))}
                    />
                    {area.label}
                  </Toggle>
                ))}
              </ToggleGroup>
              {activeArea?.id === "struggles" ? <StruggleFeed onCopy={copyPrompt} /> : null}
              {activeArea?.id === "stats" ? <AgentQualityPanel onCopy={copyPrompt} /> : null}
              {activeArea === null ? (
                <>
                  <div className="flex flex-wrap gap-3">
                    {counts.map(({ status, count }) => (
                      <StatTile key={status} status={status} count={count} />
                    ))}
                  </div>
                  {topList.length > 0 ? (
                    <section>
                      <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                        Needs a look
                      </h3>
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {topList.map((check) => (
                          <AlertCard key={checkKey(check)} check={check} onAsk={ask} mute={mute} />
                        ))}
                      </div>
                    </section>
                  ) : null}
                  <section>
                    <h3 className="mb-2 text-xs font-medium text-muted-foreground">Areas</h3>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {AREAS.map((area) => (
                        <AreaTile
                          key={area.id}
                          label={area.label}
                          checks={areaChecks(area.sources)}
                          onOpen={() => setTab(area.id)}
                        />
                      ))}
                    </div>
                  </section>
                </>
              ) : (
                activeArea.sources.map((source) => {
                  const checks = view.filter((check) => check.source === source);
                  if (checks.length === 0) {
                    return (
                      <section key={source}>
                        <h3 className="mb-2 text-sm font-medium">{SOURCE_LABELS[source]}</h3>
                        <p className="text-xs text-muted-foreground">No checks reported yet.</p>
                      </section>
                    );
                  }
                  return (
                    <section key={source}>
                      <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
                        <span
                          className={cn("size-2 rounded-full", dotClass(worstStatus(checks)))}
                        />
                        {SOURCE_LABELS[source]}
                      </h3>
                      {source === "sentry" ? (
                        <SentryTable checks={checks} onAsk={ask} mute={mute} />
                      ) : (
                        <div className="grid items-start gap-3 sm:grid-cols-2">
                          {checks.map((check) => (
                            <CheckCard
                              key={checkKey(check)}
                              check={check}
                              onAsk={ask}
                              mute={mute}
                            />
                          ))}
                        </div>
                      )}
                    </section>
                  );
                })
              )}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}
