import type {
  CrmContactProfile,
  CrmDirection,
  CrmInteraction,
  CrmInteractionStatus,
  CrmSnapshot,
} from '../../shared/domains.ts';
import { getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';

const DIRECTIONS = new Set<CrmDirection>(['inbound', 'outbound', 'meeting', 'note']);
const STATUSES = new Set<CrmInteractionStatus>(['logged', 'follow_up_open', 'done']);

interface InteractionRow {
  id: string;
  contact_id: string;
  channel: string;
  direction: CrmDirection;
  summary: string;
  commitment: string;
  follow_up_at: string | null;
  status: CrmInteractionStatus;
  created_at: string;
}

function toInteraction(row: InteractionRow): CrmInteraction {
  return {
    id: row.id,
    contactId: row.contact_id,
    channel: row.channel,
    direction: row.direction,
    summary: row.summary,
    commitment: row.commitment,
    followUpAt: row.follow_up_at,
    status: row.status,
    createdAt: row.created_at,
  };
}

export function getCrmSnapshot(): CrmSnapshot {
  const db = getDb();
  const contacts = db
    .prepare('SELECT id, name, phone_e164, preferred_channel, active_hours_note FROM contacts ORDER BY name ASC')
    .all() as Array<{
    id: string;
    name: string;
    phone_e164: string;
    preferred_channel: string;
    active_hours_note: string | null;
  }>;

  const interactions = (
    db.prepare('SELECT * FROM crm_interactions ORDER BY created_at DESC, rowid DESC LIMIT 200').all() as unknown as InteractionRow[]
  ).map(toInteraction);

  const scheduledCounts = new Map<string, number>();
  const schedRows = db
    .prepare("SELECT contact_id, COUNT(*) AS cnt FROM scheduled_messages WHERE contact_id IS NOT NULL AND status IN ('pending_approval', 'approved') GROUP BY contact_id")
    .all() as Array<{ contact_id: string; cnt: number }>;
  for (const row of schedRows) scheduledCounts.set(row.contact_id, row.cnt);

  const profiles: CrmContactProfile[] = contacts.map((contact) => {
    const contactLogs = interactions.filter((item) => item.contactId === contact.id);
    return {
      id: contact.id,
      name: contact.name,
      phoneE164: contact.phone_e164,
      preferredChannel: contact.preferred_channel,
      activeHoursNote: contact.active_hours_note,
      lastInteractionAt: contactLogs[0]?.createdAt ?? null,
      openCommitmentsCount: contactLogs.filter((item) => item.status === 'follow_up_open').length,
      scheduledCount: scheduledCounts.get(contact.id) ?? 0,
      recentInteractions: contactLogs.slice(0, 6),
    };
  });

  const openFollowUps = interactions.filter((item) => item.status === 'follow_up_open');
  return { contacts: profiles, openFollowUps };
}

export function createCrmInteraction(input: {
  contactId: string;
  channel?: string;
  direction?: CrmDirection;
  summary: string;
  commitment?: string;
  followUpAt?: string | null;
}): CrmInteraction {
  const db = getDb();
  const contact = db.prepare('SELECT id, preferred_channel FROM contacts WHERE id = ?').get(input.contactId) as
    | { id: string; preferred_channel: string }
    | undefined;
  if (!contact) throw new HttpBadRequestError(404, 'Kontak tidak ditemukan.');
  const summary = typeof input.summary === 'string' ? input.summary.trim() : '';
  if (!summary || summary.length > 1000) throw new HttpBadRequestError(400, 'Ringkasan interaksi wajib diisi.');
  const direction = input.direction ?? 'note';
  if (!DIRECTIONS.has(direction)) throw new HttpBadRequestError(400, 'Arah interaksi tidak valid.');
  let followUpAt: string | null = null;
  if (input.followUpAt !== undefined && input.followUpAt !== null && input.followUpAt !== '') {
    if (typeof input.followUpAt !== 'string') {
      throw new HttpBadRequestError(400, 'Format tanggal follow-up tidak valid.');
    }
    const raw = input.followUpAt.trim();
    const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (ymd) {
      const [y, m, d] = [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])];
      const cal = new Date(Date.UTC(y, m - 1, d));
      if (cal.getUTCFullYear() !== y || cal.getUTCMonth() + 1 !== m || cal.getUTCDate() !== d) {
        throw new HttpBadRequestError(400, 'Tanggal follow-up tidak valid secara kalender.');
      }
    }
    const parsedMs = Date.parse(raw);
    if (!Number.isFinite(parsedMs)) {
      throw new HttpBadRequestError(400, 'Format tanggal follow-up tidak valid.');
    }
    followUpAt = new Date(parsedMs).toISOString();
  }
  const commitment = (input.commitment ?? '').trim().slice(0, 500);
  const status: CrmInteractionStatus = followUpAt || commitment ? 'follow_up_open' : 'logged';
  const id = `crm_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO crm_interactions (id, contact_id, channel, direction, summary, commitment, follow_up_at, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    contact.id,
    (input.channel ?? contact.preferred_channel).trim().slice(0, 40),
    direction,
    summary,
    commitment,
    followUpAt,
    status,
    now,
  );

  const row = db.prepare('SELECT * FROM crm_interactions WHERE id = ?').get(id) as unknown as InteractionRow;
  return toInteraction(row);
}

export function updateCrmInteractionStatus(id: string, status: CrmInteractionStatus): CrmInteraction {
  if (!STATUSES.has(status)) throw new HttpBadRequestError(400, 'Status interaksi CRM tidak valid.');
  const info = getDb().prepare('UPDATE crm_interactions SET status = ? WHERE id = ?').run(status, id);
  if (!info.changes) throw new HttpBadRequestError(404, 'Catatan interaksi tidak ditemukan.');
  const row = getDb().prepare('SELECT * FROM crm_interactions WHERE id = ?').get(id) as unknown as InteractionRow;
  return toInteraction(row);
}
