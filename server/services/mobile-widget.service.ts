import { mobileActions, type MobileAcknowledgement, type MobileSyncReceipt, type OfflineMutation } from '../../shared/mobile-sync.ts';
import { getDb, todayWibIsoDate } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';
import { sseBus } from '../lib/sse.ts';
import {
  dismissAlarm,
  getNextArmedAlarm,
  listAlarmsAndReminders,
  listCalendarEvents,
  snoozeAlarm,
  toggleAlarmEnabled,
} from './alarm-calendar.service.ts';
import { createTask, updateTask } from './workspace.service.ts';

export function getMobileWidgetSnapshot() {
  const db = getDb();
  const today = todayWibIsoDate();
  const tasks = db
    .prepare(
      `SELECT t.id, t.title, t.status, t.priority, t.due_at, t.hard_alarm_enabled, s.name AS space_name, s.color AS space_color
       FROM tasks t
       JOIN lists l ON l.id = t.list_id
       JOIN spaces s ON s.id = l.space_id
       WHERE t.parent_task_id IS NULL
       ORDER BY CASE WHEN t.status = 'Done' THEN 1 ELSE 0 END,
                CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                t.due_at ASC
       LIMIT 12`,
    )
    .all();

  const alarms = listAlarmsAndReminders().filter((a) => a.kind === 'hard_alarm');
  const reminders = listAlarmsAndReminders().filter((a) => a.kind === 'soft_reminder' && a.status !== 'completed');
  const nextAlarm = getNextArmedAlarm();
  const calendar = listCalendarEvents().filter((e) => e.start_at.startsWith(today)).slice(0, 8);

  return {
    generatedAt: new Date().toISOString(),
    todayWib: today,
    nextAlarm,
    tasks,
    alarms,
    reminders,
    todayCalendar: calendar,
  };
}

type MobilePayload = {
  done?: boolean;
  minutes?: number;
  enabled?: boolean;
  title?: string;
  listId?: string;
  hardAlarm?: boolean;
  dueAt?: string;
};
type ValidMutation = Omit<OfflineMutation, 'payload'> & { payload: MobilePayload };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function isoTime(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 60 || !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? new Date(epoch).toISOString() : null;
}

function normalizeMutation(raw: unknown): ValidMutation | null {
  const input = record(raw);
  if (!input) return null;
  const { mutationId, deviceId, targetId } = input;
  const actionType = input.actionType as OfflineMutation['actionType'];
  const clientTimestamp = isoTime(input.clientTimestamp);
  if (typeof mutationId !== 'string' || !/^[a-z\d_-]{1,120}$/i.test(mutationId) ||
      typeof deviceId !== 'string' || !deviceId.trim() || deviceId.length > 128 ||
      typeof targetId !== 'string' || targetId.length > 160 || !mobileActions.includes(actionType) || !clientTimestamp) return null;
  if (!targetId && actionType !== 'task_quick_create') return null;
  const payload = record(input.payload ?? {});
  if (!payload) return null;
  const normalized: MobilePayload = {};
  if (actionType === 'task_toggle_done') {
    if (payload.done !== undefined && typeof payload.done !== 'boolean') return null;
    normalized.done = payload.done ?? true;
  } else if (actionType === 'alarm_snooze') {
    const minutes = payload.minutes ?? 10;
    if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 120) return null;
    normalized.minutes = minutes;
  } else if (actionType === 'alarm_toggle') {
    if (payload.enabled !== undefined && typeof payload.enabled !== 'boolean') return null;
    normalized.enabled = payload.enabled ?? false;
  } else if (actionType === 'task_quick_create') {
    if (typeof payload.title !== 'string' || !payload.title.trim() || payload.title.length > 500 ||
        (payload.listId !== undefined && (typeof payload.listId !== 'string' || !payload.listId || payload.listId.length > 160)) ||
        (payload.hardAlarm !== undefined && typeof payload.hardAlarm !== 'boolean')) return null;
    const dueAt = payload.dueAt === undefined ? null : isoTime(payload.dueAt);
    if (payload.dueAt !== undefined && !dueAt) return null;
    normalized.title = payload.title;
    normalized.listId = payload.listId;
    normalized.hardAlarm = payload.hardAlarm ?? false;
    if (dueAt) normalized.dueAt = dueAt;
  }
  return { mutationId, deviceId, actionType, targetId, payload: normalized, clientTimestamp };
}

