import Link from 'next/link';
import { Checkbox } from '@/components/ui/checkbox';

/** The tick every form that creates an account needs; the API refuses an account without it. */
export function AgreeBox({ checked, onChange, error }: { checked: boolean; onChange: (checked: boolean) => void; error?: string }) {
  return (
    <div className="grid gap-1">
      <Checkbox
        required
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'agree-error' : undefined}
        label={
          <span>
            I agree to the{' '}
            <Link href="/terms" target="_blank" className="underline underline-offset-2">
              Terms
            </Link>{' '}
            and{' '}
            <Link href="/privacy" target="_blank" className="underline underline-offset-2">
              Privacy policy
            </Link>
          </span>
        }
      />
      {error ? (
        <p id="agree-error" role="alert" className="m-0 text-meta text-status-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
