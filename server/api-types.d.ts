/** Generated from server/openapi.json component schemas. Runtime limits and roles remain authoritative in OpenAPI. */

export type BearerRole = "controller" | "profile";

export type SuccessEnvelope<T> = { data: T; requestId: string };

export type FailureEnvelope = ErrorEnvelope;

export type ErrorEnvelope = {
  "error": {
  "code": string;
  "message": string;
};
  "requestId": string;
};

export type Empty = Record<string, never>;

export type TabPreview = {
  "site": string;
  "title": string;
  "active": boolean;
  "pinned": boolean;
  "audible": boolean;
};

export type WindowPreview = {
  "id": number;
  "focused": boolean;
  "minimized": boolean;
  "total": number;
  "tabs": Array<TabPreview>;
};

export type ProfileHeartbeat = {
  "windows"?: Array<WindowPreview>;
  "windowChanges"?: Array<WindowPreview>;
  "removedWindowIds"?: Array<number>;
};

export type ProfileWindows = {
  "profileId": string;
  "updatedAt": number;
  "windows": Array<WindowPreview>;
};

export type Profile = {
  "id": string;
  "name": string;
  "browser": "Chrome" | "Edge";
  "directory": string;
  "createdAt": number;
  "lastSeenAt": number;
};

export type ProfileInput = {
  "id": string;
  "name": string;
  "browser": "Chrome" | "Edge";
  "directory"?: string;
};

export type ProfilePatch = {
  "name"?: string;
  "directory"?: string;
};

export type Tab = {
  "id": number;
  "url": string;
  "title": string;
  "index": number;
  "pinned": boolean;
  "active": boolean;
  "hasText": boolean;
  "truncated": boolean;
  "contentStatus"?: "saved" | "skipped" | "discarded" | "unavailable";
  "summary"?: string;
  "text"?: string;
};

/** Extra nested fields are ignored by archive storage. Summary is generated separately and is not accepted as an uploaded saved summary. */

export type TabInput = {
  "id": number;
  "url": string;
  "title"?: string;
  "index"?: number;
  "pinned"?: boolean;
  "active"?: boolean;
  "truncated"?: boolean;
  "contentStatus"?: "saved" | "skipped" | "discarded" | "unavailable";
  "text"?: string;
};

export type Window = {
  "id": number;
  "focused": boolean;
  "tabs": Array<Tab>;
};

export type WindowInput = {
  "id": number;
  "focused"?: boolean;
  "tabs": Array<TabInput>;
};

export type Batch = {
  "id": string;
  "profileId": string;
  "profileName": string;
  "browser": "Chrome" | "Edge";
  "createdAt": number;
  "windows": Array<Window>;
};

/** Immutable snapshot. Maximum 100 windows and 2000 total tabs, maximum 120000 text characters per tab, maximum HTTP body 32 MiB. Duplicate window IDs within a batch and duplicate tab IDs within a window are rejected. browser, if provided, must match the registered Profile. A successful persisted=true is returned only after the database transaction commits. */

export type BatchInput = {
  "id": string;
  "profileId": string;
  "profileName"?: string;
  "browser"?: "Chrome" | "Edge";
  "createdAt": number;
  "windows": Array<WindowInput>;
};

export type Occurrence = {
  "batchId": string;
  "profileId": string;
  "profileName": string;
  "browser": "Chrome" | "Edge";
  "createdAt": number;
  "windowId": number;
  "tabId": number;
  "index": number;
  "pinned": boolean;
  "active": boolean;
  "hasText": boolean;
  "summary"?: string;
};

/** One conservative canonical URL with every matching source occurrence retained. Removes utm_* only. Keeps scheme, www, meaningful query parameters, non-default ports, trailing slash and hashes. A bare homepage is a valid resource. */

export type Page = {
  "key": string;
  "url": string;
  "title": string;
  "site": string;
  "latest": number;
  "occurrences": Array<Occurrence>;
  "windows": number;
  "batches": number;
  "days": number;
};

export type Counts = {
  "tabs": number;
  "pages": number;
  "sites": number;
  "batches": number;
  "windows": number;
  "profiles": number;
};

export type Site = {
  "site": string;
  "latest": number;
  "tabs": number;
  "pages": number;
  "windows": number;
  "batches": number;
  "days": number;
  "profiles": number;
};

/** Archive appearance statistics, not real browsing visits or duration. A site counts once per window snapshot. Dates are UTC. Sites rank by batches, windows, days, then recency. */

export type Stats = {
  "counts": Counts;
  "sites": Array<Site>;
};

/** The target Profile agent lists and archives its own windows. Omitted windowIds means all eligible windows. Selected IDs are de-duplicated and sorted. The server never closes browser tabs itself. */

