"use client";

/**
 * Settings › Do not call. Numbers HRVoice never rings, from one list: people who said "stop" on a call and
 * numbers the team added. A number comes off only with a reason, which is kept in the activity log.
 */

import { useEffect, useState, type FormEvent } from "react";
import {
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Ban, Plus } from "lucide-react";
import { toast } from "sonner";
import { PhoneField } from "@/components/PhoneField";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Field, Input } from "@/components/ui/input";
import { SkeletonRows, useHeldLoading } from "@/components/ui/skeleton";
import {
  ListCell,
  ListRow,
  ListRowPrimary,
  ListRows,
} from "@/components/ui/strip";
import {
  addSuppression,
  listSuppressions,
  removeSuppression,
  type Suppression,
} from "@/lib/api";
import { messageText, toUserMessage } from "@/lib/errors";
import { formatPhone, formatWhen } from "@/lib/format";
import { StoppedContacts, useStoppedContacts } from "./stopped-contacts";
import { SectionHead } from "./sections";

const KEY = ["suppressions"] as const;

/** Where a number came from, in the words people use. */
export const SUPPRESSION_SOURCE: Record<Suppression["source"], string> = {
  asked_on_call: "Asked on a call",
  added_by_team: "Added by your team",
  import: "Added from a file",
  api: "Added by your system",
};

