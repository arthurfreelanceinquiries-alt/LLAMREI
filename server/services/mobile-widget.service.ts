import crypto from 'node:crypto';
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

export interface MobileMutationItem {
  mutationId: string;
  deviceId: string;
  actionType: 'task_toggle_done' | 'task_quick_create' | 'alarm_dismiss' | 'alarm_snooze' | 'alarm_toggle';
  targetId: string;
  payload?: {
    done?: boolean;
    minutes?: number;
    enabled?: boolean;
    title?: string;
    listId?: string;
    hardAlarm?: boolean;
    dueAt?: string;
  };
  clientTimestamp: string;
}

export type AckEventKind =
  | 'alarm_ring'
  | 'alarm_dismiss'
  | 'alarm_snooze'
  | 'notification_reply'
  | 'widget_sync'
  | 'boot_rearm'
  | 'permission_check';

export type AckOutcome = 'verified' | 'pending' | 'offline' | 'rejected' | 'unknown';

const ACK_EVENT_KINDS = new Set<AckEventKind>([
  'alarm_ring',
  'alarm_dismiss',
  'alarm_snooze',
  'notification_reply',
  'widget_sync',
  'boot_rearm',
  'permission_check',
]);
const ACK_OUTCOMES = new Set<AckOutcome>(['verified', 'pending', 'offline', 'rejected', 'unknown']);

