import { useEffect, useState } from 'react';
import type { ProfileWindows, TabOomClient } from '../types/api';
import { requestExtensionPoll, type DuplicateScanSummary } from './extensionBridge';

const SCAN_CACHE_KEY = 'taboom.liveDuplicateScans.v1';
const SCAN_FIELDS = ['totalTabs', 'analyzableTabs', 'uniqueUrls', 'distinctContent', 'suspectedGroups', 'protectedTabs', 'durationMs', 'scannedAt'] as const;

function validDuplicateSummary(value: unknown): value is DuplicateScanSummary {
  if (!value || typeof value !== 'object') return false;
  const summary = value as Partial<DuplicateScanSummary>;
  return SCAN_FIELDS.every(key => Number.isSafeInteger(summary[key]) && (summary[key] ?? -1) >= 0) &&
    typeof summary.ruleVersion === 'string';
}

function readDuplicateSummaries(): Record<string, DuplicateScanSummary> {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(SCAN_CACHE_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([id, summary]) =>
      /^[0-9a-f-]{36}$/i.test(id) && validDuplicateSummary(summary))) as Record<string, DuplicateScanSummary>;
  } catch { return {}; }
}

export function useOpenWindows(client: TabOomClient, enabled: boolean) {
  const [reports, setReports] = useState<ProfileWindows[]>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [duplicateScans, setDuplicateScans] = useState<Record<string, DuplicateScanSummary>>(readDuplicateSummaries);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer = 0;
    let inFlight = false;
    let dirty = false;
    function schedule(delay: number) {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void read(), delay);
    }
    async function read() {
      if (stopped) return;
      if (inFlight) {
        dirty = true;
        return;
      }
      inFlight = true;
      try {
        const result = await client.listWindows();
        if (stopped) return;
        setReports(result);
        setError(false);
      } catch {
        if (stopped) return;
        setReports(undefined);
        setError(true);
      } finally {
        inFlight = false;
        if (stopped) return;
        setRefreshing(false);
        if (dirty) {
          dirty = false;
          schedule(0);
        } else schedule(10000);
      }
    }
    function onExtensionMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== location.origin || event.data?.target !== 'taboom.extension') return;
      if (event.data?.type === 'duplicate-scan-result') {
        const { profileId, summary } = event.data;
        if (typeof profileId !== 'string' || !/^[0-9a-f-]{36}$/i.test(profileId) || !validDuplicateSummary(summary)) return;
        setDuplicateScans(previous => {
          const next = { ...previous, [profileId]: summary };
          try { window.sessionStorage.setItem(SCAN_CACHE_KEY, JSON.stringify(next)); } catch { /* Keep this in memory. */ }
          return next;
        });
        return;
      }
      if (event.data?.type !== 'windows-changed') return;
      schedule(0);
    }
    window.addEventListener('message', onExtensionMessage);
    requestExtensionPoll('windows-now');
    setRefreshing(true);
    schedule(0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', onExtensionMessage);
    };
  }, [client, enabled, revision]);

  useEffect(() => {
    setReports(undefined);
    setError(false);
  }, [client, enabled]);

  return { reports, error, refreshing, duplicateScans, refresh: () => setRevision(n => n + 1) };
}

export type LiveWindows = ReturnType<typeof useOpenWindows>;
