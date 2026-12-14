import assert from 'node:assert/strict';
import type { ChildProcess, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  type AcpPermissionRequest,
  buildAntigravityAcpArgs,
  createAntigravityAcpClient,
} from '../ai/antigravity-acp.ts';

function createMockAcpSpawn() {
  const capturedCalls: Array<{ bin: string; args: string[] }> = [];
  const sentMessages: Array<Record<string, unknown>> = [];
  let stdinEnded = false;

  const spawnImpl = ((bin: string, args: string[]) => {
    capturedCalls.push({ bin, args });
    const proc = new EventEmitter() as unknown as ChildProcess & {
      stdin: PassThrough;
      stdout: PassThrough;
      stderr: PassThrough;
      kill: () => boolean;
    };
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    proc.stdin = stdin;
    proc.stdout = stdout;
    proc.stderr = stderr;
    proc.kill = () => {
      proc.emit('exit', 0, null);
      return true;
    };

    let buf = '';
    stdin.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as Record<string, unknown>;
        sentMessages.push(msg);

        if (msg.method === 'initialize') {
          stdout.write(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                protocolVersion: 1,
                agentInfo: { name: 'Antigravity ACP Server', version: '1.5.30' },
                agentCapabilities: { loadSession: true },
              },
            })}\n`,
          );
        } else if (msg.method === 'session/new') {
          stdout.write(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: msg.id,
              result: {
                sessionId: 'acp_sess_001',
                modes: { currentModeId: 'default' },
              },
            })}\n`,
          );
          // Simulate an incoming permission request from ACP server
          stdout.write(
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: 'perm_1',
              method: 'session/request_permission',
              params: {
                sessionId: 'acp_sess_001',
                toolCall: { toolName: 'edit_file', path: 'src/App.tsx' },
                options: [{ optionId: 'allow_once', name: 'Allow once' }],
              },
            })}\n`,
          );
        }
      }
    });

    stdin.on('end', () => {
      stdinEnded = true;
      setImmediate(() => proc.emit('exit', 0, null));
    });

    return proc;
  }) as unknown as typeof spawn;

  return {
    spawnImpl,
    capturedCalls,
    sentMessages,
    wasStdinEnded: () => stdinEnded,
  };
}

test('buildAntigravityAcpArgs enforces --stdio --sandbox and never passes --dangerously-skip-permissions', () => {
  const args = buildAntigravityAcpArgs({ agent: 'llamrei', addDirs: ['/tmp/ws'] });
  assert.equal(args.includes('acp'), true);
  assert.equal(args.includes('--stdio'), true);
  assert.equal(args.includes('--sandbox'), true);
  assert.equal(args.includes('--disable-telemetry'), true);
  assert.equal(args.includes('--dangerously-skip-permissions'), false);
  assert.deepEqual(args.slice(-4), ['--agent', 'llamrei', '--add-dir', '/tmp/ws']);
});

test('AntigravityAcpClient handles initialize, session/new, permission surfacing, session/cancel, and clean close', async () => {
  const mock = createMockAcpSpawn();
  const permissions: AcpPermissionRequest[] = [];

  const client = createAntigravityAcpClient({
    binPath: '/usr/local/bin/agy',
    agent: 'llamrei',
    spawnImpl: mock.spawnImpl,
    onPermissionRequest: (req) => permissions.push(req),
  });

  const init = await client.initialize();
  assert.equal(init.protocolVersion, 1);
  assert.equal(init.agentInfo?.name, 'Antigravity ACP Server');
  assert.equal(mock.capturedCalls.length, 1);
  assert.equal(mock.capturedCalls[0].args.includes('--sandbox'), true);

  const sess = await client.newSession({ cwd: '/tmp/ws', additionalDirectories: ['/tmp/ws2'] });
  assert.equal(sess.sessionId, 'acp_sess_001');

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(permissions.length, 1);
  assert.equal(permissions[0].requestId, 'perm_1');
  assert.equal(permissions[0].sessionId, 'acp_sess_001');

  client.respondPermission('perm_1', { outcome: 'selected', optionId: 'allow_once' });
  client.cancelSession('acp_sess_001');
  await client.close();

  assert.equal(mock.wasStdinEnded(), true);
  assert.equal(mock.sentMessages.some((m) => m.method === 'session/cancel'), true);
  assert.equal(mock.sentMessages.some((m) => m.id === 'perm_1' && 'result' in m), true);
});
