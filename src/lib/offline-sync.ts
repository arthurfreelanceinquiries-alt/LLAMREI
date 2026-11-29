import type { MobileAcknowledgement, OfflineMutation } from '../../shared/mobile-sync';
export type { OfflineMutation } from '../../shared/mobile-sync';

const SNAPSHOT_CACHE_KEY = 'llamrei_mobile_widget_snapshot_v1';
const OUTBOX_KEY = 'llamrei_mobile_outbox_v1';

export function saveWidgetSnapshotCache(snapshot: unknown): void {
  try {
    localStorage.setItem(SNAPSHOT_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadWidgetSnapshotCache<T>(): T | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_CACHE_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function getOfflineOutbox(): OfflineMutation[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    const stored: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineMutation(mutation: Omit<OfflineMutation, 'mutationId' | 'clientTimestamp'>): OfflineMutation[] {
  const list = getOfflineOutbox();
  list.push({
    ...mutation,
    mutationId: `mut_${crypto.randomUUID()}`,
    clientTimestamp: new Date().toISOString(),
  });
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(list));
  return list;
}

export function acknowledgeOfflineMutations(sent: readonly OfflineMutation[], acknowledgements: readonly MobileAcknowledgement[]) {
  const sentIds = new Set(sent.map(({ mutationId }) => mutationId));
  const confirmed = new Set<string>();
  for (const item of acknowledgements) {
    if (typeof item?.mutationId === 'string' && sentIds.has(item.mutationId) &&
        (item.status === 'applied' || item.status === 'duplicate')) confirmed.add(item.mutationId);
  }
  const remaining = getOfflineOutbox().filter(({ mutationId }) => !confirmed.has(mutationId));
  if (confirmed.size) localStorage.setItem(OUTBOX_KEY, JSON.stringify(remaining));
  return { remaining, confirmed: confirmed.size };
}