export type CapturePayload = {
  "close": boolean;
  "readText": boolean;
  "windowIds"?: Array<number>;
};

/** Original stored identifiers only. Restoring an entire batch omits windowId/tabId. tabId requires windowId. Target Profile must own the original batch. No arbitrary URL is accepted. */

export type RestorePayload = {
  "batchId": string;
  "windowId"?: number;
  "tabId"?: number;
};

export type CommandInput = ({
  "profileId": string;
  "type": "capture";
  "payload": CapturePayload;
} | {
  "profileId": string;
  "type": "restore";
  "payload": RestorePayload;
});

/** Browser actions execute only in the target original Profile agent. queued/expired leased may be claimed. Claim leases last 30 seconds. start must be durably accepted before the agent acts. Capture deadline is 10 minutes, restore deadline 2 minutes, renewable up to one hour from start. Expired started becomes unknown and is never automatically retried. Only queued/leased commands can be cancelled. The caller must inspect unknown actions before intentionally creating a new command. A partial browser operation may explicitly complete with uncertain=true and an error, producing unknown. Repeating that exact acknowledged outcome is idempotent. An unknown created only by expiry has no recorded outcome and cannot accept a late completion. */

export type Command = {
  "id": string;
  "profileId": string;
  "type": "capture" | "restore";
  "payload": (CapturePayload | RestorePayload);
  "status": "queued" | "leased" | "started" | "succeeded" | "failed" | "cancelled" | "unknown";
  "createdAt": number;
  "updatedAt": number;
  "leaseExpiresAt": (number | null);
  "startedAt": (number | null);
  "deadline": (number | null);
  "completedAt": (number | null);
  "attempts": number;
  "result"?: unknown;
  "error"?: string;
  "uncertain"?: true;
};

export type ClaimedCommand = (Command & {
  "leaseToken": string;
});

export type LeaseInput = {
  "leaseToken": string;
};

/** The serialized outcome is at most 64 KiB. result and error are mutually exclusive. An omitted outcome is successful. uncertain, if present, must be true and requires a nonempty error without result. Such a reported partial action becomes unknown, never automatically retried. Repeating the same acknowledged outcome with the same lease is idempotent, including an acknowledged unknown. An unknown caused by deadline expiry has no acknowledged outcome and rejects late completion. */

export type CompleteInput = { leaseToken: string } & ({ result?: unknown; error?: never; uncertain?: never } | { error: string; result?: never; uncertain?: true });

export type SummaryJobInput = {
  "batchId": string;
  "windowId": number;
  "tabId": number;
  "modelId": string;
};

/** Persistent AI task using captured body from the original archive and a server-configured model ID. Never accepts endpoint or API key from a task request. Sends at most the first 16000 trimmed body characters, provider timeout 45 seconds. Default concurrency 1, configurable up to 2. Interrupted running jobs become failed on restart. Configuration fingerprint changes prevent queued text being sent to a changed model/endpoint. No automatic paid retry. Cancelled/failed late output cannot overwrite the saved result. */

export type SummaryJob = {
  "id": string;
  "profileId": string;
  "batchId": string;
  "windowId": number;
  "tabId": number;
  "modelId": string;
  "status": "queued" | "running" | "succeeded" | "failed" | "cancelled";
  "createdAt": number;
  "updatedAt": number;
  "startedAt": (number | null);
  "finishedAt": (number | null);
  "inputChars": number;
  "sentChars": number;
  "truncated": boolean;
  "summary": (string | null);
  "error": (string | null);
  "retryOf": (string | null);
  "idempotencyKey": (string | null);
};

export type Model = {
  "id": string;
  "provider": "ollama" | "openai";
  "model": string;
  "origin": string;
  "credentialConfigured": boolean;
};

export type Excerpt = {
  "kind": "extractive";
  "text": string;
  "hasText": boolean;
  "truncated": boolean;
};

export type Capabilities = {
  "apiVersion": "v1";
  "archive": {
  "maxBodyBytes": 33554432;
  "maxWindows": 100;
  "maxTabs": 2000;
  "maxTextCharsPerTab": 120000;
};
  "restore": {
  "originalProfileOnly": true;
  "states": Array<string>;
  "automaticRetryAfterStart": false;
};
  "summaries": {
  "maxInputChars": 16000;
  "concurrency": number;
  "automaticPaidRetry": false;
};
  "storage": {
  "local": true;
  "engine": "SQLite";
  "textLoadedOnDemand": true;
};
};

/** HTTP body for completing a leased browser command, including explicit partial-action uncertainty. */

export type CommandCompletion = CompleteInput;
