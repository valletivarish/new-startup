"use client";

import Link from "next/link";
import { CircleCheck, CircleX, PhoneMissed, PhoneOff } from "lucide-react";
import type { ReactNode } from "react";
import { DayChart, ShareBars } from "@/components/analytics/charts";
import { cn } from "@/components/ui/cn";
import { StatusBadge } from "@/components/ui/state-tag";
import type { HiringActivity } from "@/lib/api";
import { toPublicId } from "@/lib/public-id";

/* The cards on the home dashboard: calls over time, usage against limits, and the job pipeline. */

const CARD =
  "rounded-card border border-border bg-canvas p-5 shadow-card sm:p-6";

export function Card({
  title,
  note,
  className,
  children,
}: {
  title: string;
  note?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn(CARD, className)} aria-label={title}>
      <h2 className="m-0 text-label font-semibold text-text">{title}</h2>
      {note ? <p className="mb-0 mt-1 text-meta text-text-3">{note}</p> : null}
      <div className="mt-5">{children}</div>
    </section>
  );
}

/** One cell of the numbers row: a label and a figure, nothing else. */
export function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-5 py-4 sm:px-6">
      <p className="m-0 text-meta text-text-2">{label}</p>
      <p className="m-0 mt-2 text-[1.75rem] font-semibold leading-none tabular-nums text-text">{value}</p>
    </div>
  );
}

const DAY_MS = 86_400_000;

export function CallsOverTime({
  daily: all,
  lastDays = 30,
  breakdown = true,
}: {
  daily: HiringActivity["daily"];
  /** Only the most recent days (the API sends 30). */
  lastDays?: number;
  /** The "How calls ended" bars under the chart. */
  breakdown?: boolean;
}) {
  const daily = all.slice(-Math.max(1, lastDays));
  const days = daily.map((d) => {
    const start = Date.parse(`${d.day}T00:00:00Z`);
    return {
      start,
      day: new Date(start).getUTCDate(),
      calls: d.answered + d.noAnswer + d.busy + d.notConnected,
    };
  });
  const sum = (k: keyof Omit<HiringActivity["daily"][number], "day">) =>
    daily.reduce((n, d) => n + d[k], 0);
  const total = days.reduce((n, d) => n + d.calls, 0);
  return (
    <Card
      title={`Calls in the last ${daily.length || lastDays} days`}
      note={
        total === 0
          ? "No calls yet. Each phone call HRVoice places shows here by day."
          : `${total} ${total === 1 ? "call" : "calls"} placed`
      }
      className="lg:col-span-2"
    >
      <DayChart
        days={days}
        loadedFrom={days[0]?.start ?? Date.now() - (lastDays - 1) * DAY_MS}
      />
      {total > 0 && breakdown ? (
        <div className="mt-6">
          <ShareBars
            label="How calls ended"
            total={total}
            rows={[
              {
                key: "answered",
                label: (
                  <StatusBadge tone="success" icon={CircleCheck}>
                    Connected
                  </StatusBadge>
                ),
                count: sum("answered"),
              },
              {
                key: "no-answer",
                label: (
                  <StatusBadge tone="warning" icon={PhoneMissed}>
                    Rang out
                  </StatusBadge>
                ),
                count: sum("noAnswer"),
              },
              {
                key: "busy",
                label: (
                  <StatusBadge tone="warning" icon={PhoneOff}>
                    Line busy
                  </StatusBadge>
                ),
                count: sum("busy"),
              },
              {
                key: "failed",
                label: (
                  <StatusBadge tone="danger" icon={CircleX}>
                    Didn’t connect
                  </StatusBadge>
                ),
                count: sum("notConnected"),
              },
            ]}
          />
        </div>
      ) : null}
    </Card>
  );
}

function Meter({
  label,
  used,
  limit,
}: {
  label: string;
  used: number;
  limit: number;
}) {
  const share = limit > 0 ? Math.min(1, used / limit) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-meta text-text-2">{label}</span>
        <span className="text-meta tabular-nums text-text">
          <span className="font-semibold">{used}</span> of {limit}
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={used}
        className="mt-2 h-2 rounded-pill bg-muted"
      >
        <div
          className={cn(
            "h-full rounded-pill",
            share >= 1 ? "bg-destructive" : "bg-primary",
          )}
          style={{ width: `${share * 100}%` }}
        />
      </div>
    </div>
  );
}

export function Usage({
  usage,
  minutes = true,
  limits = true,
}: {
  usage: NonNullable<HiringActivity["usage"]>;
  minutes?: boolean;
  limits?: boolean;
}) {
  return (
    <Card
      title="Usage"
      note={
        limits
          ? "There’s a limit on calls at the same time and calls per day. Calls over a limit wait and start by themselves when a slot frees up."
          : undefined
      }
    >
      {minutes ? (
        <>
          <p className="m-0 text-meta text-text-2">Call minutes this month</p>
          <p className="m-0 mt-1 text-[1.5rem] font-semibold leading-none tabular-nums text-text">
            {usage.minutesThisMonth}
          </p>
        </>
      ) : null}
      {limits ? (
      <div className={cn("space-y-5", minutes && "mt-6")}>
        <Meter
          label="Calls live now"
          used={usage.liveCalls}
          limit={usage.liveCallLimit}
        />
        <Meter
          label="Calls today"
          used={usage.callsToday}
          limit={usage.dailyCallLimit}
        />
      </div>
      ) : null}
    </Card>
  );
}

export function Pipeline({
  jobs: all,
  rows,
}: {
  jobs: HiringActivity["pipeline"];
  /** At most this many jobs; all of them when left out. */
  rows?: number;
}) {
  if (all.length === 0) return null;
  const jobs = rows ? all.slice(0, rows) : all;
  const head =
    "px-3 py-2 text-left text-meta font-medium text-text-3 first:pl-0";
  const cell = "px-3 py-3 tabular-nums text-text first:pl-0";
  return (
    <Card
      title="Where each job stands"
      className="lg:col-span-3"
    >
      <div className="-mx-1 overflow-x-auto px-1">
        <table className="w-full min-w-[36rem] border-collapse text-label">
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className={head}>
                Job
              </th>
              <th scope="col" className={cn(head, "text-right")}>
                People
              </th>
              <th scope="col" className={cn(head, "text-right")}>
                Called
              </th>
              <th scope="col" className={cn(head, "text-right")}>
                Meets all
              </th>
              <th scope="col" className={cn(head, "text-right")}>
                Needs a look
              </th>
              <th scope="col" className={cn(head, "text-right")}>
                Doesn’t meet
              </th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => (
              <tr
                key={j.jobId}
                className="border-b border-border last:border-0"
              >
                <th
                  scope="row"
                  className={cn(cell, "max-w-[16rem] truncate font-medium")}
                >
                  <Link
                    href={`/jobs/${toPublicId(j.jobId)}/people`}
                    className="text-text hover:text-accent hover:underline"
                  >
                    {j.jobTitle}
                  </Link>
                </th>
                <td className={cn(cell, "text-right")}>{j.people}</td>
                <td className={cn(cell, "text-right")}>{j.called}</td>
                <td className={cn(cell, "text-right text-status-success-text")}>
                  {j.meetsAll}
                </td>
                <td className={cn(cell, "text-right text-status-warning-text")}>
                  {j.check}
                </td>
                <td className={cn(cell, "text-right text-text-2")}>
                  {j.doesntMeet}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
