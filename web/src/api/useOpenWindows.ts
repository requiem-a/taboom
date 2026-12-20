import { useEffect, useState } from 'react';
import type { ProfileWindows, TabOomClient } from '../types/api';
import { requestExtensionPoll } from './extensionBridge';

export function useOpenWindows(client: TabOomClient, enabled: boolean) {
  const [reports, setReports] = useState<ProfileWindows[]>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: number;
    async function read() {
      try {
        const result = await client.listWindows();
        if (stopped) return;
        setReports(result);
        setError(false);
      } catch {
        if (stopped) return;
        setReports(undefined);
        setError(true);
      }
      setRefreshing(false);
      timer = window.setTimeout(read, 3000);
    }
    requestExtensionPoll('windows-now');
    setRefreshing(true);
    // Give the local worker a chance to coalesce events before a manual refresh.
    timer = window.setTimeout(read, revision ? 650 : 0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [client, enabled, revision]);

  useEffect(() => {
    setReports(undefined);
    setError(false);
  }, [client, enabled]);

  return { reports, error, refreshing, refresh: () => setRevision(n => n + 1) };
}

export type LiveWindows = ReturnType<typeof useOpenWindows>;
