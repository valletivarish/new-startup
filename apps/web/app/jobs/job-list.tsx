import { ListRows } from '../../components/ui/strip';
import { jobCardNext } from '../../features/readiness/job-card-next';
import type { Job } from '../../lib/api';
import type { JobFunnel } from '../../lib/hiring-people';
import { useUseCase } from '../../lib/use-cases';
import { JobCard } from './job-card';

/**
 * Every job as a row. The Next lines come from GET /jobs (the server's readiness steps for the
 * whole list) and the summary's funnels, so no request is made per job.
 */
export function JobList({ jobs, funnels, testOnly = false }: { jobs: Job[]; funnels: Record<string, JobFunnel>; /** Real calls are off: no row says "Start calling". */ testOnly?: boolean }) {
  const { labels } = useUseCase();
  const contact = { one: labels.contact.one.toLowerCase(), many: labels.contact.many.toLowerCase() };
  return (
    <ListRows
      aria-label={labels.workItem.many}
      columns="minmax(0,2fr) minmax(0,1.1fr) minmax(0,1.3fr) auto"
      header={
        <>
          <span>{labels.workItem.one}</span>
          <span>{labels.contact.many}</span>
          <span>Next step</span>
          <span>Status</span>
        </>
      }
    >
      {jobs.map((job) => (
        <JobCard
          key={job.id}
          job={job}
          funnel={funnels[job.id]}
          next={jobCardNext(job, funnels[job.id], testOnly)}
          contact={contact}
        />
      ))}
    </ListRows>
  );
}
