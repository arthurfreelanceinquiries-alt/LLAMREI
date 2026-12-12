import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import {
  assertTrustedDeviceAuthorized,
  listTrustedDevicesState,
  pairTrustedDevice,
  reconcileMobileMutations,
  recordDeviceAcknowledgement,
  revokeTrustedDevice,
} from '../services/mobile-widget.service.ts';
import { createVerifiedDatabaseBackup, getSystemHealthSnapshot, previewPiiScrubbing } from '../system/health.ts';

function setupEnv(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-phase10-'));
  const dbPath = path.join(dir, 'db.sqlite');
  process.env.LLAMREI_DISABLE_LIBSECRET = '1';
  process.env.LLAMREI_VAULT_DIR = dir;
  initDatabase(dbPath);
  t.after(() => {
    closeDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, dbPath };
}

test('trusted device pairing issues hashed token, validates acks, and blocks revoked devices across sync/ack', (t) => {
  setupEnv(t);

  const { device, pairingToken } = pairTrustedDevice({
    deviceName: 'Android Test Handset',
    platform: 'android',
    capabilities: ['widget_sync', 'alarm_ack', 'exact_alarm'],
  });
  assert.equal(device.status, 'active');
  assert.ok(pairingToken.startsWith('ltok_'));

  // Stored row must contain SHA-256 hash, never plaintext token
  const rawRow = getDb().prepare('SELECT token_hash FROM trusted_devices WHERE id = ?').get(device.id) as { token_hash: string };
  assert.notEqual(rawRow.token_hash, pairingToken);
  assert.equal(rawRow.token_hash.length, 64);

  // Wrong device token fails closed
  assert.throws(
    () => assertTrustedDeviceAuthorized(device.id, 'ltok_wrong'),
    (err: unknown) => err instanceof Error && /tidak valid/i.test(err.message),
  );

  // Valid ack succeeds and updates lastAckAt
  const ack = recordDeviceAcknowledgement(
    {
      deviceId: device.id,
      eventKind: 'boot_rearm',
      targetId: '',
      outcome: 'verified',
      detail: 'Exact alarms re-armed after boot',
    },
    pairingToken,
  );
  assert.equal(ack.outcome, 'verified');

  const recRes = reconcileMobileMutations(
    [
      {
        mutationId: 'and_test_mut_1',
        deviceId: device.id,
        actionType: 'task_toggle_done',
        targetId: 'task_cpi',
        payload: { done: true },
        clientTimestamp: new Date().toISOString(),
      },
    ],
    pairingToken,
  );
  assert.equal(recRes.applied, 1);

  // Revoke device -> subsequent reconcile and ack must reject with 403
  const revoked = revokeTrustedDevice(device.id);
  assert.equal(revoked.status, 'revoked');
  assert.ok(revoked.revokedAt);

  assert.throws(
    () =>
      reconcileMobileMutations(
        [
          {
            mutationId: 'and_test_mut_2',
            deviceId: device.id,
            actionType: 'task_toggle_done',
            targetId: 'task_cpi',
            payload: { done: false },
            clientTimestamp: new Date().toISOString(),
          },
        ],
        pairingToken,
      ),
    (err: unknown) => err instanceof Error && /dicabut/i.test(err.message),
  );

  assert.throws(
    () =>
      recordDeviceAcknowledgement(
        {
          deviceId: device.id,
          eventKind: 'alarm_ring',
          targetId: 'alm_hard_bab4',
          outcome: 'verified',
        },
        pairingToken,
      ),
    (err: unknown) => err instanceof Error && /dicabut/i.test(err.message),
  );

  const state = listTrustedDevicesState();
  assert.equal(state.trustedDevices[0].status, 'revoked');
  assert.ok(state.acknowledgements.some((a) => a.outcome === 'rejected'));
});

test('system health diagnostics, PII scrubbing preview, and verified online SQLite backup work end-to-end', async (t) => {
  const { dir } = setupEnv(t);
  const health = await getSystemHealthSnapshot();
  assert.equal(health.database.integrityCheck, 'ok');
  assert.equal(health.database.foreignKeyViolations, 0);
  assert.ok(health.database.migrationsCount >= 15);
  assert.equal(health.privacy.allowCloudChatContext, false);

  const scrubbed = previewPiiScrubbing('Hubungi 081234567890 atau user@example.com');
  assert.ok(!scrubbed.redacted.includes('081234567890'));
  assert.ok(!scrubbed.redacted.includes('user@example.com'));

  const backupDir = path.join(dir, 'backups');
  const backup = createVerifiedDatabaseBackup(backupDir);
  const backup2 = createVerifiedDatabaseBackup(backupDir);
  assert.equal(backup.ok, true);
  assert.equal(backup.integrityCheck, 'ok');
  assert.equal(backup.foreignKeyViolations, 0);
  assert.ok(backup.migrationsCount >= 15);
  assert.ok(fs.existsSync(backup.backupPath));
  assert.ok(fs.existsSync(backup2.backupPath));
  assert.notEqual(backup.backupPath, backup2.backupPath);
});

test('HTTP mobile-widget routes enforce X-Llamrei-Device-Id/Token binding, SAVEPOINT rollback, simulator isolation, and revocation', async (t) => {
  const { dbPath } = setupEnv(t);
  const prevDbPath = process.env.LLAMREI_DB_PATH;
  process.env.LLAMREI_DB_PATH = dbPath;
  t.after(() => {
    if (prevDbPath === undefined) delete process.env.LLAMREI_DB_PATH;
    else process.env.LLAMREI_DB_PATH = prevDbPath;
  });

  const { createLlamreiServer } = await import('../index.ts');
  const server = createLlamreiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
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

  // Pair two trusted devices via HTTP
  const pairRes1 = await fetch(`${baseUrl}/api/devices/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceName: 'Infinix A', platform: 'android' }),
  });
  assert.equal(pairRes1.status, 201);
  const paired1 = (await pairRes1.json()) as { device: { id: string }; pairingToken: string };
  assert.ok(paired1.device?.id);
  assert.match(paired1.pairingToken, /^ltok_/);

  const pairRes2 = await fetch(`${baseUrl}/api/devices/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceName: 'Pixel B', platform: 'android' }),
  });
  assert.equal(pairRes2.status, 201);
  const paired2 = (await pairRes2.json()) as { device: { id: string }; pairingToken: string };

  // Snapshot with valid matching headers succeeds
  const snapOk = await fetch(`${baseUrl}/api/mobile-widget/snapshot`, {
    headers: {
      'X-Llamrei-Device-Id': paired1.device.id,
      'X-Llamrei-Device-Token': paired1.pairingToken,
    },
  });
  assert.equal(snapOk.status, 200);

  // Snapshot with mismatched deviceId/token header rejects with 403
  const snapMismatch = await fetch(`${baseUrl}/api/mobile-widget/snapshot`, {
    headers: {
      'X-Llamrei-Device-Id': paired2.device.id,
      'X-Llamrei-Device-Token': paired1.pairingToken,
    },
  });
  assert.equal(snapMismatch.status, 403);

  // Snapshot with wrong token rejects with 403
  const snapBadTok = await fetch(`${baseUrl}/api/mobile-widget/snapshot`, {
    headers: {
      'X-Llamrei-Device-Id': paired1.device.id,
      'X-Llamrei-Device-Token': 'ltok_invalid',
    },
  });
  assert.equal(snapBadTok.status, 403);

  // Reconcile for paired device without token -> 403
  const recNoTok = await fetch(`${baseUrl}/api/mobile-widget/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mutations: [
        {
          mutationId: 'http_mut_notok',
          deviceId: paired1.device.id,
          actionType: 'task_toggle_done',
          targetId: 'task_cpi',
          payload: { done: true },
        },
      ],
    }),
  });
  assert.equal(recNoTok.status, 403);

  // Reconcile with header/token mismatch across paired devices -> 403
  const recMismatch = await fetch(`${baseUrl}/api/mobile-widget/reconcile`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Llamrei-Device-Id': paired1.device.id,
      'X-Llamrei-Device-Token': paired1.pairingToken,
    },
    body: JSON.stringify({
      mutations: [
        {
          mutationId: 'http_mut_cross',
          deviceId: paired2.device.id,
          actionType: 'task_toggle_done',
          targetId: 'task_cpi',
          payload: { done: true },
        },
      ],
    }),
  });
  assert.equal(recMismatch.status, 403);

  // SAVEPOINT atomic rollback on partial invalid batch: first item must NOT stick!
  const beforeRow = getDb().prepare('SELECT status FROM tasks WHERE id = ?').get('task_cpi') as { status: string };
  assert.notEqual(beforeRow.status, 'Done');
  const recRollback = await fetch(`${baseUrl}/api/mobile-widget/reconcile`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Llamrei-Device-Id': paired1.device.id,
      'X-Llamrei-Device-Token': paired1.pairingToken,
    },
    body: JSON.stringify({
      mutations: [
        {
          mutationId: 'http_mut_rb_1',
          deviceId: paired1.device.id,
          actionType: 'task_toggle_done',
          targetId: 'task_cpi',
          payload: { done: true },
        },
        {
          mutationId: 'http_mut_rb_2',
          deviceId: paired1.device.id,
          actionType: 'unknown_bad_action',
          targetId: 'task_cpi',
          payload: {},
        },
      ],
    }),
  });
  assert.equal(recRollback.status, 400);
  const afterRollbackRow = getDb().prepare('SELECT status FROM tasks WHERE id = ?').get('task_cpi') as { status: string };
  assert.equal(afterRollbackRow.status, beforeRow.status);
  assert.equal(getDb().prepare('SELECT 1 FROM mobile_sync_mutations WHERE mutation_id = ?').get('http_mut_rb_1'), undefined);

  // Local browser simulator session ('web_widget_simulator') succeeds without paired device token
  const recSim = await fetch(`${baseUrl}/api/mobile-widget/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mutations: [
        {
          mutationId: 'http_mut_sim_1',
          deviceId: 'web_widget_simulator',
          actionType: 'task_toggle_done',
          targetId: 'task_cpi',
          payload: { done: true },
        },
      ],
    }),
  });
  assert.equal(recSim.status, 200);
  const simBody = (await recSim.json()) as { ok: boolean; applied: number };
  assert.equal(simBody.applied, 1);

  // Ack header mismatch vs body.deviceId rejects with 403
  const ackMismatch = await fetch(`${baseUrl}/api/mobile-widget/ack`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Llamrei-Device-Id': paired1.device.id,
      'X-Llamrei-Device-Token': paired1.pairingToken,
    },
    body: JSON.stringify({
      deviceId: paired2.device.id,
      eventKind: 'alarm_ring',
      targetId: 'alm_hard_bab4',
      outcome: 'verified',
    }),
  });
  assert.equal(ackMismatch.status, 403);

  // Ack with matching header + token + body.deviceId succeeds
  const ackOk = await fetch(`${baseUrl}/api/mobile-widget/ack`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Llamrei-Device-Id': paired1.device.id,
      'X-Llamrei-Device-Token': paired1.pairingToken,
    },
    body: JSON.stringify({
      deviceId: paired1.device.id,
      eventKind: 'alarm_ring',
      targetId: 'alm_hard_bab4',
      outcome: 'verified',
    }),
  });
  assert.equal(ackOk.status, 201);

  // Revoke -> snapshot, reconcile, ack all fail with 403
  const revRes = await fetch(`${baseUrl}/api/devices/${paired1.device.id}/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(revRes.status, 200);

  const snapRevoked = await fetch(`${baseUrl}/api/mobile-widget/snapshot`, {
    headers: {
      'X-Llamrei-Device-Id': paired1.device.id,
      'X-Llamrei-Device-Token': paired1.pairingToken,
    },
  });
  assert.equal(snapRevoked.status, 403);

  const recRevoked = await fetch(`${baseUrl}/api/mobile-widget/reconcile`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Llamrei-Device-Id': paired1.device.id,
      'X-Llamrei-Device-Token': paired1.pairingToken,
    },
    body: JSON.stringify({
      mutations: [
        {
          mutationId: 'http_mut_after_revoke',
          deviceId: paired1.device.id,
          actionType: 'task_toggle_done',
          targetId: 'task_cpi',
          payload: { done: false },
        },
      ],
    }),
  });
  assert.equal(recRevoked.status, 403);

  // Direct local HTTP reconcile rejects arbitrary unregistered deviceId with 403
  const recUnregisteredLocal = await fetch(`${baseUrl}/api/mobile-widget/reconcile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mutations: [
        {
          mutationId: 'http_mut_unregistered_local',
          deviceId: 'attacker_unregistered_device',
          actionType: 'task_toggle_done',
          targetId: 'task_cpi',
          payload: { done: true },
        },
      ],
    }),
  });
  assert.equal(recUnregisteredLocal.status, 403);

  // Ack without X-Llamrei-Device-Id/Token headers rejects with 403
  const ackMissingHeaders = await fetch(`${baseUrl}/api/mobile-widget/ack`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: paired2.device.id,
      eventKind: 'alarm_ring',
      targetId: 'alm_hard_bab4',
      outcome: 'verified',
    }),
  });
  assert.equal(ackMissingHeaders.status, 403);
});

