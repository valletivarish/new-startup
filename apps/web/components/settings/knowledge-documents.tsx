"use client";

/**
 * Documents: the facts every assistant can answer from on a call. Files and pasted text,
 * questions and answers, and websites, each with its state in words; open one to rename it, replace
 * it, see its history or read it again. "Test it" shows what a call would find.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Check,
  ChevronDown,
  CircleCheck,
  CircleQuestionMark,
  Clock,
  FileText,
  Hourglass,
  Lock,
  Plus,
  RotateCw,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { EmptyState, IconTile } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { IconButton } from "@/components/ui/icon-button";
import {
  Field,
  FileInput,
  Input,
  Select,
  Textarea,
  formatBytes,
} from "@/components/ui/input";
import { Alert, type StatusTone } from "@/components/ui/notice";
import { SectionHead } from "@/components/settings/sections";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonRows, useHeldLoading } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/state-tag";
import {
  ListCell,
  ListRow,
  ListRowPrimary,
  ListRows,
} from "@/components/ui/strip";
import {
  JOB_SOURCE_DESCRIPTION,
  createKnowledgeSource,
  deleteKnowledgeDocument,
  deleteKnowledgeSource,
  listKnowledgeDocuments,
  listKnowledgeSources,
  me,
  reindexKnowledgeDocument,
  uploadKnowledgeDocument,
  type KnowledgeDocument,
  type KnowledgeSource,
  type Me,
} from "@/lib/api";
import {
  messageText,
  plainServerText,
  toUserMessage,
  type UserMessage,
} from "@/lib/errors";
import {
  ACCEPT_DOCUMENT,
  fileToBase64,
  resolveUploadContentType,
} from "@/lib/upload";
import { formatWhen } from "@/lib/format";
import {
  addWebsite,
  createQuestionSet,
  type Refresh,
} from "@/components/knowledge/api";
import { AskDocuments } from "@/components/knowledge/ask-documents";
import { DocumentDetails } from "@/components/knowledge/document-details";
import { QuestionSet } from "@/components/knowledge/question-set";
import { WebsiteCard } from "@/components/knowledge/website-card";
import { REFRESH_WORDS } from "@/components/knowledge/words";

const MAX_BYTES = 10 * 1024 * 1024;

const CARD = "rounded-card border border-border bg-canvas p-5 sm:p-6";
const COUNT =
  "inline-flex h-6 min-w-6 items-center justify-center rounded-pill bg-subtle px-2 text-caption font-medium tabular-nums text-text-2";

// A document's state in words, never colour alone (BRD 05 section 5).
const DOC_STATE: Record<
  string,
  { tone: StatusTone; icon: LucideIcon; label: string }
> = {
  pending: { tone: "neutral", icon: Clock, label: "Waiting" },
  processing: { tone: "info", icon: Hourglass, label: "Processing" },
  ready: { tone: "success", icon: CircleCheck, label: "Ready" },
  failed: { tone: "danger", icon: TriangleAlert, label: "Couldn’t read it" },
};
const UNKNOWN_STATE = {
  tone: "neutral" as const,
  icon: CircleQuestionMark,
  label: "Unknown",
};
const COULD_NOT_READ =
  "We could not read this file. Check it is not locked or empty, then try again.";

function kindOf(contentType: string): string | null {
  if (contentType === "application/pdf") return "PDF";
  if (contentType.includes("wordprocessingml")) return "Word";
  if (contentType.includes("presentationml")) return "PowerPoint";
  if (contentType.startsWith("text/")) return "Text";
  return null;
}

type Doc = KnowledgeDocument & { url?: string | null; createdAt?: string };
type Removal = {
  kind: "document" | "set" | "website" | "questions";
  id: string;
  name: string;
};
type Mode = "file" | "paste" | "questions" | "website";
const REMOVE_BODY: Record<Removal["kind"], string> = {
  document: "HRVoice stops using it on calls. You can add it again later.",
  set: "The documents in it are removed too, and HRVoice stops using them on calls.",
  website:
    "The pages read from it are removed, and HRVoice stops using them on calls.",
  questions:
    "All its questions and answers are removed, and HRVoice stops using them on calls.",
};

export function KnowledgeDocuments() {
  const [profile, setProfile] = useState<Me | null>(null);
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [documents, setDocuments] = useState<Doc[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [retrying, setRetrying] = useState(false);
  const [sourceName, setSourceName] = useState("");
  const [creatingSet, setCreatingSet] = useState(false);
  const [uploadSource, setUploadSource] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [pasteName, setPasteName] = useState("");
  const [pasteContent, setPasteContent] = useState("");
  const [setName, setSetName] = useState("");
  const [site, setSite] = useState({
    name: "",
    url: "",
    scope: "page" as "page" | "site",
    refresh: "manual" as Refresh,
  });
  const [fieldErrors, setFieldErrors] = useState<{
    name?: string;
    url?: string;
  }>({});
  const [mode, setMode] = useState<Mode>("file");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<UserMessage | null>(null);
  const [reindexing, setReindexing] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Removal | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const docsHeading = useRef<HTMLHeadingElement>(null);
  const addCard = useRef<HTMLElement>(null);
  const removed = useRef(false);

  const reload = useCallback(async () => {
    try {
      const p = await me();
      setProfile(p);
      if (p.activeOrganization?.permissions.includes("knowledge.read")) {
        const [s, d] = await Promise.all([
          listKnowledgeSources(),
          listKnowledgeDocuments(),
        ]);
        setSources(s.sources);
        setDocuments(d.documents);
        setUploadSource(
          (prev) =>
            prev ||
            s.sources.find(
              (x) =>
                x.description !== JOB_SOURCE_DESCRIPTION &&
                x.type !== "website" &&
                x.type !== "faq",
            )?.id ||
            "",
        );
      }
      setLoadError(null);
    } catch (e) {
      // A 401 is already on its way to sign-in (lib/api).
      setLoadError(e);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // While a document is being read, check again every few seconds.
  useEffect(() => {
    const busy = documents?.some(
      (d) => d.status === "pending" || d.status === "processing",
    );
    if (!busy) return;
    const id = window.setInterval(() => {
      void reload();
    }, 2500);
    return () => window.clearInterval(id);
  }, [documents, reload]);

  const can = (p: string) =>
    profile?.activeOrganization?.permissions.includes(p) ?? false;
  const canRead = can("knowledge.read");
  const isJob = (x: KnowledgeSource) =>
    x.description === JOB_SOURCE_DESCRIPTION;
  const fileSets = sources.filter(
    (x) => !isJob(x) && x.type !== "website" && x.type !== "faq",
  );
  const websites = sources.filter((x) => x.type === "website");
  const questionSets = sources.filter((x) => x.type === "faq");
  const skeleton = useHeldLoading(
    documents === null && !loadError && (profile === null || canRead),
  );

  const retry = async () => {
    setRetrying(true);
    await reload();
    setRetrying(false);
  };

  async function onCreateSource(event: FormEvent) {
    event.preventDefault();
    setCreatingSet(true);
    try {
      await createKnowledgeSource(sourceName);
      setSourceName("");
      toast.success("Group created.");
      await reload();
    } catch (e) {
      const m = toUserMessage(e, "create the set");
      toast.error(m.title, { description: m.detail });
    } finally {
      setCreatingSet(false);
    }
  }

  function added(name: string, deduplicated: boolean) {
    if (deduplicated) toast.info("That exact document is already here.");
    else
      toast.success(`Added ${name}`, {
        description: "HRVoice can use it in a moment.",
      });
  }

  function pick(next: Mode) {
    setMode(next);
    setUploadError(null);
    setFieldErrors({});
  }

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    setUploading(true);
    setUploadError(null);
    setFieldErrors({});
    try {
      if (mode === "website") {
        await addWebsite({
          ...site,
          name: site.name.trim(),
          url: site.url.trim(),
        });
        setSite({ name: "", url: "", scope: "page", refresh: "manual" });
        toast.success("Reading your website.", {
          description: "You can follow it below.",
        });
        await reload();
        return;
      }
      if (mode === "questions") {
        await createQuestionSet(setName.trim());
        setSetName("");
        toast.success("Set made. Add its first question below.");
        await reload();
        return;
      }
      let sourceId = uploadSource || fileSets[0]?.id;
      if (!sourceId) {
        const created = await createKnowledgeSource("Company documents");
        sourceId = created.id;
        setUploadSource(created.id);
      }
      if (mode === "file") {
        if (!docFile) {
          setUploadError({
            title: "Choose a file first.",
            detail: "PDF, Word, PowerPoint or a text file.",
            action: "fix_input",
          });
          return;
        }
        if (docFile.size === 0) {
          setUploadError({
            title: "Couldn’t add the document",
            detail:
              "We could not read this file. Check it is not locked or empty, then try again.",
            action: "fix_input",
          });
          return;
        }
        const contentType = resolveUploadContentType(docFile);
        const content = await fileToBase64(docFile);
        const res = await uploadKnowledgeDocument({
          sourceId,
          name: docFile.name,
          contentType,
          content,
          contentEncoding: "base64",
        });
        setDocFile(null);
        setFileInputKey((k) => k + 1);
        added(docFile.name, res.deduplicated);
      } else {
        // Pasted text is stored as a text file, and the server wants its name to say so.
        const typed = pasteName.trim() || "notes";
        const name = /\.(txt|text|md)$/i.test(typed) ? typed : `${typed}.txt`;
        const contentType = name.toLowerCase().endsWith(".md")
          ? "text/markdown"
          : "text/plain";
        const res = await uploadKnowledgeDocument({
          sourceId,
          name,
          contentType,
          content: pasteContent,
          contentEncoding: "utf8",
        });
        setPasteName("");
        setPasteContent("");
        added(name, res.deduplicated);
      }
      await reload();
    } catch (e) {
      // Whatever was typed stays where it is.
      const m = toUserMessage(
        e,
        mode === "website"
          ? "add the website"
          : mode === "questions"
            ? "make the set"
            : "add the document",
      );
      const at = (f: string) =>
        m.fieldErrors?.find((x) => x.field === f)?.message;
      if (mode === "website" && (at("url") || at("name")))
        setFieldErrors({
          // The shared wording hides any message with an address in it.
          url:
            at("url") === "Check this field."
              ? "Enter a full address that starts with https://."
              : at("url"),
          name:
            at("name") === "Check this field."
              ? "Give the website a name."
              : at("name"),
        });
      else setUploadError(m);
    } finally {
      setUploading(false);
    }
  }

  async function onReindex(doc: KnowledgeDocument) {
    setReindexing(doc.id);
    try {
      await reindexKnowledgeDocument(doc.id);
      toast.success(`Reading ${doc.name} again.`);
      await reload();
    } catch (e) {
      const m = toUserMessage(e, `read ${doc.name} again`);
      toast.error(m.title, { description: m.detail });
    } finally {
      setReindexing(null);
    }
  }

  function askRemove(removal: Removal) {
    setOpened(null);
    setRemoving(removal);
    setRemoveError(null);
    setRemoveOpen(true);
  }

  async function confirmRemove() {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      if (removing.kind === "document")
        await deleteKnowledgeDocument(removing.id);
      else await deleteKnowledgeSource(removing.id);
      removed.current = true;
      setRemoveOpen(false);
      toast.success(`Removed ${removing.name}.`);
      await reload();
    } catch (e) {
      const m = toUserMessage(e, `remove ${removing.name}`);
      setRemoveError(messageText(m));
    } finally {
      setRemoveBusy(false);
    }
  }

  const header = (
    <SectionHead
      id="company-facts"
      title="Documents"
      description="What HRVoice can tell callers: prices, timings and answers. Add a file, text, questions and answers, or your website."
    />
  );

  const shell = (children: ReactNode) => (
    <>
      {header}
      {children}
    </>
  );

  if (skeleton) return shell(<SkeletonRows rows={3} />);
  if (profile === null || (canRead && documents === null)) {
    const m = toUserMessage(loadError, "load your documents");
    return shell(
      <ErrorState
        title={m.title}
        cause={m.detail}
        onRetry={() => void retry()}
        retrying={retrying}
      />,
    );
  }
  if (!canRead || documents === null) {
    return shell(
      <div className="rounded-card border border-border bg-canvas">
        <EmptyState
          icon={<Lock />}
          title="You can’t see Documents in your company"
          description="Ask an admin of your company for access."
        />
      </div>,
    );
  }

  const fileSetIds = new Set(fileSets.map((x) => x.id));
  const companyDocs = documents.filter((d) => fileSetIds.has(d.sourceId));
  const jobSourceIds = new Set(sources.filter(isJob).map((x) => x.id));
  const jobDocs = documents.filter((d) => jobSourceIds.has(d.sourceId)).length;
  const busyCount = companyDocs.filter(
    (d) => d.status === "pending" || d.status === "processing",
  ).length;
  const openDoc = opened
    ? (documents.find((d) => d.id === opened) ?? null)
    : null;
  const perms = {
    update: can("knowledge.update"),
    reindex: can("knowledge.reindex"),
    delete: can("knowledge.delete"),
  };

  const startAdding = (next: Mode) => {
    pick(next);
    addCard.current?.scrollIntoView({ block: "start" });
  };

  return shell(
    <>
      {loadError ? (
        <Alert
          kind="warning"
          title="Couldn’t refresh your documents"
          action={
            <Button
              variant="secondary"
              size="sm"
              loading={retrying}
              onClick={() => void retry()}
            >
              Retry
            </Button>
          }
        >
          What you see is from the last time it loaded.
        </Alert>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="min-w-0 space-y-6">
          {/* Nothing yet and able to add: the "Add your first document" box below is the page, so no empty list above it. */}
          {companyDocs.length === 0 && websites.length + questionSets.length === 0 && can("knowledge.create") ? null : (
          <section aria-labelledby="knowledge-docs" className="space-y-4">
            <h2
              id="knowledge-docs"
              ref={docsHeading}
              tabIndex={-1}
              className="m-0 flex items-center gap-2.5 text-title font-semibold text-text"
            >
              Documents
              {companyDocs.length > 0 ? (
                <span className={COUNT}>{companyDocs.length}</span>
              ) : null}
            </h2>
            <p role="status" className="sr-only">
              {busyCount > 0
                ? `Getting ${busyCount} ${busyCount === 1 ? "document" : "documents"} ready`
                : ""}
            </p>
            {companyDocs.length === 0 ? (
              <div className="rounded-card border border-border bg-canvas">
                <EmptyState
                  headingLevel={3}
                  icon={<FileText />}
                  title="No company documents yet"
                  description={
                    can("knowledge.create")
                      ? "Upload a file or paste text, and your assistant can answer from it."
                      : "Ask an admin of your company to add your policies and facts about the company."
                  }
                  action={
                    can("knowledge.create") ? (
                      <>
                        <Button onClick={() => startAdding("file")}>
                          Upload a file
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => startAdding("paste")}
                        >
                          Paste text
                        </Button>
                      </>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <ListRows
                aria-label="Documents"
                columns="minmax(0,1fr) auto auto"
                header={
                  <>
                    <span>Document</span>
                    <span>Status</span>
                    <span className="sr-only">Actions</span>
                  </>
                }
              >
                {companyDocs.map((d) => {
                  const state = DOC_STATE[d.status] ?? UNKNOWN_STATE;
                  const details = [
                    kindOf(d.contentType),
                    d.byteSize > 0 ? formatBytes(d.byteSize) : null,
                    d.version > 1 ? `Version ${d.version}` : null,
                    d.createdAt
                      ? `Added ${formatWhen(d.createdAt).split(",")[0]}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <ListRow key={d.id}>
                      <ListRowPrimary
                        avatar={
                          <IconTile className="size-9 rounded-input [&_svg]:size-4">
                            <FileText />
                          </IconTile>
                        }
                        title={d.name}
                        meta={
                          d.status === "failed" ? (
                            // Wraps, unlike the usual one-line meta: the reason is the next step.
                            <span className="block whitespace-normal text-status-danger-text">
                              {plainServerText(d.failureReason) ??
                                COULD_NOT_READ}
                              {perms.reindex ? (
                                // Under the reason, not in the actions column: three buttons there squeeze every name.
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  className="mt-2 flex"
                                  loading={reindexing === d.id}
                                  onClick={() => void onReindex(d)}
                                >
                                  <RotateCw aria-hidden strokeWidth={1.5} />
                                  Try again
                                  <span className="sr-only"> {d.name}</span>
                                </Button>
                              ) : null}
                            </span>
                          ) : d.status === "pending" ||
                            d.status === "processing" ? (
                            <span className="block whitespace-normal">
                              This usually takes under 2 minutes
                              {details ? ` · ${details}` : ""}
                            </span>
                          ) : (
                            details ? (
                              <span className="block whitespace-normal">{details}</span>
                            ) : undefined
                          )
                        }
                      />
                      <ListCell kind="tag">
                        <StatusBadge tone={state.tone} icon={state.icon}>
                          {state.label}
                        </StatusBadge>
                      </ListCell>
                      <ListCell kind="actions">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => setOpened(d.id)}
                        >
                          Open
                          <span className="sr-only"> {d.name}</span>
                        </Button>
                        {perms.delete ? (
                          <IconButton
                            size="sm"
                            variant="quiet"
                            label={`Remove ${d.name}`}
                            onClick={() =>
                              askRemove({
                                kind: "document",
                                id: d.id,
                                name: d.name,
                              })
                            }
                          >
                            <Trash2 aria-hidden strokeWidth={1.5} />
                          </IconButton>
                        ) : null}
                      </ListCell>
                    </ListRow>
                  );
                })}
              </ListRows>
            )}
            {jobDocs > 0 ? (
              <p className="m-0 text-meta text-text-3">
                Documents that belong to one hiring job stay on that job and
                aren’t listed here.
              </p>
            ) : null}
          </section>
          )}

          {websites.length > 0 ? (
            <section aria-labelledby="knowledge-sites" className="space-y-4">
              <h2
                id="knowledge-sites"
                className="m-0 flex items-center gap-2.5 text-title font-semibold text-text"
              >
                Websites
                <span className={COUNT}>{websites.length}</span>
              </h2>
              {websites.map((w) => (
                <WebsiteCard
                  key={w.id}
                  source={w}
                  pages={documents.filter((d) => d.sourceId === w.id)}
                  canUpdate={perms.update}
                  canRefresh={perms.reindex}
                  canDelete={perms.delete}
                  onRemove={() =>
                    askRemove({ kind: "website", id: w.id, name: w.name })
                  }
                  onChanged={reload}
                />
              ))}
            </section>
          ) : null}

          {questionSets.length > 0 ? (
            <section aria-labelledby="knowledge-qa" className="space-y-4">
              <h2
                id="knowledge-qa"
                className="m-0 flex items-center gap-2.5 text-title font-semibold text-text"
              >
                Questions and answers
                <span className={COUNT}>{questionSets.length}</span>
              </h2>
              {questionSets.map((q) => (
                <QuestionSet
                  key={q.id}
                  source={q}
                  canCreate={can("knowledge.create")}
                  canUpdate={perms.update}
                  canDelete={perms.delete}
                  onRemoveSet={() =>
                    askRemove({ kind: "questions", id: q.id, name: q.name })
                  }
                />
              ))}
            </section>
          ) : null}

          {can("knowledge.create") ? (
            <section
              ref={addCard}
              aria-labelledby="knowledge-add"
              className={CARD}
            >
              <h2
                id="knowledge-add"
                className="m-0 text-title font-semibold text-text"
              >
                {companyDocs.length + websites.length + questionSets.length ===
                0
                  ? "Add your first document"
                  : "Add to your documents"}
              </h2>
              <p className="mb-0 mt-1 text-text-2">
                A file, text you paste, questions and answers, or a website. A
                PDF with real text works better than a scan.
              </p>
              <form
                onSubmit={onAdd}
                className="mt-5 grid max-w-xl gap-4"
                noValidate
              >
                <Segmented
                  label="How to add it"
                  value={mode}
                  onValueChange={pick}
                  options={[
                    { value: "file", label: "Upload a file" },
                    { value: "paste", label: "Paste text" },
                    { value: "questions", label: "Add questions and answers" },
                    { value: "website", label: "Import a website" },
                  ]}
                  className="flex-wrap justify-self-start overflow-visible"
                />
                {(mode === "file" || mode === "paste") &&
                fileSets.length > 1 ? (
                  <Field label="Group">
                    <Select
                      value={uploadSource}
                      onChange={(e) => setUploadSource(e.target.value)}
                    >
                      {fileSets.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : null}
                {mode === "file" ? (
                  <Field
                    label="File"
                    hint="PDF, Word, PowerPoint or plain text, up to 10 MB."
                  >
                    <FileInput
                      key={fileInputKey}
                      accept={ACCEPT_DOCUMENT}
                      maxBytes={MAX_BYTES}
                      variant="dropzone"
                      onFileChange={setDocFile}
                      emptyLabel="Drop a PDF, Word, PowerPoint or text file here"
                    />
                  </Field>
                ) : null}
                {mode === "paste" ? (
                  <>
                    <Field
                      label="Name"
                      hint="How it shows in the list. It’s saved as a text file."
                    >
                      <Input
                        value={pasteName}
                        onChange={(e) => setPasteName(e.target.value)}
                        placeholder="For example, Opening hours"
                      />
                    </Field>
                    <Field label="Text">
                      <Textarea
                        value={pasteContent}
                        onChange={(e) => setPasteContent(e.target.value)}
                        placeholder="Paste the document’s text here"
                        required
                        rows={8}
                      />
                    </Field>
                  </>
                ) : null}
                {mode === "questions" ? (
                  <Field
                    label="Name of the list"
                    hint="For example, Common questions. You add the questions once it is made."
                  >
                    <Input
                      value={setName}
                      onChange={(e) => setSetName(e.target.value)}
                      required
                      minLength={2}
                      maxLength={120}
                    />
                  </Field>
                ) : null}
                {mode === "website" ? (
                  <>
                    <Field
                      label="Address"
                      error={fieldErrors.url}
                      hint="Paste your website address. HRVoice reads what any visitor can read."
                    >
                      <Input
                        type="url"
                        inputMode="url"
                        value={site.url}
                        onChange={(e) =>
                          setSite({ ...site, url: e.target.value })
                        }
                        placeholder="https://www.example.com"
                        autoComplete="off"
                        spellCheck={false}
                        required
                      />
                    </Field>
                    <Field
                      label="Name"
                      error={fieldErrors.name}
                      hint="How it shows in the list."
                    >
                      <Input
                        value={site.name}
                        onChange={(e) =>
                          setSite({ ...site, name: e.target.value })
                        }
                        minLength={2}
                        maxLength={120}
                        required
                      />
                    </Field>
                    <div className="grid gap-1.5">
                      <span
                        aria-hidden
                        className="text-label font-medium text-text"
                      >
                        What to read
                      </span>
                      <Segmented
                        label="What to read"
                        value={site.scope}
                        onValueChange={(scope) => setSite({ ...site, scope })}
                        options={[
                          { value: "page", label: "This page only" },
                          { value: "site", label: "The whole site" },
                        ]}
                        className="justify-self-start"
                      />
                      <p className="m-0 text-meta text-text-3">
                        {site.scope === "site"
                          ? "Up to 50 pages of the same site, two links deep."
                          : "Only the page at this address."}
                      </p>
                    </div>
                    <Field label="Update it">
                      <Select
                        value={site.refresh}
                        onChange={(e) =>
                          setSite({
                            ...site,
                            refresh: e.target.value as Refresh,
                          })
                        }
                      >
                        {(Object.keys(REFRESH_WORDS) as Refresh[]).map((r) => (
                          <option key={r} value={r}>
                            {REFRESH_WORDS[r]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </>
                ) : null}
                {uploadError ? (
                  <Alert kind="error" title={uploadError.title}>
                    {uploadError.detail}
                  </Alert>
                ) : null}
                <div>
                  <Button type="submit" loading={uploading}>
                    <Plus aria-hidden strokeWidth={1.5} />
                    {mode === "website"
                      ? "Import website"
                      : mode === "questions"
                        ? "Make the set"
                        : mode === "paste"
                          ? "Add text"
                          : "Add document"}
                  </Button>
                </div>
              </form>
            </section>
          ) : null}

          <AskDocuments />
        </div>

        <aside className="min-w-0 space-y-6 lg:pt-11">
          <section aria-labelledby="knowledge-guide" className={CARD}>
            <h2
              id="knowledge-guide"
              className="m-0 text-title font-semibold text-text"
            >
              What goes here
            </h2>
            <ul
              role="list"
              className="m-0 mt-3 list-none space-y-2 p-0 text-text-2"
            >
              {[
                "About the company and how you work",
                "Prices, opening hours and locations",
                "Policies, and answers to what people often ask",
              ].map((item) => (
                <li key={item} className="flex gap-2.5">
                  <Check
                    aria-hidden
                    strokeWidth={1.5}
                    className="mt-0.5 size-4 shrink-0 text-text-3"
                  />
                  {item}
                </li>
              ))}
            </ul>
            <p className="mb-0 mt-4 text-text-2">
              If two answers disagree, HRVoice trusts the one higher in the
              list.
            </p>
          </section>

          {can("knowledge.create") ? (
            <details className="group rounded-card border border-border bg-canvas">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-card px-5 marker:content-none focus-visible:-outline-offset-2 sm:px-6 [&::-webkit-details-marker]:hidden">
                <h2 className="m-0 text-title font-semibold text-text">
                  Groups of documents
                </h2>
                <span className="flex items-center gap-2 text-meta text-text-3">
                  Optional
                  <ChevronDown
                    aria-hidden
                    strokeWidth={1.5}
                    className="size-4 transition-transform duration-fast group-open:rotate-180"
                  />
                </span>
              </summary>
              <div className="border-t border-border px-5 pb-5 pt-4 sm:px-6">
                <p className="m-0 text-text-2">
                  Keep files in groups, for example policies apart from facts about the
                  company.
                </p>
                <form onSubmit={onCreateSource} className="mt-4 grid gap-3">
                  <Field label="Group name">
                    <Input
                      value={sourceName}
                      onChange={(e) => setSourceName(e.target.value)}
                      placeholder="For example, Company policies"
                      required
                      minLength={2}
                    />
                  </Field>
                  <div>
                    <Button
                      type="submit"
                      variant="secondary"
                      size="sm"
                      loading={creatingSet}
                    >
                      Create group
                    </Button>
                  </div>
                </form>
                {fileSets.length > 0 ? (
                  <ul
                    role="list"
                    className="m-0 mt-4 list-none divide-y divide-border border-t border-border p-0"
                  >
                    {fileSets.map((s) => (
                      <li
                        key={s.id}
                        className="flex min-h-12 items-center justify-between gap-3 py-2"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-text">
                            {s.name}
                          </span>
                          <span className="block text-meta tabular-nums text-text-3">
                            {s.documentCount === 0
                              ? "Empty"
                              : `${s.documentCount} ${s.documentCount === 1 ? "file" : "files"}`}
                          </span>
                        </span>
                        {perms.delete ? (
                          <IconButton
                            size="sm"
                            variant="quiet"
                            label={`Remove the group ${s.name}`}
                            onClick={() =>
                              askRemove({ kind: "set", id: s.id, name: s.name })
                            }
                          >
                            <Trash2 aria-hidden strokeWidth={1.5} />
                          </IconButton>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </details>
          ) : null}
        </aside>
      </div>

      {openDoc ? (
        <DocumentDetails
          doc={openDoc}
          perms={perms}
          onClose={() => setOpened(null)}
          onChanged={reload}
          onReread={() => void onReindex(openDoc)}
          onRemove={() =>
            askRemove({ kind: "document", id: openDoc.id, name: openDoc.name })
          }
          rereading={reindexing === openDoc.id}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          open={removeOpen}
          onOpenChange={setRemoveOpen}
          title={`Remove ${removing.name}?`}
          body={REMOVE_BODY[removing.kind]}
          confirmLabel="Remove"
          tone="danger"
          busy={removeBusy}
          error={removeError}
          onConfirm={() => void confirmRemove()}
          onCloseAutoFocus={(event) => {
            // The row that opened the dialog is about to go, so focus waits on the list's heading.
            if (!removed.current) return;
            removed.current = false;
            event.preventDefault();
            docsHeading.current?.focus();
          }}
        />
      ) : null}
    </>,
  );
}
