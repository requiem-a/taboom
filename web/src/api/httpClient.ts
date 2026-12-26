import {
  TabOomApiError,
  type Batch,
  type BatchDeleteResponse,
  type BatchListResponse,
  type Capabilities,
  type Command,
  type CommandInput,
  type ErrorEnvelope,
  type Excerpt,
  type HealthResponse,
  type Model,
  type PageListResponse,
  type PairingInput,
  type PairingResponse,
  type Profile,
  type ProfileCreateResponse,
  type ProfileInput,
  type ProfilePatch,
  type ProfileWindows,
  type SiteListResponse,
  type Stats,
  type SuccessEnvelope,
  type SummaryJob,
  type SummaryJobInput,
  type Tab,
  type TabOomClient,
  type TokenRotateResponse,
  type WakeResponse,
} from '../types/api';
import { isValidIdempotencyKey, makeIdempotencyKey } from './idempotency';
import { requestExtensionPoll } from './extensionBridge';
import { DEFAULT_BASE_URL, normalizeBaseUrl, normalizeControllerToken } from './storage';

export { TabOomApiError };

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  requireAuth?: boolean;
  headers?: Record<string, string>;
  allowNotModified?: boolean;
  onResponse?: (response: Response) => void;
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (!candidate.error || typeof candidate.error !== 'object') return false;
  const err = candidate.error as Record<string, unknown>;
  return typeof err.code === 'string' && typeof err.message === 'string';
}

function isSuccessEnvelope<T>(value: unknown): value is SuccessEnvelope<T> {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return 'data' in candidate && typeof candidate.requestId === 'string';
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : '';
}

