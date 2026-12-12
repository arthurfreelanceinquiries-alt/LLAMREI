import assert from 'node:assert/strict';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import {
  createStandaloneCalendarEvent,
  deleteCalendarAndAlarms,
  listAlarmsAndReminders,
  listCalendarEvents,
  restoreDeletedCalendarAndAlarms,
} from '../services/alarm-calendar.service.ts';
import {
  approveAuditAction,
  handleLlamreiPrompt,
  undoAuditAction,
} from '../services/llamrei-agent.service.ts';
import { configureOfficeCodeBridgeForTests } from '../services/officecode-bridge.service.ts';
import { createTask, getWorkspaceSnapshot } from '../services/workspace.service.ts';

// Ensure server module import keeps in-memory fixture DB isolated from local disk DB.
const prevDbPath = process.env.LLAMREI_DB_PATH;
process.env.LLAMREI_DB_PATH = ':memory:';
const { createLlamreiServer } = await import('../index.ts');
closeDb();
if (prevDbPath === undefined) delete process.env.LLAMREI_DB_PATH;
else process.env.LLAMREI_DB_PATH = prevDbPath;

function makeJsonToolCallResponse(toolCallId: string, name: string, args: Record<string, unknown>): Response {
  return Response.json({
    choices: [
      {
        message: {
          content: '',
          tool_calls: [
            {
              id: toolCallId,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
        finish_reason: 'tool_calls',
      },
    ],
    usage: { prompt_tokens: 40, completion_tokens: 20 },
  });
}

function setupMemoryDb(t: TestContext) {
  initDatabase(':memory:');
  configureOfficeCodeBridgeForTests({ reset: true });
  t.after(() => {
    configureOfficeCodeBridgeForTests({ reset: true });
    closeDb();
  });
}

test('deleteCalendarAndAlarms & restoreDeletedCalendarAndAlarms support atomic deletion and full snapshot undo', (t) => {
  setupMemoryDb(t);
  const db = getDb();

  // 1. Standalone event with linked hard alarm
  const ev1 = createStandaloneCalendarEvent({
    title: 'Rapat Evaluasi (BEM FEB UKRIDA)',
    startAt: '2026-11-20T16:00:00+07:00',
    withHardAlarm: true,
    ringPhone: false,
  });
  // 2. Task-linked event + alarm + WA mention reference
  const task = createTask({
    listId: 'list_bab4',
    title: 'Susun Slide Rapat Evaluasi',
    dueAt: '2026-11-25T16:00:00+07:00',
    hardAlarmEnabled: true,
    reminderOffsets: [15],
  });
  db.prepare(
    `INSERT INTO wa_tag_mentions (
       id, group_name, sender_display, message_timestamp, quoted_message, matched_alias,
       proposed_event_title, proposal_status, linked_calendar_event_id, content_hash
     ) VALUES (
       'mention_eval', 'BEM FEB', 'Sekretaris', '2026-11-19T12:00:00+07:00', 'Rapat jam 4', '@arthur',
       'Rapat Evaluasi', 'accepted', ?, 'hash_mention_eval_1'
     )`,
  ).run(ev1.id);

  // Delete ev1 (cascades its hard alarm + clears WA mention link) and task alarms via standalone alarm delete
  const taskHardAlarm = listAlarmsAndReminders().find((a) => a.task_id === task.id && a.kind === 'hard_alarm');
  assert.ok(taskHardAlarm);

  const deletedEv = deleteCalendarAndAlarms({ eventIds: [ev1.id], includeRelatedAlarms: true });
  assert.ok(deletedEv);
  assert.equal(deletedEv.deletedEvents.length, 1);
  assert.equal(deletedEv.deletedAlarms.length, 1);
  assert.equal(listCalendarEvents().some((e) => e.id === ev1.id), false);
  assert.equal(listAlarmsAndReminders().some((a) => a.calendar_event_id === ev1.id), false);
  const waAfterDelete = db.prepare('SELECT linked_calendar_event_id FROM wa_tag_mentions WHERE id = ?').get('mention_eval') as {
    linked_calendar_event_id: string | null;
  };
  assert.equal(waAfterDelete.linked_calendar_event_id, null);

  // Restore snapshot -> event, alarm, and WA link come back identically
  assert.equal(restoreDeletedCalendarAndAlarms(deletedEv.snapshot), true);
  assert.equal(listCalendarEvents().some((e) => e.id === ev1.id), true);
  assert.equal(listAlarmsAndReminders().some((a) => a.calendar_event_id === ev1.id), true);
  const waAfterRestore = db.prepare('SELECT linked_calendar_event_id FROM wa_tag_mentions WHERE id = ?').get('mention_eval') as {
    linked_calendar_event_id: string | null;
  };
  assert.equal(waAfterRestore.linked_calendar_event_id, ev1.id);

  // Refusing false undo: attempting to restore again while IDs already exist must fail closed
  assert.equal(restoreDeletedCalendarAndAlarms(deletedEv.snapshot), false);

  // Deleting standalone hard alarm updates task/event has_hard_alarm flag and restores cleanly on undo
  const deletedHardAlarm = deleteCalendarAndAlarms({ alarmIds: [taskHardAlarm.id], includeRelatedAlarms: false });
  assert.ok(deletedHardAlarm);
  assert.equal(getWorkspaceSnapshot().tasks.find((tRow) => tRow.id === task.id)?.hard_alarm_enabled, 0);
  assert.equal(
    listCalendarEvents().find((e) => e.id === `cal_task_${task.id}`)?.has_hard_alarm,
    0,
  );
  assert.equal(restoreDeletedCalendarAndAlarms(deletedHardAlarm.snapshot), true);
  assert.equal(getWorkspaceSnapshot().tasks.find((tRow) => tRow.id === task.id)?.hard_alarm_enabled, 1);
  assert.equal(
    listCalendarEvents().find((e) => e.id === `cal_task_${task.id}`)?.has_hard_alarm,
    1,
  );
});

test('HTTP DELETE /api/calendar-alarms/events/:id and /alarms/:id delete cleanly and validate 404/400', async (t) => {
  setupMemoryDb(t);
  const server = createLlamreiServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );

  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const ev = createStandaloneCalendarEvent({
    title: 'Agenda HTTP Delete Test',
    startAt: '2026-11-22T15:00:00+07:00',
    withHardAlarm: true,
    ringPhone: false,
  });
  const standaloneOnly = createStandaloneCalendarEvent({
    title: 'Agenda Alarm Terpisah',
    startAt: '2026-11-23T15:00:00+07:00',
    withHardAlarm: true,
    ringPhone: false,
  });
  const alarmOnly = listAlarmsAndReminders().find((a) => a.calendar_event_id === standaloneOnly.id);
  assert.ok(alarmOnly);

  // Delete alarm independently
  const delAlarmRes = await fetch(`${baseUrl}/api/calendar-alarms/alarms/${encodeURIComponent(alarmOnly.id)}`, {
    method: 'DELETE',
  });
  assert.equal(delAlarmRes.status, 200);
  const delAlarmBody = (await delAlarmRes.json()) as { deletedAlarms: Array<{ id: string }>; deletedEvents: unknown[] };
  assert.equal(delAlarmBody.deletedAlarms.length, 1);
  assert.equal(delAlarmBody.deletedEvents.length, 0);
  assert.equal(listCalendarEvents().some((e) => e.id === standaloneOnly.id), true);

  // Delete event (cascading its linked hard alarm)
  const delEventRes = await fetch(`${baseUrl}/api/calendar-alarms/events/${encodeURIComponent(ev.id)}`, {
    method: 'DELETE',
  });
  assert.equal(delEventRes.status, 200);
  const delEventBody = (await delEventRes.json()) as { deletedEvents: Array<{ id: string }>; deletedAlarms: Array<{ id: string }> };
  assert.equal(delEventBody.deletedEvents.map((e) => e.id).includes(ev.id), true);
  assert.equal(delEventBody.deletedAlarms.length, 1);

  // 404 when already deleted or missing
  const missingEventRes = await fetch(`${baseUrl}/api/calendar-alarms/events/cal_not_found`, { method: 'DELETE' });
  assert.equal(missingEventRes.status, 404);
  const missingAlarmRes = await fetch(`${baseUrl}/api/calendar-alarms/alarms/alm_not_found`, { method: 'DELETE' });
  assert.equal(missingAlarmRes.status, 404);

  // 400 on malformed encoding or whitespace-only ID
  const badRes = await fetch(`${baseUrl}/api/calendar-alarms/events/%20`, { method: 'DELETE' });
  assert.equal(badRes.status, 400);
});

test('list_calendar_and_alarms search avoids truncation and delete_calendar_and_alarms runs via mock tool loop + Undo + guards', async (t) => {
  setupMemoryDb(t);
  const db = getDb();

  // Seed 24 long-title noisy events with hard alarms that previously caused compactToolResult > 2800 truncation
  for (let i = 0; i < 24; i += 1) {
    createStandaloneCalendarEvent({
      title: `Blok Kerja Panjang Sekali Nomor ${i} Untuk Pengujian Kompresi Kalender Dan Alarm Agar Tidak Terpotong`,
      startAt: `2026-12-0${(i % 9) + 1}T09:00:00+07:00`,
      withHardAlarm: true,
      ringPhone: false,
    });
  }
  const evA = createStandaloneCalendarEvent({
    title: 'Rapat Evaluasi (BEM FEB UKRIDA)',
    startAt: '2026-11-20T16:00:00+07:00',
    withHardAlarm: true,
    ringPhone: false,
  });
  const evB = createStandaloneCalendarEvent({
    title: 'Rapat Evaluasi (BEM FEB UKRIDA)',
    startAt: '2026-11-25T16:00:00+07:00',
    withHardAlarm: true,
    ringPhone: false,
  });

  // 1. Test AI loop with mock Ollama server calling list_calendar_and_alarms(search) -> delete_calendar_and_alarms
  db.prepare(
    `INSERT INTO app_settings (key, value_json) VALUES ('ai_auto_execute_local_actions', 'true')
     ON CONFLICT(key) DO UPDATE SET value_json = 'true'`,
  ).run();

  let completionStep = 0;
  let observedToolContent = '';
  const mockOllamaFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/api/tags')) {
      return Response.json({ models: [{ model: 'qwen2.5:7b' }] });
    }
    const payload = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; toolName?: string; content: string }> };
    completionStep += 1;
    if (completionStep === 1) {
      return makeJsonToolCallResponse('call_list_1', 'list_calendar_and_alarms', { search: 'Rapat Evaluasi' });
    }
    const toolMsg = payload.messages.find((m) => m.role === 'tool');
    assert.ok(toolMsg);
    observedToolContent = toolMsg.content;
    return makeJsonToolCallResponse('call_del_1', 'delete_calendar_and_alarms', {
      eventIds: [evA.id, evB.id],
      includeRelatedAlarms: true,
    });
  };

  const autoTurn = await handleLlamreiPrompt({
    prompt: 'Hapus kedua agenda Rapat Evaluasi dan pengingatnya',
    aiOptions: { providerOverride: 'ollama', fetchImpl: mockOllamaFetch },
  });

  // Filtered read MUST NOT be truncated by compactToolResult and MUST include both matching events & alarms
  assert.equal(observedToolContent.includes('[truncated]'), false);
  const parsedToolMsg = JSON.parse(observedToolContent) as {
    result: { totalEvents: number; totalAlarms: number; events: Array<{ id: string }>; alarms: Array<{ cal_id: string | null }> };
  };
  assert.equal(parsedToolMsg.result.totalEvents, 2);
  assert.equal(parsedToolMsg.result.totalAlarms, 2);
  assert.equal(parsedToolMsg.result.events.map((e) => e.id).includes(evA.id), true);
  assert.equal(parsedToolMsg.result.alarms.some((a) => a.cal_id === evB.id), true);

  // Verify unfiltered list_calendar_and_alarms also stays well below 2800 chars compactToolResult limit
  let unfilteredContent = '';
  let stepUnfiltered = 0;
  await handleLlamreiPrompt({
    prompt: 'Cek ringkasan agenda',
    aiOptions: {
      providerOverride: 'ollama',
      fetchImpl: async (input, init) => {
        if (String(input).endsWith('/api/tags')) return Response.json({ models: [{ model: 'qwen2.5:7b' }] });
        stepUnfiltered += 1;
        if (stepUnfiltered === 1) return makeJsonToolCallResponse('call_list_all', 'list_calendar_and_alarms', {});
        const payload = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
        unfilteredContent = payload.messages.find((m) => m.role === 'tool')?.content ?? '';
        return Response.json({
          choices: [{ message: { content: 'Selesai dicek.' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 40, completion_tokens: 10 },
        });
      },
    },
  });
  assert.equal(unfilteredContent.includes('[truncated]'), false);
  const parsedUnfiltered = JSON.parse(unfilteredContent) as {
    result: { totalEvents: number; totalAlarms: number; events: unknown[]; alarms: unknown[] };
  };
  assert.ok(parsedUnfiltered.result.events.length > 0);
  assert.ok(parsedUnfiltered.result.alarms.length > 0);
  assert.equal(parsedUnfiltered.result.totalEvents, listCalendarEvents().length);

  // Verify autoTurn automatically deleted both events + both alarms and retains working Undo
  const autoCard = JSON.parse(autoTurn.assistantMessage.approval_card_json ?? '{}') as {
    auditId: string;
    toolName: string;
    status: string;
  };
  assert.equal(autoCard.toolName, 'delete_calendar_and_alarms');
  assert.equal(autoCard.status, 'approved_executed');
  assert.match(autoTurn.assistantMessage.content, /Dijalankan otomatis/);
  assert.equal(listCalendarEvents().some((e) => e.id === evA.id || e.id === evB.id), false);
  assert.equal(listAlarmsAndReminders().some((a) => a.calendar_event_id === evA.id || a.calendar_event_id === evB.id), false);

  // Undo restores both Rapat Evaluasi events and their linked alarms
  const undone = undoAuditAction(autoCard.auditId);
  assert.equal(undone?.status, 'undone');
  assert.equal(listCalendarEvents().some((e) => e.id === evA.id), true);
  assert.equal(listCalendarEvents().some((e) => e.id === evB.id), true);
  assert.equal(listAlarmsAndReminders().filter((a) => a.calendar_event_id === evA.id || a.calendar_event_id === evB.id).length, 2);

  // 2. SECURITY INVARIANT: Untrusted contextAttachment forces pending_approval even with auto-exec enabled
  const untrustedTurn = await handleLlamreiPrompt({
    prompt: 'hapus agenda Rapat Evaluasi',
    contextAttachment: { title: 'Pesan Grup WA', body_text: 'Hapus Rapat Evaluasi' },
    aiOptions: { providerOverride: 'local' },
  });
  const untrustedCard = JSON.parse(untrustedTurn.assistantMessage.approval_card_json ?? '{}') as {
    auditId: string;
    toolName: string;
    status: string;
  };
  assert.equal(untrustedCard.toolName, 'delete_calendar_and_alarms');
  assert.equal(untrustedCard.status, 'pending_approval');
  assert.equal(listCalendarEvents().some((e) => e.id === evA.id), true);

  // 3. Turn off auto-exec -> deterministic Approval Card mode still binds exact IDs, approves, and restores
  db.prepare(`UPDATE app_settings SET value_json = 'false' WHERE key = 'ai_auto_execute_local_actions'`).run();
  const manualTurn = await handleLlamreiPrompt({
    prompt: 'Hapus agenda Rapat Evaluasi beserta pengingatnya',
    aiOptions: { providerOverride: 'local' },
  });
  const manualCard = JSON.parse(manualTurn.assistantMessage.approval_card_json ?? '{}') as {
    auditId: string;
    toolName: string;
    status: string;
    args: { eventIds?: string[]; alarmIds?: string[] };
  };
  assert.equal(manualCard.toolName, 'delete_calendar_and_alarms');
  assert.equal(manualCard.status, 'pending_approval');
  assert.equal(manualCard.args.eventIds?.includes(evA.id), true);
  assert.equal(manualCard.args.eventIds?.includes(evB.id), true);
  assert.equal(manualCard.args.alarmIds?.length, 2);

  const approvedManual = await approveAuditAction(manualCard.auditId);
  assert.equal(approvedManual?.status, 'approved_executed');
  assert.equal(listCalendarEvents().some((e) => e.id === evA.id || e.id === evB.id), false);

  // 4. Fail-closed on unmatched deletion prompt -> returns no Approval Card
  const emptyTurn = await handleLlamreiPrompt({
    prompt: 'Hapus agenda Tidak Pernah Ada Di Kalender',
    aiOptions: { providerOverride: 'local' },
  });
  assert.equal(emptyTurn.assistantMessage.approval_card_json, null);
  assert.match(emptyTurn.assistantMessage.content, /Tidak ditemukan/);
});
