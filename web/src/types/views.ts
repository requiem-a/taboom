import type { Capabilities, Profile, TabOomClient } from './api';

export type NavRoute =
  | 'overview'
  | 'pages'
  | 'batches'
  | 'profiles'
  | 'commands'
  | 'summaries';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: string;
  tone: ToastTone;
  title: string;
  detail?: string;
}

export interface ToastApi {
  show: (tone: ToastTone, title: string, detail?: string) => void;
  success: (title: string, detail?: string) => void;
  error: (title: string, detail?: string) => void;
  info: (title: string, detail?: string) => void;
  warning: (title: string, detail?: string) => void;
  dismiss: (id: string) => void;
}

export interface NavigateOptions {
  site?: string;
  query?: string;
  profileId?: string;
}

export interface ViewContext {
  client: TabOomClient;
  mode: 'live' | 'demo';
  profiles: Profile[];
  selectedProfileId: string;
  setSelectedProfileId: (profileId: string) => void;
  globalQuery: string;
  setGlobalQuery: (query: string) => void;
  selectedSite: string;
  setSelectedSite: (site: string) => void;
  navigate: (route: NavRoute, opts?: NavigateOptions) => void;
  refreshProfiles: () => Promise<void>;
  toast: ToastApi;
  capabilities: Capabilities | null;
  openConnectionModal: () => void;
}

export interface ViewProps {
  ctx: ViewContext;
}