export class HttpTabOomClient implements TabOomClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private windowsCache?: { etag: string; items: ProfileWindows[] };

  constructor(baseUrl: string = DEFAULT_BASE_URL, token: string = '') {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.token = normalizeControllerToken(token);
  }

  private async request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const method = opts.method ?? 'GET';
    const requireAuth = opts.requireAuth ?? true;
    const headers: Record<string, string> = {};
    Object.assign(headers, opts.headers);

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    } else if (requireAuth) {
      throw new TabOomApiError(
        401,
        'UNAUTHORIZED',
        '尚未配置控制端 Bearer 令牌，请先在连接设置中填写。',
        null
      );
    }

    let serializedBody: string | undefined;
    if (method === 'POST' || method === 'PATCH') {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(opts.body === undefined ? {} : opts.body);
    }

    if (opts.idempotencyKey !== undefined) {
      if (!isValidIdempotencyKey(opts.idempotencyKey)) {
        throw new TabOomApiError(
          400,
          'IDEMPOTENCY_KEY_REQUIRED',
          'Idempotency-Key 必须为 1–128 位字母、数字或 _ . : - 字符。',
          null
        );
      }
      headers['Idempotency-Key'] = opts.idempotencyKey;
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: serializedBody,
        credentials: 'omit',
        redirect: 'error',
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : '无法连接本机 TabOOM 服务';
      throw new TabOomApiError(
        0,
        'NETWORK_ERROR',
        `无法连接到 ${this.baseUrl}（${detail}）。请确认本机后端已启动并使用 --ui-origin 允许当前前端来源。`,
        null
      );
    }

    opts.onResponse?.(response);
    if (response.status === 304 && opts.allowNotModified) return undefined as T;

    const headerRequestId = response.headers.get('X-Request-Id');
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      if (!response.ok) {
        throw new TabOomApiError(
          response.status,
          'HTTP_ERROR',
          `服务返回状态码 ${response.status}`,
          headerRequestId
        );
      }
      throw new TabOomApiError(
        response.status,
        'INVALID_RESPONSE',
        '服务响应不是有效的 JSON 信封。',
        headerRequestId
      );
    }

    if (!response.ok) {
      if (isErrorEnvelope(payload)) {
        throw new TabOomApiError(
          response.status,
          payload.error.code,
          payload.error.message,
          payload.requestId || headerRequestId
        );
      }
      throw new TabOomApiError(
        response.status,
        'HTTP_ERROR',
        `请求失败（HTTP ${response.status}）`,
        headerRequestId
      );
    }

    if (isSuccessEnvelope<T>(payload)) {
      return payload.data;
    }

    throw new TabOomApiError(
      response.status,
      'INVALID_ENVELOPE',
      '响应缺少标准 data/requestId 信封。',
      headerRequestId
    );
  }

  health(): Promise<HealthResponse> {
    return this.request<HealthResponse>('/health', { requireAuth: false });
  }

  getCapabilities(): Promise<Capabilities> {
    return this.request<Capabilities>('/api/v1/capabilities');
  }

  listProfiles(): Promise<Profile[]> {
    return this.request<Profile[]>('/api/v1/profiles');
  }

  listWindows(): Promise<ProfileWindows[]> {
    const cached = this.windowsCache;
    let responseEtag = '';
    return this.request<ProfileWindows[] | undefined>('/api/v1/windows', {
      allowNotModified: true,
      ...(cached ? { headers: { 'If-None-Match': cached.etag } } : {}),
      onResponse: response => {
        if (response.status === 304) return;
        responseEtag = response.headers.get('ETag') ?? '';
      }
    }).then(items => {
      if (items === undefined) return this.windowsCache?.items ?? cached?.items ?? [];
      if (responseEtag) this.windowsCache = { etag: responseEtag, items };
      return items;
    });
  }

  getProfile(id: string): Promise<Profile> {
    return this.request<Profile>(`/api/v1/profiles/${encodeURIComponent(id)}`);
  }

  registerProfile(input: ProfileInput): Promise<ProfileCreateResponse> {
    const body: ProfileInput = {
      id: input.id,
      name: input.name,
      browser: input.browser,
      ...(input.directory !== undefined ? { directory: input.directory } : {}),
    };
    return this.request<ProfileCreateResponse>('/api/v1/profiles', {
      method: 'POST',
      body,
    });
  }

  createPairing(input: PairingInput): Promise<PairingResponse> {
    return this.request<PairingResponse>('/api/v1/pairings', {
      method: 'POST',
      body: {
        id: input.id,
        browser: input.browser,
        name: input.name,
        directory: input.directory ?? '',
      },
    });
  }

  updateProfile(id: string, patch: ProfilePatch): Promise<Profile> {
    const body: ProfilePatch = {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.directory !== undefined ? { directory: patch.directory } : {}),
    };
    return this.request<Profile>(`/api/v1/profiles/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body,
    });
  }

  rotateProfileToken(id: string): Promise<TokenRotateResponse> {
    return this.request<TokenRotateResponse>(
      `/api/v1/profiles/${encodeURIComponent(id)}/token`,
      {
        method: 'POST',
        body: {},
      }
    );
  }

  wakeProfile(id: string): Promise<WakeResponse> {
    return this.request<WakeResponse>(
      `/api/v1/profiles/${encodeURIComponent(id)}/wake`,
      {
        method: 'POST',
        body: {},
      }
    );
  }

  listBatches(params?: {
    profileId?: string;
    limit?: number;
    cursor?: string;
  }): Promise<BatchListResponse> {
    const qs = buildQuery({
      profileId: params?.profileId,
      limit: params?.limit,
      cursor: params?.cursor,
    });
    return this.request<BatchListResponse>(`/api/v1/batches${qs}`);
  }

  getBatch(id: string, opts?: { includeText?: boolean }): Promise<Batch> {
    const qs = buildQuery({
      includeText: opts?.includeText,
    });
    return this.request<Batch>(`/api/v1/batches/${encodeURIComponent(id)}${qs}`);
  }

  deleteBatch(id: string): Promise<BatchDeleteResponse> {
    return this.request<BatchDeleteResponse>(`/api/v1/batches/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  getTab(
    batchId: string,
    windowId: number,
    tabId: number,
    opts?: { includeText?: boolean }
  ): Promise<Tab> {
    const qs = buildQuery({
      includeText: opts?.includeText,
    });
    return this.request<Tab>(
      `/api/v1/batches/${encodeURIComponent(batchId)}/windows/${windowId}/tabs/${tabId}${qs}`
    );
  }

  getTabExcerpt(batchId: string, windowId: number, tabId: number): Promise<Excerpt> {
    return this.request<Excerpt>(
      `/api/v1/batches/${encodeURIComponent(batchId)}/windows/${windowId}/tabs/${tabId}/excerpt`
    );
  }

  listPages(params?: {
    profileId?: string;
    query?: string;
    site?: string;
    limit?: number;
    cursor?: string;
  }): Promise<PageListResponse> {
    const qs = buildQuery({
      profileId: params?.profileId,
      query: params?.query,
      site: params?.site,
      limit: params?.limit,
      cursor: params?.cursor,
    });
    return this.request<PageListResponse>(`/api/v1/pages${qs}`);
  }

  getStats(params?: { profileId?: string }): Promise<Stats> {
    const qs = buildQuery({
      profileId: params?.profileId,
    });
    return this.request<Stats>(`/api/v1/stats${qs}`);
  }

  listSites(params?: { profileId?: string; limit?: number }): Promise<SiteListResponse> {
    const qs = buildQuery({
      profileId: params?.profileId,
      limit: params?.limit,
    });
    return this.request<SiteListResponse>(`/api/v1/sites${qs}`);
  }

  listModels(): Promise<Model[]> {
    return this.request<Model[]>('/api/v1/models');
  }

  createSummaryJob(input: SummaryJobInput, idempotencyKey?: string): Promise<SummaryJob> {
    return this.request<SummaryJob>('/api/v1/summary-jobs', {
      method: 'POST',
      body: input,
      idempotencyKey: idempotencyKey ?? makeIdempotencyKey('summary'),
    });
  }

  listSummaryJobs(params?: { profileId?: string; limit?: number }): Promise<SummaryJob[]> {
    const qs = buildQuery({
      profileId: params?.profileId,
      limit: params?.limit,
    });
    return this.request<SummaryJob[]>(`/api/v1/summary-jobs${qs}`);
  }

  getSummaryJob(id: string): Promise<SummaryJob> {
    return this.request<SummaryJob>(`/api/v1/summary-jobs/${encodeURIComponent(id)}`);
  }

  cancelSummaryJob(id: string): Promise<SummaryJob> {
    return this.request<SummaryJob>(
      `/api/v1/summary-jobs/${encodeURIComponent(id)}/cancel`,
      {
        method: 'POST',
        body: {},
      }
    );
  }

  retrySummaryJob(id: string, idempotencyKey?: string): Promise<SummaryJob> {
    return this.request<SummaryJob>(
      `/api/v1/summary-jobs/${encodeURIComponent(id)}/retry`,
      {
        method: 'POST',
        body: {},
        idempotencyKey: idempotencyKey ?? makeIdempotencyKey('summary-retry'),
      }
    );
  }

  async createCommand(input: CommandInput, idempotencyKey?: string): Promise<Command> {
    const command = await this.request<Command>('/api/v1/commands', {
      method: 'POST',
      body: input,
      idempotencyKey: idempotencyKey ?? makeIdempotencyKey(`cmd-${input.type}`),
    });
    requestExtensionPoll();
    return command;
  }

  listCommands(params?: { profileId?: string; limit?: number }): Promise<Command[]> {
    const qs = buildQuery({
      profileId: params?.profileId,
      limit: params?.limit,
    });
    return this.request<Command[]>(`/api/v1/commands${qs}`);
  }

  getCommand(id: string): Promise<Command> {
    return this.request<Command>(`/api/v1/commands/${encodeURIComponent(id)}`);
  }

  cancelCommand(id: string): Promise<Command> {
    return this.request<Command>(`/api/v1/commands/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: {},
    });
  }
}

export function createHttpClient(baseUrl: string, token: string): TabOomClient {
  return new HttpTabOomClient(baseUrl, token);
}