function performMutation({ actionType, targetId, payload }: ValidMutation): boolean {
  switch (actionType) {
    case 'task_toggle_done': return Boolean(updateTask(targetId, { status: payload.done ? 'Done' : 'To Do' }));
    case 'alarm_dismiss': return Boolean(dismissAlarm(targetId, 'android_widget'));
    case 'alarm_snooze': return Boolean(snoozeAlarm(targetId, payload.minutes, 'android_widget'));
    case 'alarm_toggle': return Boolean(toggleAlarmEnabled(targetId, payload.enabled === true));
    case 'task_quick_create': {
      const db = getDb();
      const list = payload.listId
        ? db.prepare('SELECT id FROM lists WHERE id = ?').get(payload.listId)
        : db.prepare('SELECT id FROM lists ORDER BY sort_order ASC LIMIT 1').get();
      if (typeof list?.id !== 'string' || !payload.title) return false;
      createTask({ listId: list.id, title: payload.title, priority: 'high',
        dueAt: payload.dueAt ?? new Date(Date.now() + 3_600_000).toISOString(), hardAlarmEnabled: payload.hardAlarm });
      return true;
    }
  }
}

function pastMutation(mutation: ValidMutation): ValidMutation | null {
  const old = getDb().prepare('SELECT * FROM mobile_sync_mutations WHERE mutation_id = ?').get(mutation.mutationId);
  if (!old) return null;
  const normalized = normalizeMutation({
    mutationId: old.mutation_id, deviceId: old.device_id, targetId: old.target_id, actionType: old.action_type,
    clientTimestamp: old.client_timestamp, payload: JSON.parse(String(old.payload_json)),
  });
  return normalized ?? { ...mutation, clientTimestamp: '' };
}

function reconcileOne(raw: unknown): MobileAcknowledgement {
  const mutation = normalizeMutation(raw);
  if (!mutation) {
    const id = record(raw)?.mutationId;
    return { mutationId: typeof id === 'string' && id.length <= 120 ? id : null, status: 'rejected', message: 'Rincian tindakan offline tidak valid.' };
  }
  const { mutationId } = mutation;
  const db = getDb();
  db.exec('SAVEPOINT mobile_effect');
  try {
    const past = pastMutation(mutation);
    if (past) {
      db.exec('RELEASE mobile_effect');
      return JSON.stringify(past) === JSON.stringify(mutation)
        ? { mutationId, status: 'duplicate' }
        : { mutationId, status: 'rejected', message: 'Identitas tindakan sudah digunakan untuk rincian berbeda.' };
    }
    if (!performMutation(mutation)) {
      db.exec('RELEASE mobile_effect');
      return { mutationId, status: 'rejected', message: 'Tugas, daftar atau alarm tujuan tidak tersedia.' };
    }
    db.prepare(`INSERT INTO mobile_sync_mutations
      (mutation_id, device_id, action_type, target_id, payload_json, client_timestamp) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(mutationId, mutation.deviceId, mutation.actionType, mutation.targetId, JSON.stringify(mutation.payload), mutation.clientTimestamp);
    db.exec('RELEASE mobile_effect');
    return { mutationId, status: 'applied' };
  } catch {
    db.exec('ROLLBACK TO mobile_effect; RELEASE mobile_effect');
    return { mutationId, status: 'retry', message: 'Tindakan belum tersimpan. Antrean dapat dicoba lagi.' };
  }
}

export function reconcileMobileMutations(raw: unknown, legacy = false): MobileSyncReceipt & {
  snapshot: ReturnType<typeof getMobileWidgetSnapshot>;
} {
  if (!Array.isArray(raw) || raw.length > 1000) throw new HttpBadRequestError(400, 'Antrean perangkat harus memuat maksimum 1.000 tindakan.');
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  let acknowledgements: MobileAcknowledgement[];
  try {
    const stalled = new Set<string>();
    acknowledgements = raw.map((item) => {
      const mutation = record(item);
      const target = typeof mutation?.targetId === 'string' ? mutation.targetId : '';
      if (target && stalled.has(target)) {
        const id = mutation?.mutationId;
        return { mutationId: typeof id === 'string' ? id : null, status: 'retry', message: 'Tindakan sebelumnya untuk tujuan ini masih tertunda.' };
      }
      const result = reconcileOne(item);
      if (target && (result.status === 'rejected' || result.status === 'retry')) stalled.add(target);
      return result;
    });
    if (legacy && acknowledgements.some(({ status }) => status === 'rejected' || status === 'retry')) {
      throw new HttpBadRequestError(409, 'Antrean perangkat belum tersinkron. Periksa tindakan yang tertunda.');
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const applied = acknowledgements.filter(({ status }) => status === 'applied').length;
  const skippedDuplicate = acknowledgements.filter(({ status }) => status === 'duplicate').length;
  if (applied) sseBus.emit('mobile:reconciled', { applied, skippedDuplicate });
  return { applied, skippedDuplicate, acknowledgements, snapshot: getMobileWidgetSnapshot() };
}
