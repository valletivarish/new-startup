"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleX, PhoneMissed, PhoneOff } from "lucide-react";
import type { ReactNode } from "react";
import { DayChart, ShareBars } from "@/components/analytics/charts";
import { cn } from "@/components/ui/cn";
import { Skeleton } from "@/components/ui/skeleton";
import { ExamplePreview } from "@/components/ui/example-preview";
import { StatusBadge } from "@/components/ui/state-tag";
import { getHiringActivity, type HiringActivity } from "@/lib/api";
import { toPublicId } from "@/lib/public-id";

/*
  The home dashboard above the job list: today's numbers, calls over the last 30 days,
  where each open job stands, and usage against the limits. One request (GET /hiring/activity).
*/

export const activityQueryKey = ["hiring-activity"] as const;

export function useHiringActivity(enabled: boolean) {
  return useQuery({
    queryKey: activityQueryKey,
    queryFn: getHiringActivity,
    enabled,
    refetchOnWindowFocus: true,
  });
}

const CARD =
  "rounded-card border border-border bg-canvas p-5 shadow-card sm:p-6";

function Card({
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

function Stat({
  label,
  value,
  note,
  href,
}: {
  label: string;
  value: number;
  note: string;
  href?: string;
}) {
  const body = (
    <>
      <p className="m-0 text-meta text-text-2">{label}</p>
      <p className="m-0 mt-2 text-[2rem] font-semibold leading-none tabular-nums text-text">
        {value}
      </p>
      <p className="m-0 mt-2 text-meta text-text-3">{note}</p>
    </>
  );
  return href && value > 0 ? (
    <Link
      href={href}
      className={cn(
        CARD,
        "block transition-[border-color,box-shadow] duration-150 hover:border-border-input focus-visible:outline-2 focus-visible:outline-ring",
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={CARD}>{body}</div>
  );
}

const DAY_MS = 86_400_000;

function CallsOverTime({ daily }: { daily: HiringActivity["daily"] }) {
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
      title="Calls in the last 30 days"
      note={
        total === 0
          ? "No calls yet. Each phone call HRVoice places shows here by day."
          : `${total} ${total === 1 ? "call" : "calls"} placed`
      }
      className="lg:col-span-2"
    >
      <DayChart
        days={days}
        loadedFrom={days[0]?.start ?? Date.now() - 29 * DAY_MS}
      />
      {total > 0 ? (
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

function Usage({ usage }: { usage: NonNullable<HiringActivity["usage"]> }) {
  return (
    <Card
      title="Usage"
      note="Live calls and calls per day are capped. A queued call over a limit waits and starts on its own."
    >
      <p className="m-0 text-meta text-text-2">Call minutes this month</p>
      <p className="m-0 mt-1 text-[1.5rem] font-semibold leading-none tabular-nums text-text">
        {usage.minutesThisMonth}
      </p>
      <div className="mt-6 space-y-5">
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
    </Card>
  );
}

function Pipeline({ jobs }: { jobs: HiringActivity["pipeline"] }) {
  if (jobs.length === 0) return null;
  const head =
    "px-3 py-2 text-left text-meta font-medium text-text-3 first:pl-0";
  const cell = "px-3 py-3 tabular-nums text-text first:pl-0";
  return (
    <Card
      title="Where each job stands"
      note="Open and draft jobs. The sort uses each person’s latest call against the job’s requirements."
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

/** Nothing to chart yet: no call in 30 days, nobody added to a job, nothing held. */
export function hasActivity(a: HiringActivity): boolean {
  return (
    a.daily.some(
      (d) => d.answered + d.noAnswer + d.busy + d.notConnected > 0,
    ) ||
    a.pipeline.some((j) => j.people > 0) ||
    a.today.scheduled > 0 ||
    (a.usage?.liveCalls ?? 0) > 0
  );
}

const STEPS = [
  {
    title: "Create a job",
    body: "Add the description and the questions you want asked.",
  },
  {
    title: "Add the people",
    body: "Upload a list or add candidates one by one.",
  },
  {
    title: "HRVoice calls them",
    body: "You get each person’s answers, a summary and the recording, then decide who moves forward.",
  },
];

// Example data for the empty dashboard: plausible, labelled as an example, never mixed with real data.
function exampleActivity(): HiringActivity {
  const perDay = [6, 8, 5, 9, 7, 0, 0, 7, 10, 8, 6, 9, 0, 0, 5, 8, 11, 7, 9, 0, 0, 6, 9, 8, 10, 7, 0, 0, 8, 6];
  const today = new Date();
  const daily = perDay.map((n, i) => {
    const d = new Date(today.getTime() - (29 - i) * 86_400_000);
    const noAnswer = Math.round(n * 0.2);
    const busy = n > 6 ? 1 : 0;
    return { day: d.toISOString().slice(0, 10), answered: n - noAnswer - busy, noAnswer, busy, notConnected: 0 };
  });
  return {
    today: { callsPlaced: 18, awaitingReview: 7, meetsAll: 3, scheduled: 4 },
    daily,
    pipeline: [
      { jobId: 'example-1', jobTitle: 'Customer support executive', people: 42, called: 33, meetsAll: 12, check: 9, doesntMeet: 7 },
      { jobId: 'example-2', jobTitle: 'Inside sales associate', people: 27, called: 21, meetsAll: 8, check: 6, doesntMeet: 4 },
      { jobId: 'example-3', jobTitle: 'Delivery partner', people: 18, called: 13, meetsAll: 6, check: 3, doesntMeet: 2 },
    ],
    usage: { minutesThisMonth: 212, liveCalls: 1, liveCallLimit: 3, callsToday: 18, dailyCallLimit: 50 },
  };
}

function ActivityEmpty() {
  return (
    <ExamplePreview
      className="mb-6"
      title="Your dashboard after the first calls"
      description={
        <ol className="m-0 grid list-none gap-1 p-0">
          {STEPS.map((step, i) => (
            <li key={step.title}>
              <span className="mr-2 tabular-nums text-text-3">{i + 1}</span>
              <span className="font-medium text-text">{step.title}.</span> {step.body}
            </li>
          ))}
        </ol>
      }
    >
      <ActivityDashboard activity={exampleActivity()} />
    </ExamplePreview>
  );
}

export function ActivityDashboard({ activity }: { activity: HiringActivity }) {
  if (!hasActivity(activity)) return <ActivityEmpty />;
  const { today } = activity;
  return (
    <div className="mb-8 space-y-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat
          label="Calls today"
          value={today.callsPlaced}
          note="Phone screens placed since midnight"
        />
        <Stat
          label="Waiting for you"
          value={today.awaitingReview}
          note="Finished calls nobody has decided on"
        />
        <Stat
          label="Meet every requirement"
          value={today.meetsAll}
          note="Of those waiting for you"
        />
        <Stat
          label="Held for later"
          value={today.scheduled}
          note="Outside calling hours or over a limit"
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <CallsOverTime daily={activity.daily} />
        {activity.usage ? <Usage usage={activity.usage} /> : null}
        <Pipeline jobs={activity.pipeline} />
      </div>
    </div>
  );
}

export function ActivityDashboardPlaceholder() {
  return (
    <div aria-hidden className="mb-8 space-y-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[8.5rem] rounded-card" />
        ))}
      </div>
      <Skeleton className="h-72 rounded-card" />
    </div>
  );
}
