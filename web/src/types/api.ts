/**
 * Strict TypeScript contract for TabOOM Local HTTP API v1.
 * Mirrors server/api-types.d.ts and server/app.mjs response shapes.
 */

export type BearerRole = 'controller' | 'profile';

export type BrowserType = 'Chrome' | 'Edge';

export interface SuccessEnvelope<T> {
  data: T;
  requestId: string;
}

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
  };
  requestId: string;
}

export type FailureEnvelope = ErrorEnvelope;

export type Empty = Record<string, never>;

export interface Profile {
  id: string;
  name: string;
  browser: BrowserType;
  directory: string;
  createdAt: number;
  lastSeenAt: number;
}

export interface WindowPreview {
  id: number;
  focused: boolean;
  minimized: boolean;
  total: number;
  tabs: { site: string; title: string; active: boolean; pinned: boolean; audible: boolean }[];
}

export interface ProfileWindows {
  profileId: string;
  updatedAt: number;
  windows: WindowPreview[];
}

export interface ProfileHeartbeat {
  windows?: WindowPreview[];
  windowChanges?: WindowPreview[];
  removedWindowIds?: number[];
}

export interface ProfileInput {
  id: string;
  name: string;
  browser: BrowserType;
  directory?: string;
}

export interface ProfilePatch {
  name?: string;
  directory?: string;
}

export type ContentStatus = 'saved' | 'skipped' | 'discarded' | 'unavailable';

export interface Tab {
  id: number;
  url: string;
  title: string;
  index: number;
  pinned: boolean;
  active: boolean;
  hasText: boolean;
  truncated: boolean;
  contentStatus?: ContentStatus;
  summary?: string;
  text?: string;
}

export interface TabInput {
  id: number;
  url: string;
  title?: string;
  index?: number;
  pinned?: boolean;
  active?: boolean;
  truncated?: boolean;
  contentStatus?: ContentStatus;
  text?: string;
}

export interface Window {
  id: number;
  focused: boolean;
  tabs: Tab[];
}

export interface WindowInput {
  id: number;
  focused?: boolean;
  tabs: TabInput[];
}

export interface Batch {
  id: string;
  profileId: string;
  profileName: string;
  browser: BrowserType;
  createdAt: number;
  windows: Window[];
}

export interface BatchInput {
  id: string;
  profileId: string;
  profileName?: string;
  browser?: BrowserType;
  createdAt: number;
  windows: WindowInput[];
}

export interface Occurrence {
  batchId: string;
  profileId: string;
  profileName: string;
  browser: BrowserType;
  createdAt: number;
  windowId: number;
  tabId: number;
  index: number;
  pinned: boolean;
  active: boolean;
  hasText: boolean;
  summary?: string;
}

export interface Page {
  key: string;
  url: string;
  title: string;
  site: string;
  latest: number;
  occurrences: Occurrence[];
  windows: number;
  batches: number;
  days: number;
}

export interface Counts {
  tabs: number;
  pages: number;
  sites: number;
  batches: number;
  windows: number;
  profiles: number;
}

export interface Site {
  site: string;
  latest: number;
  tabs: number;
  pages: number;
  windows: number;
  batches: number;
  days: number;
  profiles: number;
}

export interface Stats {
  counts: Counts;
  sites: Site[];
}

export interface CapturePayload {
  close: boolean;
  readText: boolean;
  windowIds?: number[];
}

export interface RestorePayload {
  batchId: string;
  windowId?: number;
  tabId?: number;
}

export type CommandInput =
  | {
      profileId: string;
      type: 'capture';
      payload: CapturePayload;
    }
  | {
      profileId: string;
      type: 'restore';
      payload: RestorePayload;
    };

export type CommandStatus =
  | 'queued'
  | 'leased'
  | 'started'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'unknown';

export interface Command {
  id: string;
  profileId: string;
  type: 'capture' | 'restore';
  payload: CapturePayload | RestorePayload;
  status: CommandStatus;
  createdAt: number;
  updatedAt: number;
  leaseExpiresAt: number | null;
  startedAt: number | null;
  deadline: number | null;
  completedAt: number | null;
  attempts: number;
  result?: unknown;
  error?: string;
  uncertain?: true;
}

export type ClaimedCommand = Command & {
  leaseToken: string;
};

export interface LeaseInput {
  leaseToken: string;
}

export type CompleteInput = { leaseToken: string } & (
  | { result?: unknown; error?: never; uncertain?: never }
  | { error: string; result?: never; uncertain?: true }
);

export type CommandCompletion = CompleteInput;

export interface SummaryJobInput {
  batchId: string;
  windowId: number;
  tabId: number;
  modelId: string;
}

