import type { BrowserType, Capabilities, ContentStatus, Profile, TabOomClient } from './api';

export type NavRoute = 'overview' | 'windows' | 'pages' | 'batches' | 'profiles' | 'commands' | 'summaries';

export interface NavigateOptions {
  query?: string;
  site?: string;
  profileId?: string;
  batchId?: string;
}

export interface TabInspectorTarget {
  batchId: string;
  windowId: number;
  tabId: number;
  profileId: string;
  profileName: string;
  browser: BrowserType;
  url: string;
  title: string;
  createdAt: number;
  index?: number;
  pinned: boolean;
  active: boolean;
  hasText: boolean;
  truncated?: boolean;
  contentStatus?: ContentStatus;
  summary?: string;
}

export interface ToastApi {
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  warning: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

export interface ViewContext {
  client: TabOomClient;
  baseUrl: string;
  profiles: Profile[];
  selectedProfileId: string;
  setSelectedProfileId: (id: string) => void;
  globalQuery: string;
  setGlobalQuery: (query: string) => void;
  selectedSite: string;
  setSelectedSite: (site: string) => void;
  focusedBatchId: string;
  setFocusedBatchId: (id: string) => void;
  navigate: (route: NavRoute, opts?: NavigateOptions) => void;
  refreshProfiles: () => Promise<void>;
  refreshDataEpoch: number;
  bumpDataEpoch: () => void;
  toast: ToastApi;
  capabilities: Capabilities | null;
  openConnectionModal: () => void;
  openCaptureModal: (profileId?: string, windowId?: number) => void;
  inspectedTarget: TabInspectorTarget | null;
  inspectTab: (target: TabInspectorTarget) => void;
}

export interface ViewProps {
  ctx: ViewContext;
}
