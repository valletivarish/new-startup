/**
 * What the parts of the platform say to each other about who may be called (ADR-011, ADR-013).
 * Types only: the gate lives in integrations/call-gate.ts, the lists in contacts/, the phone line in
 * telephony/, and calls about any subject in calls/.
 */

export type CallPurpose = 'service' | 'promotional';

/** Who is acting. The nil uuid stands for the system (sweeps, the voice service). */
export interface CallActor {
  readonly organizationId: string;
  readonly userId: string;
}

/** Why a call may not go out. Stored on call_requests.reason and shown in plain words on screen. */
export type GateReason =
  | 'calls_blocked' // a platform admin stopped this company's calls
  | 'invalid_number'
  | 'country_not_allowed'
  | 'platform_blocked_number'
  | 'opted_out'
  | 'no_consent'
  | 'consent_expired' // agreed longer ago than CONSENT_SERVICE_DAYS
  | 'promotional_not_allowed' // promotional calls stay closed until decision D-1
  | 'dnd'
  | 'outside_calling_hours';

export type GateAnswer =
  | { ok: true }
  /** `until`: the same call would pass then (calling hours). Without it, the call never goes out. */
  | { ok: false; reason: GateReason; message: string; until?: Date };

export interface GateRequest {
  /** As stored; the gate turns it into E.164. */
  phone: string | null;
  purpose: CallPurpose;
  /** When they last agreed to calls for this purpose (a candidate's consent_at, a contact's latest consent); null: never, or taken back. */
  consentedAt: Date | null;
  at: Date;
}

export interface CallGate {
  check(actor: CallActor, call: GateRequest): Promise<GateAnswer>;
}

export interface Suppression {
  id: string;
  phone: string;
  source: 'asked_on_call' | 'added_by_team' | 'import' | 'api';
  note: string | null;
  createdAt: string;
}

export interface Suppressions {
  has(organizationId: string, e164: string): Promise<boolean>;
  /**
   * "Stop calling me", said on a call: saves the number that call was with and cancels everything queued
   * or scheduled for it. Safe to run twice. Never throws for a call without a number (a browser call).
   */
  addFromCall(organizationId: string, voiceSessionId: string): Promise<void>;
}

/** Places a call from one agent to one contact, or opens it in a browser. Lives in calls/agent-calls.service.ts. */
export interface AgentCalls {
  /** The gate, limits and minutes are checked here, just before the dial. Throws ApiError like startOutboundPhoneCall. */
  dial(
    actor: CallActor,
    call: {
      agentId: string;
      contactId: string;
      purpose: CallPurpose;
      now?: Date;
      campaign?: CampaignDial;
      /** A call asked for with a practice key (nx_test_): the practice line, no minutes (05 N11). */
      practice?: boolean;
      /** What the assistant is told on this call (POST /v1/calls `variables`). */
      details?: Record<string, string>;
    },
  ): Promise<{ voiceSessionId: string }>;
}

/** What a call of a campaign adds to a dial (campaigns/runner.ts): its limits, its details, the line it goes out on. */
export interface CampaignDial {
  id: string;
  startedAt: Date | null;
  /** The assistant version saved at Start; null: the one published now. */
  agentVersionId?: string | null;
  callsAtOnce: number;
  callsPerDay: number | null;
  /** What the assistant is told on every call of the campaign (an offer, a date). */
  details: Record<string, string>;
  /** The practice line: nobody's phone rings (a workspace with no calling line, switch T9). */
  practice: boolean;
  /** The workspace's calling number this campaign goes out from; null: the shared pool. */
  callingNumberId: string | null;
  /** A call back the person asked for: the gap between calls and the daily cap do not hold it. */
  callback: boolean;
  /** The least time between two calls to one person from different sources; shortened by switch T1. */
  gapMs?: number;
}

/** The part of the phone line that ends a call. Lives in telephony/. */
export interface CallHangUp {
  /** Resolves when the carrier accepted it, or when the call had already ended. */
  hangUp(callId: string, provider?: string | null): Promise<void>;
}
