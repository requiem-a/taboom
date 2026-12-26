import type { WindowPreview } from '../types/api';

export function windowCounts(windows: readonly WindowPreview[]) {
  let total = 0;
  let eligible = 0;
  for (const win of windows) {
    total += win.total;
    eligible += win.tabs.length;
  }
  return { windows: windows.length, total, eligible };
}