export interface TrustedDevicePublic {
  id: string;
  deviceName: string;
  platform: string;
  capabilities: string[];
  status: 'active' | 'revoked';
  lastSeenAt: string | null;
  lastAckAt: string | null;
  lastAckStatus: AckOutcome | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface DeviceAckItem {
  id: string;
  deviceId: string;
  eventKind: AckEventKind;
  targetId: string;
  outcome: AckOutcome;
  detail: string;
  createdAt: string;
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function assertTrustedDeviceAuthorized(deviceId: string, presentedDeviceToken?: string): void {
  const normalizedId = typeof deviceId === 'string' ? deviceId.trim() : '';
  if (!normalizedId) {
    throw new HttpBadRequestError(400, 'deviceId tidak valid.');
  }
  const db = getDb();
  const row = db
    .prepare('SELECT id, token_hash, status FROM trusted_devices WHERE id = ?')
    .get(normalizedId) as { id: string; token_hash: string; status: 'active' | 'revoked' } | undefined;

  if (!row) {
    // If a device token header was presented for an unregistered/unknown deviceId, fail closed.
    if (presentedDeviceToken !== undefined) {
      throw new HttpBadRequestError(403, 'Perangkat atau token perangkat tidak dikenal.');
    }
    return;
  }
  if (row.status === 'revoked') {
    throw new HttpBadRequestError(403, 'Akses perangkat telah dicabut. Pasangkan ulang perangkat untuk melanjutkan.');
  }
  if (typeof presentedDeviceToken !== 'string' || !presentedDeviceToken.trim()) {
    throw new HttpBadRequestError(403, 'Token perangkat (X-Llamrei-Device-Token) wajib disertakan untuk perangkat tepercaya.');
  }
  const presentedHash = Buffer.from(hashToken(presentedDeviceToken));
  const storedHash = Buffer.from(row.token_hash);
  if (presentedHash.length !== storedHash.length || !crypto.timingSafeEqual(presentedHash, storedHash)) {
    throw new HttpBadRequestError(403, 'Token perangkat tidak valid.');
  }
}

export function assertSnapshotDeviceAuthorized(
  presentedDeviceToken?: string,
  presentedDeviceId?: string,
  requireDeviceHeaders = false,
): void {
  if (requireDeviceHeaders && (!presentedDeviceId?.trim() || !presentedDeviceToken?.trim())) {
    throw new HttpBadRequestError(403, 'Header X-Llamrei-Device-Id dan X-Llamrei-Device-Token wajib disertakan.');
  }
  if (presentedDeviceToken === undefined && presentedDeviceId === undefined) {
    return;
  }
  const db = getDb();
  if (presentedDeviceId !== undefined) {
    const normalizedId = typeof presentedDeviceId === 'string' ? presentedDeviceId.trim() : '';
    if (!normalizedId) {
      throw new HttpBadRequestError(403, 'Perangkat tepercaya tidak ditemukan.');
    }
    const row = db
      .prepare('SELECT id FROM trusted_devices WHERE id = ?')
      .get(normalizedId) as { id: string } | undefined;
    if (!row) {
      throw new HttpBadRequestError(403, 'Perangkat tepercaya tidak ditemukan.');
    }
    assertTrustedDeviceAuthorized(normalizedId, presentedDeviceToken);
    return;
  }
  if (typeof presentedDeviceToken !== 'string' || !presentedDeviceToken.trim()) {
    throw new HttpBadRequestError(403, 'Token perangkat tidak valid.');
  }
  const row = db
    .prepare('SELECT id, status FROM trusted_devices WHERE token_hash = ?')
    .get(hashToken(presentedDeviceToken)) as { id: string; status: 'active' | 'revoked' } | undefined;
  if (!row) {
    throw new HttpBadRequestError(403, 'Token perangkat tidak valid.');
  }
  if (row.status === 'revoked') {
    throw new HttpBadRequestError(403, 'Akses perangkat telah dicabut. Pasangkan ulang perangkat untuk melanjutkan.');
  }
}

export function pairTrustedDevice(input: {
  deviceName: string;
  platform?: string;
  capabilities?: string[];
}): { device: TrustedDevicePublic; pairingToken: string } {
  const deviceName = typeof input.deviceName === 'string' ? input.deviceName.trim() : '';
  if (!deviceName || deviceName.length > 100) {
    throw new HttpBadRequestError(400, 'Nama perangkat wajib diisi (maks 100 karakter).');
  }
  const platform = (input.platform ?? 'android').trim().slice(0, 32) || 'android';
  const capabilities = Array.isArray(input.capabilities)
    ? input.capabilities.filter((c): c is string => typeof c === 'string' && c.length <= 40).slice(0, 12)
    : ['widget_sync', 'alarm_ack', 'exact_alarm'];

  const id = `dev_${crypto.randomUUID().slice(0, 8)}`;
  const pairingToken = `ltok_${crypto.randomBytes(24).toString('hex')}`;
  const now = new Date().toISOString();
  const db = getDb();

  db.prepare(
    `INSERT INTO trusted_devices (id, device_name, platform, token_hash, capabilities_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?)`,
  ).run(id, deviceName, platform, hashToken(pairingToken), JSON.stringify(capabilities), now);

  db.prepare(
    `INSERT OR IGNORE INTO paired_devices (id, name, platform, online, active_transport, last_seen_at)
     VALUES (?, ?, ?, 1, 'lan', datetime('now'))`,
  ).run(id, deviceName, platform);

  sseBus.emit('phone:device_update', { deviceId: id, status: 'paired' });
  const device = listTrustedDevicesState().trustedDevices.find((d) => d.id === id)!;
  return { device, pairingToken };
}

export function revokeTrustedDevice(deviceId: string): TrustedDevicePublic {
  const db = getDb();
  const now = new Date().toISOString();
  const info = db
    .prepare("UPDATE trusted_devices SET status = 'revoked', revoked_at = ? WHERE id = ?")
    .run(now, deviceId);
  if (!info.changes) throw new HttpBadRequestError(404, 'Perangkat tepercaya tidak ditemukan.');
  db.prepare('UPDATE paired_devices SET online = 0 WHERE id = ?').run(deviceId);
  db.prepare(
    `INSERT INTO device_acknowledgements (id, device_id, event_kind, target_id, outcome, detail, created_at)
     VALUES (?, ?, 'permission_check', '', 'rejected', 'Perangkat dicabut oleh pemilik', ?)`,
  ).run(`ack_${crypto.randomUUID().slice(0, 8)}`, deviceId, now);
  sseBus.emit('phone:device_update', { deviceId, status: 'revoked' });
  return listTrustedDevicesState().trustedDevices.find((d) => d.id === deviceId)!;
}

export function recordDeviceAcknowledgement(
  input: {
    deviceId: string;
    eventKind: AckEventKind;
    targetId?: string;
    outcome: AckOutcome;
    detail?: string;
  },
  presentedDeviceToken?: string,
): DeviceAckItem {
  const deviceId = typeof input.deviceId === 'string' ? input.deviceId.trim() : '';
  if (!deviceId) throw new HttpBadRequestError(400, 'deviceId wajib diisi.');
  const db = getDb();
  const knownDevice = db.prepare('SELECT 1 FROM trusted_devices WHERE id = ?').get(deviceId);
  if (!knownDevice) {
    throw new HttpBadRequestError(403, 'Perangkat belum terdaftar sebagai perangkat tepercaya.');
  }
  assertTrustedDeviceAuthorized(deviceId, presentedDeviceToken);

  if (!ACK_EVENT_KINDS.has(input.eventKind)) throw new HttpBadRequestError(400, 'Jenis event acknowledgement tidak valid.');
  if (!ACK_OUTCOMES.has(input.outcome)) throw new HttpBadRequestError(400, 'Outcome acknowledgement tidak valid.');

  const now = new Date().toISOString();
  const id = `ack_${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO device_acknowledgements (id, device_id, event_kind, target_id, outcome, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    deviceId,
    input.eventKind,
    (input.targetId ?? '').trim().slice(0, 120),
    input.outcome,
    (input.detail ?? '').trim().slice(0, 300),
    now,
  );

  db.prepare(
    `UPDATE trusted_devices
     SET last_seen_at = ?, last_ack_at = ?, last_ack_status = ?
     WHERE id = ?`,
  ).run(now, now, input.outcome, deviceId);

  db.prepare("UPDATE paired_devices SET online = 1, last_seen_at = datetime('now') WHERE id = ?").run(deviceId);
  sseBus.emit('phone:device_update', { deviceId, ackId: id, outcome: input.outcome });

  return {
    id,
    deviceId,
    eventKind: input.eventKind,
    targetId: (input.targetId ?? '').trim().slice(0, 120),
    outcome: input.outcome,
    detail: (input.detail ?? '').trim().slice(0, 300),
    createdAt: now,
  };
}

export function listTrustedDevicesState(): {
  trustedDevices: TrustedDevicePublic[];
  acknowledgements: DeviceAckItem[];
} {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, device_name, platform, capabilities_json, status, last_seen_at, last_ack_at, last_ack_status, created_at, revoked_at FROM trusted_devices ORDER BY created_at DESC')
    .all() as Array<{
    id: string;
    device_name: string;
    platform: string;
    capabilities_json: string;
    status: 'active' | 'revoked';
    last_seen_at: string | null;
    last_ack_at: string | null;
    last_ack_status: AckOutcome | null;
    created_at: string;
    revoked_at: string | null;
  }>;

  const trustedDevices: TrustedDevicePublic[] = rows.map((r) => ({
    id: r.id,
    deviceName: r.device_name,
    platform: r.platform,
    capabilities: JSON.parse(r.capabilities_json) as string[],
    status: r.status,
    lastSeenAt: r.last_seen_at,
    lastAckAt: r.last_ack_at,
    lastAckStatus: r.last_ack_status,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
  }));

  const ackRows = db
    .prepare('SELECT id, device_id, event_kind, target_id, outcome, detail, created_at FROM device_acknowledgements ORDER BY created_at DESC, rowid DESC LIMIT 40')
    .all() as Array<{
    id: string;
    device_id: string;
    event_kind: AckEventKind;
    target_id: string;
    outcome: AckOutcome;
    detail: string;
    created_at: string;
  }>;

  const acknowledgements: DeviceAckItem[] = ackRows.map((a) => ({
    id: a.id,
    deviceId: a.device_id,
    eventKind: a.event_kind,
    targetId: a.target_id,
    outcome: a.outcome,
    detail: a.detail,
    createdAt: a.created_at,
  }));

  return { trustedDevices, acknowledgements };
}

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

/**
 * Idempotent delta reconciliation endpoint for Android Home Screen Widgets
 * and Mobile Offline Outbox Queue (FR-65, FR-68), with device revocation checks (Phase 10).
 */
export interface MobileReconcileAuthOptions {
  requireDeviceHeaders?: boolean;
  allowSimulator?: boolean;
  rejectUnregisteredDevice?: boolean;
}

export function reconcileMobileMutations(
  mutations: MobileMutationItem[],
  presentedDeviceToken?: string,
  presentedDeviceId?: string,
  options: MobileReconcileAuthOptions = {},
): {
  applied: number;
  skippedDuplicate: number;
  snapshot: ReturnType<typeof getMobileWidgetSnapshot>;
} {
  if (!Array.isArray(mutations)) {
    throw new HttpBadRequestError(400, 'mutations harus berupa array.');
  }
  assertSnapshotDeviceAuthorized(presentedDeviceToken, presentedDeviceId, Boolean(options.requireDeviceHeaders));

  const db = getDb();
  let applied = 0;
  let skippedDuplicate = 0;

  db.exec('SAVEPOINT reconcile_mobile');
  try {
    for (const m of mutations) {
      if (!m || typeof m.mutationId !== 'string' || !m.mutationId.trim() || typeof m.targetId !== 'string') {
        throw new HttpBadRequestError(400, 'Entri mutasi mobile tidak valid.');
      }
      const normalizedMutationDeviceId = typeof m.deviceId === 'string' ? m.deviceId.trim() : '';
      if (!normalizedMutationDeviceId) {
        throw new HttpBadRequestError(400, 'deviceId mutasi wajib diisi.');
      }
      if (presentedDeviceId !== undefined && normalizedMutationDeviceId !== presentedDeviceId.trim()) {
        throw new HttpBadRequestError(403, 'deviceId mutasi tidak cocok dengan header perangkat tepercaya.');
      }
      if (normalizedMutationDeviceId === 'web_widget_simulator') {
        if (options.allowSimulator === false || presentedDeviceId !== undefined || presentedDeviceToken !== undefined) {
          throw new HttpBadRequestError(403, 'Simulator widget hanya diizinkan pada sesi lokal tanpa kredensial perangkat.');
        }
      } else if (options.rejectUnregisteredDevice || options.requireDeviceHeaders) {
        const known = db.prepare('SELECT id FROM trusted_devices WHERE id = ?').get(normalizedMutationDeviceId);
        if (!known) {
          throw new HttpBadRequestError(403, 'Perangkat belum terdaftar sebagai perangkat tepercaya.');
        }
      }
      assertTrustedDeviceAuthorized(normalizedMutationDeviceId, presentedDeviceToken);

      const exists = db.prepare('SELECT 1 FROM mobile_sync_mutations WHERE mutation_id = ?').get(m.mutationId);
      if (exists) {
        skippedDuplicate++;
        continue;
      }

      switch (m.actionType) {
        case 'task_toggle_done': {
          const nextStatus = m.payload?.done === false ? 'To Do' : 'Done';
          updateTask(m.targetId, { status: nextStatus });
          break;
        }
        case 'task_quick_create': {
          const defaultList = db.prepare('SELECT id FROM lists ORDER BY sort_order ASC LIMIT 1').get() as
            | { id: string }
            | undefined;
          if (defaultList && m.payload?.title) {
            createTask({
              listId: m.payload.listId ?? defaultList.id,
              title: m.payload.title,
              priority: 'high',
              dueAt: m.payload.dueAt ?? new Date(Date.now() + 3_600_000).toISOString(),
              hardAlarmEnabled: Boolean(m.payload.hardAlarm),
            });
          }
          break;
        }
        case 'alarm_dismiss': {
          dismissAlarm(m.targetId, 'android_widget');
          break;
        }
        case 'alarm_snooze': {
          snoozeAlarm(m.targetId, m.payload?.minutes ?? 10, 'android_widget');
          break;
        }
        case 'alarm_toggle': {
          toggleAlarmEnabled(m.targetId, Boolean(m.payload?.enabled));
          break;
        }
        default:
          throw new HttpBadRequestError(400, `Aksi mutasi mobile tidak dikenal: ${String(m.actionType)}`);
      }

      db.prepare(
        `INSERT INTO mobile_sync_mutations (mutation_id, device_id, action_type, target_id, payload_json, client_timestamp)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(m.mutationId, m.deviceId, m.actionType, m.targetId, JSON.stringify(m.payload ?? {}), m.clientTimestamp ?? new Date().toISOString());

      if (m.deviceId) {
        const now = new Date().toISOString();
        db.prepare("UPDATE trusted_devices SET last_seen_at = ?, last_ack_at = ?, last_ack_status = 'verified' WHERE id = ? AND status = 'active'")
          .run(now, now, m.deviceId);
      }
      applied++;
    }
    db.exec('RELEASE reconcile_mobile');
  } catch (err) {
    db.exec('ROLLBACK TO reconcile_mobile; RELEASE reconcile_mobile');
    throw err;
  }

  sseBus.emit('mobile:reconciled', { applied, skippedDuplicate });
  return {
    applied,
    skippedDuplicate,
    snapshot: getMobileWidgetSnapshot(),
  };
}