test('Remote Bearer mobile-widget routes block missing device headers, simulator spoofing, and unregistered deviceIds', async (t) => {
  const { dbPath } = setupEnv(t);
  const prevDbPath = process.env.LLAMREI_DB_PATH;
  const prevApiToken = process.env.LLAMREI_API_TOKEN;
  process.env.LLAMREI_DB_PATH = dbPath;
  process.env.LLAMREI_API_TOKEN = 'test_remote_api_token_12345';
  t.after(() => {
    if (prevDbPath === undefined) delete process.env.LLAMREI_DB_PATH;
    else process.env.LLAMREI_DB_PATH = prevDbPath;
    if (prevApiToken === undefined) delete process.env.LLAMREI_API_TOKEN;
    else process.env.LLAMREI_API_TOKEN = prevApiToken;
  });

  const { createLlamreiServer } = await import('../index.ts');
  const server = createLlamreiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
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
  const bearerHeaders = { Authorization: 'Bearer test_remote_api_token_12345' };

  const pairRes = await fetch(`${baseUrl}/api/devices/pair`, {
    method: 'POST',
    headers: { ...bearerHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceName: 'Tailscale Phone', platform: 'android' }),
  });
  assert.equal(pairRes.status, 201);
  const paired = (await pairRes.json()) as { device: { id: string }; pairingToken: string };

  // Bearer snapshot WITHOUT paired device headers must fail closed (403)
  const snapNoDeviceHeaders = await fetch(`${baseUrl}/api/mobile-widget/snapshot`, {
    headers: bearerHeaders,
  });
  assert.equal(snapNoDeviceHeaders.status, 403);

  // Bearer snapshot WITH paired device headers succeeds
  const snapPaired = await fetch(`${baseUrl}/api/mobile-widget/snapshot`, {
    headers: {
      ...bearerHeaders,
      'X-Llamrei-Device-Id': paired.device.id,
      'X-Llamrei-Device-Token': paired.pairingToken,
    },
  });
  assert.equal(snapPaired.status, 200);

  // Bearer reconcile cannot spoof simulator or unregistered deviceId
  const recSimViaBearer = await fetch(`${baseUrl}/api/mobile-widget/reconcile`, {
    method: 'POST',
    headers: { ...bearerHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mutations: [
        {
          mutationId: 'bearer_spoof_sim',
          deviceId: 'web_widget_simulator',
          actionType: 'task_toggle_done',
          targetId: 'task_cpi',
          payload: { done: true },
        },
      ],
    }),
  });
  assert.equal(recSimViaBearer.status, 403);

  const recUnregViaBearer = await fetch(`${baseUrl}/api/mobile-widget/reconcile`, {
    method: 'POST',
    headers: { ...bearerHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mutations: [
        {
          mutationId: 'bearer_spoof_unreg',
          deviceId: 'spoofed_device_xyz',
          actionType: 'task_toggle_done',
          targetId: 'task_cpi',
          payload: { done: true },
        },
      ],
    }),
  });
  assert.equal(recUnregViaBearer.status, 403);
});