/** canSearch: without full-number access the API masks numbers and refuses a search by number. */
export function DoNotCall({
  canEdit,
  canSearch = true,
}: {
  canEdit: boolean;
  canSearch?: boolean;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  // Search once typing pauses, so each key isn't a request.
  useEffect(() => {
    const t = window.setTimeout(() => setQ(draft.trim()), 300);
    return () => window.clearTimeout(t);
  }, [draft]);

  const list = useInfiniteQuery({
    queryKey: [...KEY, q],
    queryFn: ({ pageParam }) => listSuppressions({ q, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const loading = useHeldLoading(list.isPending);
  const items = list.data?.pages.flatMap((p) => p.suppressions) ?? [];
  const stoppedPeople = useStoppedContacts(q);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Suppression | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: KEY });

  let body;
  if (list.isError) {
    const m = toUserMessage(list.error, "load the list");
    body = (
      <ErrorState
        headingLevel={3}
        title={m.title}
        cause={m.detail}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
        className="rounded-card border border-border bg-canvas"
      />
    );
  } else if (loading || list.isPending) {
    body = <SkeletonRows rows={4} />;
  } else if (items.length === 0 && stoppedPeople.length === 0) {
    body = (
      <div className="rounded-card border border-border bg-canvas">
        <EmptyState
          icon={<Ban />}
          title={q ? "No number matches" : "No numbers on the list"}
          description={
            q
              ? "Try fewer digits."
              : "When someone says stop on a call, their number lands here. You can add numbers yourself too."
          }
        />
      </div>
    );
  } else {
    body = (
      <>
        {items.length > 0 ? (
          <ListRows
            aria-labelledby="do-not-call"
            columns="minmax(0,1fr) auto auto"
            header={
              <>
                <span>Number</span>
                <span>Where it came from</span>
                <span />
              </>
            }
          >
            {items.map((s) => (
              <ListRow key={s.id}>
                <ListRowPrimary
                  title={
                    <span className="tabular-nums">{formatPhone(s.phone)}</span>
                  }
                  meta={[s.note, `Added ${formatWhen(s.createdAt)}`]
                    .filter(Boolean)
                    .join(" · ")}
                  wrapMeta
                />
                <ListCell className="text-meta">
                  {SUPPRESSION_SOURCE[s.source]}
                </ListCell>
                <ListCell kind="actions">
                  {canEdit ? (
                    <Button
                      variant="tertiary"
                      size="sm"
                      onClick={() => setRemoving(s)}
                    >
                      Remove
                    </Button>
                  ) : null}
                </ListCell>
              </ListRow>
            ))}
          </ListRows>
        ) : null}
        <StoppedContacts people={stoppedPeople} />
        {list.hasNextPage ? (
          <div className="mt-3 flex justify-center">
            <Button
              variant="secondary"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              Show more
            </Button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <section aria-labelledby="do-not-call">
      <SectionHead
        id="do-not-call"
        title="Do not call"
        description="HRVoice never phones a number on this list, for any job. Someone who says stop on a call is added here, and so is anyone in Contacts who asked us to stop."
        actions={
          canEdit ? (
            <Button variant="secondary" onClick={() => setAdding(true)}>
              <Plus aria-hidden strokeWidth={1.5} />
              Add a number
            </Button>
          ) : undefined
        }
      />
      {canSearch && (items.length > 0 || q) ? (
        <div className="mb-4 max-w-sm">
          <Field label="Search by number">
            <Input
              type="search"
              inputMode="tel"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="For example 98765"
              maxLength={40}
            />
          </Field>
        </div>
      ) : !canSearch ? (
        <p className="mb-4 text-text-2">
          Your role sees only the last four digits of each number, so search by
          number is off.
        </p>
      ) : null}
      {body}
      <AddNumber open={adding} onOpenChange={setAdding} onDone={refresh} />
      <RemoveNumber
        target={removing}
        onClose={() => setRemoving(null)}
        onDone={refresh}
      />
    </section>
  );
}

function AddNumber({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!phone) return void setError("Enter a mobile number.");
    setBusy(true);
    setError(null);
    try {
      const { cancelledCalls } = await addSuppression({
        phone,
        note: note.trim() || null,
      });
      toast.success(
        cancelledCalls > 0
          ? `Added. ${cancelledCalls} planned ${cancelledCalls === 1 ? "call was" : "calls were"} cancelled.`
          : "Added. HRVoice won’t call this number.",
      );
      setPhone("");
      setNote("");
      onOpenChange(false);
      onDone();
    } catch (e) {
      setError(messageText(toUserMessage(e, "add this number")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="w-[min(28rem,calc(100vw-2rem))]">
        <form
          onSubmit={(e) => void submit(e)}
          noValidate
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>Add a number</DialogTitle>
            <DialogDescription>
              HRVoice will not call it again, and any call planned to it is
              cancelled.
            </DialogDescription>
          </DialogHeader>
          <Field label="Mobile number" error={error}>
            <PhoneField
              value={phone}
              onChange={(v) => {
                setPhone(v);
                setError(null);
              }}
              required
            />
          </Field>
          <Field label="Note (optional)" hint="Only your team sees it.">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
            />
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Add number
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveNumber({
  target,
  onClose,
  onDone,
}: {
  target: Suppression | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!target || busy) return;
    if (reason.trim().length < 3)
      return void setError("Say why this number can be called again.");
    setBusy(true);
    setError(null);
    try {
      await removeSuppression(target.id, reason.trim());
      toast.success("Removed. HRVoice can call this number again.");
      setReason("");
      onClose();
      onDone();
    } catch (e) {
      setError(messageText(toUserMessage(e, "remove this number")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(o) => !busy && !o && onClose()}
    >
      <DialogContent className="w-[min(28rem,calc(100vw-2rem))]">
        <form
          onSubmit={(e) => void submit(e)}
          noValidate
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>
              Call {target ? formatPhone(target.phone) : "this number"} again?
            </DialogTitle>
            <DialogDescription>
              {target?.source === "asked_on_call"
                ? "This person asked on a call not to be phoned. Only remove the number if they have asked to be called again."
                : "HRVoice will be able to call this number again."}
            </DialogDescription>
          </DialogHeader>
          <Field
            label="Why can it be called again?"
            hint="Kept in the activity log."
            error={error}
          >
            <Input
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(null);
              }}
              maxLength={300}
              required
            />
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={onClose}
            >
              Keep it on the list
            </Button>
            <Button type="submit" variant="destructive" loading={busy}>
              Remove number
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
