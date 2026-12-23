"use client";

import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { ExamplePreview } from "@/components/ui/example-preview";
import { cn } from "@/lib/utils";
import { getHiringActivity, type HiringActivity } from "@/lib/api";

/*
  The home dashboard above the job list: today's numbers, calls over the last 30 days,
  where each open job stands, and usage against the limits. One request (GET /hiring/activity).
*/

export { CallsOverTime, Pipeline, Usage } from "./activity-cards";
import { CallsOverTime, Pipeline, Stat, Usage } from "./activity-cards";

export const activityQueryKey = ["hiring-activity"] as const;

export function useHiringActivity(enabled: boolean) {
  return useQuery({
    queryKey: activityQueryKey,
    queryFn: getHiringActivity,
    enabled,
    refetchOnWindowFocus: true,
  });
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
    body: "You get each person’s answers, a summary and the recording, then decide who to shortlist.",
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
  return (
    <div className="mb-8 space-y-4">
      <TodayNumbers today={activity.today} />
      <div className="grid gap-4 lg:grid-cols-3">
        <CallsOverTime daily={activity.daily} />
        {activity.usage ? <Usage usage={activity.usage} /> : null}
        <Pipeline jobs={activity.pipeline} />
      </div>
    </div>
  );
}

/** Today's four figures in one strip. */
export const TODAY_FIGURES = [
  { key: "calls", label: "Calls today" },
  { key: "decision", label: "Waiting for your decision" },
  { key: "meets", label: "Meet all requirements" },
  { key: "waiting", label: "Calls waiting to go out" },
] as const;
export type TodayFigure = (typeof TODAY_FIGURES)[number]["key"];

/** Today's figures in one strip; `show` picks which (all four when left out). A figure that is zero is not drawn: it says nothing. */
export function TodayNumbers({
  today,
  show,
  className,
}: {
  today: HiringActivity["today"];
  show?: readonly TodayFigure[];
  className?: string;
}) {
  const value: Record<TodayFigure, number> = {
    calls: today.callsPlaced,
    decision: today.awaitingReview,
    meets: today.meetsAll,
    waiting: today.scheduled,
  };
  const figures = TODAY_FIGURES.filter((f) => (!show || show.includes(f.key)) && value[f.key] > 0);
  if (figures.length === 0) return null;
  return (
    // Hairlines between cells at any count and width: the 1px gaps show the border colour behind.
    <div className={cn("grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-px overflow-hidden rounded-card border border-border bg-border", className)}>
      {figures.map((f) => (
        <div key={f.key} className="bg-canvas">
          <Stat label={f.label} value={value[f.key]} />
        </div>
      ))}
    </div>
  );
}

export function ActivityDashboardPlaceholder() {
  return (
    <div aria-hidden className="mb-8 space-y-4">
      <Skeleton className="h-[5.5rem] rounded-card" />
      <Skeleton className="h-72 rounded-card" />
    </div>
  );
}
