import Link from 'next/link';
import { ListCell, ListRow, ListRowPrimary } from '../../components/ui/strip';
import { StatusTag } from '../../components/ui/state-tag';
import { DeleteSampleJob } from '../../features/sample/delete-sample-job';
import { sampleNextAction } from '../../features/sample/sample-job';
import type { NextAction } from '../../features/readiness/next-action';
import type { Job } from '../../lib/api';
import { formatWhen } from '../../lib/format';
import { formatJobPeopleSummary, type JobFunnel } from '../../lib/hiring-people';
import { toPublicId } from '../../lib/public-id';
import { openingPath } from '../../components/jobs/job-routes';

interface Noun {
  one: string;
  many: string;
}

/** One job: who is on it, its status, and the next step. The title opens the job's opening tab. */
export function JobCard({
  job,
  funnel,
  next,
  contact,
}: {
  job: Job;
  funnel: JobFunnel | undefined;
  /** null only for a closed job. */
  next: NextAction | null;
  contact: Noun;
}) {
  const sample = job.isSample === true;
  // The Sample job always points at its test call, whatever the readiness model says.
  const nextLine = sample ? sampleNextAction(job) : next;
  const questions = job.screeningQuestions?.length ?? 0;
  const created = formatWhen(job.createdAt);
  const meta = [
    questions > 0 ? `${questions} ${questions === 1 ? 'question' : 'questions'}` : null,
    created ? `Created ${created}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <ListRow>
      <ListRowPrimary title={job.title} meta={meta || undefined} href={openingPath(toPublicId(job.id), job.status, {})} />
      {/* Unknown people (no access) stay empty, never "No people yet". */}
      <ListCell className="max-md:hidden">
        {sample ? `1 sample ${contact.one}` : formatJobPeopleSummary(funnel, contact)}
      </ListCell>
      <ListCell className="text-text">
        {nextLine ? (
          // relative: above the title link's row-wide overlay, so this link takes its own taps.
          <Link
            data-next=""
            data-tour={sample ? 'next-step' : undefined}
            href={nextLine.href}
            className="relative inline-flex min-h-9 items-center whitespace-nowrap font-medium [@media(pointer:coarse)]:min-h-11 text-accent underline decoration-[color-mix(in_srgb,currentColor_35%,transparent)] underline-offset-4 hover:decoration-current"
          >
            {nextLine.label}
          </Link>
        ) : null}
      </ListCell>
      <ListCell kind="tag" className="items-center gap-2">
        <StatusTag domain="job" value={job.status} />
        {sample ? <DeleteSampleJob jobId={job.id} /> : null}
      </ListCell>
    </ListRow>
  );
}