export type SummaryJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface SummaryJob {
  id: string;
  profileId: string;
  batchId: string;
  windowId: number;
  tabId: number;
  modelId: string;
  status: SummaryJobStatus;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  inputChars: number;
  sentChars: number;
  truncated: boolean;
  summary: string | null;
  error: string | null;
  retryOf: string | null;
  idempotencyKey: string | null;
}

export interface Model {
  id: string;
  provider: 'ollama' | 'openai';
  model: string;
  origin: string;
  credentialConfigured: boolean;
}

export interface Excerpt {
  kind: 'extractive';
  text: string;
  hasText: boolean;
  truncated: boolean;
}

export interface Capabilities {
  apiVersion: 'v1';
  archive: {
    maxBodyBytes: 33554432;
    maxWindows: 100;
    maxTabs: 2000;
    maxTextCharsPerTab: 120000;
  };
  restore: {
    originalProfileOnly: true;
    states: string[];
    automaticRetryAfterStart: false;
  };
  summaries: {
    maxInputChars: 16000;
    concurrency: number;
    automaticPaidRetry: false;
  };
  storage: {
    local: true;
    engine: 'SQLite';
    textLoadedOnDemand: true;
  };
}

/* Additional HTTP response envelopes defined by server/app.mjs */

export interface HealthResponse {
  status: 'ok' | 'stopping';
  version: string;
  /** Short-lived challenge the server rotates every 30 seconds. */
  nonce: string;
  /** HMAC-SHA256(controller token, 'taboom-session-v1:' + nonce), base64url. */
  proof: string;
}

export interface ProfileCreateResponse {
  profile: Profile;
  token?: string;
}

export interface PairingInput {
  id: string;
  browser: BrowserType;
  name: string;
  directory?: string;
}

export interface PairingResponse {
  ticket: string;
  profileId: string;
  expiresAt: number;
}

export interface TokenRotateResponse {
  profileId: string;
  token: string;
}

export interface WakeResponse {
  requested: true;
  profileId: string;
  browser: BrowserType;
  directory: string;
}

export interface BatchListResponse {
  items: Batch[];
  nextCursor: string | null;
}

export interface BatchDeleteResponse {
  deleted: true;
  id: string;
}

export interface PageListResponse {
  items: Page[];
  nextCursor: string | null;
  counts: Counts;
}

export interface SiteListResponse {
  items: Site[];
  total: number;
}

export interface ConnectionConfig {
  baseUrl: string;
  token: string;
  rememberToken: boolean;
}

export class TabOomApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId: string | null;

  constructor(status: number, code: string, message: string, requestId: string | null = null) {
    super(message);
    this.name = 'TabOomApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export interface TabOomClient {
  health(): Promise<HealthResponse>;
  getCapabilities(): Promise<Capabilities>;

  listProfiles(): Promise<Profile[]>;
  listWindows(): Promise<ProfileWindows[]>;
  getProfile(id: string): Promise<Profile>;
  registerProfile(input: ProfileInput): Promise<ProfileCreateResponse>;
  createPairing(input: PairingInput): Promise<PairingResponse>;
  updateProfile(id: string, patch: ProfilePatch): Promise<Profile>;
  rotateProfileToken(id: string): Promise<TokenRotateResponse>;
  wakeProfile(id: string): Promise<WakeResponse>;

  listBatches(params?: {
    profileId?: string;
    limit?: number;
    cursor?: string;
  }): Promise<BatchListResponse>;
  getBatch(id: string, opts?: { includeText?: boolean }): Promise<Batch>;
  deleteBatch(id: string): Promise<BatchDeleteResponse>;

  getTab(
    batchId: string,
    windowId: number,
    tabId: number,
    opts?: { includeText?: boolean }
  ): Promise<Tab>;
  getTabExcerpt(batchId: string, windowId: number, tabId: number): Promise<Excerpt>;

  listPages(params?: {
    profileId?: string;
    query?: string;
    site?: string;
    limit?: number;
    cursor?: string;
  }): Promise<PageListResponse>;
  getStats(params?: { profileId?: string }): Promise<Stats>;
  listSites(params?: { profileId?: string; limit?: number }): Promise<SiteListResponse>;

  listModels(): Promise<Model[]>;
  createSummaryJob(input: SummaryJobInput, idempotencyKey?: string): Promise<SummaryJob>;
  listSummaryJobs(params?: { profileId?: string; limit?: number }): Promise<SummaryJob[]>;
  getSummaryJob(id: string): Promise<SummaryJob>;
  cancelSummaryJob(id: string): Promise<SummaryJob>;
  retrySummaryJob(id: string, idempotencyKey?: string): Promise<SummaryJob>;

  createCommand(input: CommandInput, idempotencyKey?: string): Promise<Command>;
  listCommands(params?: { profileId?: string; limit?: number }): Promise<Command[]>;
  getCommand(id: string): Promise<Command>;
  cancelCommand(id: string): Promise<Command>;
}
