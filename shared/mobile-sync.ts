export const mobileActions = ['task_toggle_done', 'task_quick_create', 'alarm_dismiss', 'alarm_snooze', 'alarm_toggle'] as const;

export interface OfflineMutation {
  mutationId: string;
  deviceId: string;
  actionType: typeof mobileActions[number];
  targetId: string;
  payload?: Record<string, unknown>;
  clientTimestamp: string;
}

export interface MobileAcknowledgement {
  mutationId: string | null;
  status: 'applied' | 'duplicate' | 'rejected' | 'retry';
  message?: string;
}

export interface MobileSyncReceipt {
  applied: number;
  skippedDuplicate: number;
  acknowledgements: MobileAcknowledgement[];
}
