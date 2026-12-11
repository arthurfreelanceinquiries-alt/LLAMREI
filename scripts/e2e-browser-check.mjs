#!/usr/bin/env node
/**
 * Opaque-box headless Brave CDP verification harness for LLAMREI Antigravity Studio.
 * Zero external npm dependencies — uses Node >=24 built-in fetch, WebSocket, and node:child_process.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const CANONICAL_AGENTS = ['llamrei', 'researcher', 'skripsi-specialist', 'independent-auditor'];

function printHelp() {
  console.log(`Usage: node scripts/e2e-browser-check.mjs [options]

Options:
  --url <url>                 LLAMREI URL (default: $LLAMREI_URL || http://127.0.0.1:4321)
  --brave <path>              Brave binary (default: $BRAVE_BIN || /usr/bin/brave-browser)
  --timeout-ms <ms>           Per-step timeout in ms (default: 30000)
  --sse-timeout-ms <ms>       SSE working->idle wait timeout in ms (default: 45000)
  --dispatch-goal <text>      Trigger POST /api/agent/dispatch and assert working->idle without reload
  --agent <id>                Agent ID for --dispatch-goal (default: researcher)
  --wait-sse                  Wait for an externally triggered working->idle SSE transition
  --allow-stop-officecode     Use POST /api/officecode/stop & start for offline fallback test
  --skip-offline-check        Skip OfficeCode offline fallback check
  --skip-theme-check          Skip light/dark theme sync check
  --skip-sse-check            Skip SSE working->idle check
  --verbose                   Print verbose CDP and DOM diagnostics
  -h, --help                  Show this help
`);
}

function parseArgs(argv) {
  const opts = {
    url: process.env.LLAMREI_URL || 'http://127.0.0.1:4321',
    brave: process.env.BRAVE_BIN || '/usr/bin/brave-browser',
    timeoutMs: 30_000,
    sseTimeoutMs: 45_000,
    dispatchGoal: '',
    agent: 'researcher',
    waitSse: false,
    allowStopOfficeCode: false,
    skipOfflineCheck: false,
    skipThemeCheck: false,
    skipSseCheck: false,
    verbose: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      printHelp();
      process.exit(0);
    } else if (arg === '--url') {
      opts.url = argv[++i] ?? opts.url;
    } else if (arg === '--brave') {
      opts.brave = argv[++i] ?? opts.brave;
    } else if (arg === '--timeout-ms') {
      opts.timeoutMs = Number(argv[++i] ?? opts.timeoutMs);
    } else if (arg === '--sse-timeout-ms') {
      opts.sseTimeoutMs = Number(argv[++i] ?? opts.sseTimeoutMs);
    } else if (arg === '--dispatch-goal') {
      opts.dispatchGoal = argv[++i] ?? '';
    } else if (arg === '--agent') {
      opts.agent = argv[++i] ?? opts.agent;
    } else if (arg === '--wait-sse') {
      opts.waitSse = true;
    } else if (arg === '--allow-stop-officecode') {
      opts.allowStopOfficeCode = true;
    } else if (arg === '--skip-offline-check') {
      opts.skipOfflineCheck = true;
    } else if (arg === '--skip-theme-check') {
      opts.skipThemeCheck = true;
    } else if (arg === '--skip-sse-check') {
      opts.skipSseCheck = true;
    } else if (arg === '--verbose') {
      opts.verbose = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to acquire ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForCondition(fn, timeoutMs, intervalMs = 200, description = 'condition') {
  const deadline = Date.now() + timeoutMs;
  let lastResult;
  while (Date.now() < deadline) {
    lastResult = await fn();
    if (lastResult) return lastResult;
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${description}`);
}

class CdpClient {
  #ws;
  #nextId = 1;
  #pending = new Map();
  #listeners = new Map();

  constructor(wsUrl, timeoutMs = 30_000) {
    this.timeoutMs = timeoutMs;
    this.#ws = new WebSocket(wsUrl);
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP WebSocket open timeout')), this.timeoutMs);
      this.#ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      this.#ws.addEventListener('error', (ev) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error: ${ev.message || 'connection failed'}`));
      });
    });

    this.#ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
      } catch {
        return;
      }
      if (typeof msg.id === 'number') {
        const entry = this.#pending.get(msg.id);
        if (!entry) return;
        this.#pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message || JSON.stringify(msg.error)}`));
        } else {
          entry.resolve(msg.result ?? {});
        }
        return;
      }
      if (msg.method) {
        const set = this.#listeners.get(msg.method);
        if (set) {
          for (const cb of set) {
            try {
              cb(msg.params ?? {});
            } catch {
              // Keep listener dispatch resilient
            }
          }
        }
      }
    });

    this.#ws.addEventListener('close', () => {
      for (const [id, entry] of this.#pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`CDP socket closed while awaiting ${entry.method}`));
        this.#pending.delete(id);
      }
    });
  }

  on(method, cb) {
    let set = this.#listeners.get(method);
    if (!set) {
      set = new Set();
      this.#listeners.set(method, set);
    }
    set.add(cb);
    return () => set.delete(cb);
  }

  send(method, params = {}) {
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
      this.#pending.set(id, { method, resolve, reject, timer });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJson(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression: `(async () => { return (${expression}); })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Runtime.evaluate exception';
      throw new Error(desc);
    }
    return res.result?.value;
  }

  async close() {
    try {
      this.#ws.close();
    } catch {
      // ignore
    }
  }
}

async function launchHeadlessBrave(bravePath, timeoutMs, verbose) {
  if (!fs.existsSync(bravePath)) {
    throw new Error(`Brave binary not found at ${bravePath}`);
  }
  const debugPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-e2e-brave-'));
  const args = [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--disable-background-networking',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];

  const child = spawn(bravePath, args, {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrTail = '';
  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
  });

  const cleanup = async () => {
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // ignore if already gone
      }
      await sleep(300);
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // ignore if already gone
      }
    }
    child.stdout?.destroy();
    child.stderr?.destroy();
    child.unref();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  };

  try {
    const target = await waitForCondition(
      async () => {
        if (child.exitCode !== null) {
          throw new Error(`Brave exited prematurely (${child.exitCode}): ${stderrTail}`);
        }
        try {
          const res = await fetch(`http://127.0.0.1:${debugPort}/json`);
          if (!res.ok) return null;
          const list = await res.json();
          if (!Array.isArray(list)) return null;
          return list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl) ?? null;
        } catch {
          return null;
        }
      },
      timeoutMs,
      200,
      `Brave CDP /json endpoint on port ${debugPort}`,
    );

    if (verbose) {
      console.log(`[cdp] Connected target ${target.id} on port ${debugPort}`);
    }
    return { child, debugPort, userDataDir, wsUrl: target.webSocketDebuggerUrl, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

function formatConsoleArgs(args = []) {
  return args
    .map((a) => {
      if (typeof a.value === 'string' || typeof a.value === 'number' || typeof a.value === 'boolean') {
        return String(a.value);
      }
      return a.description || a.type || '';
    })
    .filter(Boolean)
    .join(' ');
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  const summary = {
    url: opts.url,
    consoleErrors: [],
    pageErrors: [],
    checks: {},
  };

  const browser = await launchHeadlessBrave(opts.brave, opts.timeoutMs, opts.verbose);
  const cdp = new CdpClient(browser.wsUrl, opts.timeoutMs);

  const onSig = async () => {
    await cdp.close();
    await browser.cleanup();
    process.exit(130);
  };
  process.once('SIGINT', onSig);
  process.once('SIGTERM', onSig);

  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        summary.consoleErrors.push(formatConsoleArgs(params.args));
      }
    });
    summary.externalWidgetWarnings = [];
    cdp.on('Runtime.exceptionThrown', (params) => {
      const details = params.exceptionDetails ?? {};
      const msg = details.exception?.description || details.text || 'Uncaught page exception';
      const frame = details.stackTrace?.callFrames?.[0];
      const frameUrl = frame?.url || '';
      const loc = frame ? ` @ ${frameUrl}:${frame.lineNumber + 1}:${frame.columnNumber + 1}` : '';
      if (frameUrl.startsWith('https://s3.tradingview.com/')) {
        summary.externalWidgetWarnings.push(`${msg}${loc}`);
      } else {
        summary.pageErrors.push(`${msg}${loc}`);
      }
    });
    cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry;
      if (entry?.level === 'error') {
        summary.consoleErrors.push(`[${entry.source || 'browser'}] ${entry.text || 'error'}`);
      }
    });

    // 1. Navigate to LLAMREI UI and wait for workspace hydration
    await cdp.send('Page.navigate', { url: opts.url });
    await waitForCondition(
      async () =>
        cdp.evalJson(`(() => {
          const main = document.querySelector('#workspace-main');
          const text = document.body?.innerText || '';
          return Boolean(main && !text.includes('Memuat workspace…'));
        })()`),
      opts.timeoutMs,
      250,
      'LLAMREI workspace bootstrap',
    );

    const noReloadToken = randomUUID();
    await cdp.evalJson(`(() => {
      window.__llamreiE2ENoReloadToken = ${JSON.stringify(noReloadToken)};
      return window.__llamreiE2ENoReloadToken;
    })()`);

    // 2. Navigate to Antigravity Studio tab if not already active
    const navResult = await cdp.evalJson(`(() => {
      const hasRoster = ${JSON.stringify(CANONICAL_AGENTS)}.every((id) =>
        (document.body.innerText || '').toLowerCase().includes(id)
      );
      if (hasRoster) return { navigated: false, reason: 'already-visible' };
      const candidates = Array.from(document.querySelectorAll('button, [role="tab"], a'));
      const studioBtn = candidates.find((el) => {
        const label = (el.getAttribute('data-tab') || el.getAttribute('aria-label') || el.textContent || '').trim();
        return /antigravity\\s*studio|^studio$/i.test(label);
      });
      if (!studioBtn) return { navigated: false, reason: 'studio-tab-not-found' };
      studioBtn.click();
      return { navigated: true, label: (studioBtn.textContent || '').trim() };
    })()`);

    if (opts.verbose) console.log('[studio-nav]', JSON.stringify(navResult));
    if (navResult?.reason === 'studio-tab-not-found') {
      throw new Error('Could not find Antigravity Studio navigation tab in LLAMREI UI');
    }

    // 3. Single-Page DOM check: Chat/Dispatch + OfficePanel + 4-agent TeamRoster
    const domSnapshot = await waitForCondition(
      async () =>
        cdp.evalJson(`(() => {
          const main = document.querySelector('#workspace-main');
          if (!main) return null;
          const text = (document.body.innerText || '');
          const lower = text.toLowerCase();

          const chatComposer = Boolean(
            main.querySelector('textarea, input[type="text"], form[data-testid*="dispatch"], form[data-testid*="chat"]')
            || document.querySelector('.workspace-copilot textarea')
          );

          const officeIframe = document.querySelector('iframe[src*="officecode"], iframe[src*="8787"], [data-testid="office-panel"] iframe');
          const officeFallback = Boolean(
            document.querySelector('[data-testid="office-panel"]')
            || (/officecode/i.test(text) && /nyalakan|coba lagi|offline|retry|start/i.test(text))
          );
          const officePanelPresent = Boolean(officeIframe || officeFallback);

          const missingAgents = ${JSON.stringify(CANONICAL_AGENTS)}.filter((id) => {
            const byAttr = document.querySelector(\`[data-agent-id="\${id}"], [data-testid="agent-card-\${id}"]\`);
            return !byAttr && !lower.includes(id);
          });

          const agencyBadges = Array.from(new Set(text.match(/\\bagency-[a-z0-9-]+\\b/g) || []));

          if (!chatComposer || !officePanelPresent || missingAgents.length > 0) {
            return null;
          }
          return {
            chatComposer,
            officePanelPresent,
            officeIframeSrc: officeIframe?.getAttribute('src') || null,
            missingAgents,
            agencyBadgeCount: agencyBadges.length,
            agencyBadges,
          };
        })()`),
      opts.timeoutMs,
      250,
      'Studio single-page DOM (chat + OfficePanel + 4-agent TeamRoster)',
    );
    summary.checks.studioDom = domSnapshot;
    if (domSnapshot.agencyBadgeCount < 1) {
      throw new Error('Expected agency-* skill badges in TeamRoster, found 0');
    }

    // 4. Theme Sync Check
    if (!opts.skipThemeCheck) {
      const initialTheme = await cdp.evalJson(`document.documentElement.getAttribute('data-theme') || 'obsidian'`);
      const targetTheme = initialTheme === 'light' ? 'obsidian' : 'light';
      const targetLabelPattern = targetTheme === 'light' ? 'cahaya' : 'obsidian intelligence';

      const applyTheme = async (labelRegexSource) => {
        const opened = await cdp.evalJson(`(() => {
          const btn = document.querySelector('button[aria-label="Pengaturan"]');
          if (!btn) return false;
          btn.click();
          return true;
        })()`);
        if (!opened) throw new Error('Settings button [aria-label="Pengaturan"] not found');

        await waitForCondition(
          async () =>
            cdp.evalJson(`(() => {
              const scope = document.querySelector('[role="dialog"]') || document;
              const buttons = Array.from(scope.querySelectorAll('button'));
              const match = buttons.find((b) => new RegExp(${JSON.stringify(labelRegexSource)}, 'i').test(b.textContent || ''));
              if (!match) return false;
              match.click();
              return true;
            })()`),
          opts.timeoutMs,
          200,
          `theme option ${labelRegexSource}`,
        );

        await waitForCondition(
          async () =>
            cdp.evalJson(`(() => {
              const scope = document.querySelector('[role="dialog"]') || document;
              const buttons = Array.from(scope.querySelectorAll('button'));
              const match = buttons.find((b) => new RegExp(${JSON.stringify(labelRegexSource)}, 'i').test(b.textContent || ''));
              if (!match || match.getAttribute('aria-pressed') !== 'true') return false;
              const submit = scope.querySelector('form button[type="submit"]') || document.querySelector('form button[type="submit"]');
              if (submit) submit.click();
              return Boolean(submit);
            })()`),
          opts.timeoutMs,
          100,
          `theme submit for ${labelRegexSource}`,
        );

        await sleep(300);
        await cdp.evalJson(`(() => {
          const closeBtn = document.querySelector('button[aria-label="Tutup pengaturan"]');
          if (closeBtn) closeBtn.click();
          return true;
        })()`);
      };

      try {
        await applyTheme(targetLabelPattern);
        const switchedState = await waitForCondition(
          async () =>
            cdp.evalJson(`(() => {
              const attr = document.documentElement.getAttribute('data-theme');
              if (attr !== ${JSON.stringify(targetTheme)}) return null;
              const cs = getComputedStyle(document.documentElement).colorScheme;
              const officePref = localStorage.getItem('officecode.visual-preferences.v1');
              return { dataTheme: attr, colorScheme: cs, officeVisualPreferences: officePref };
            })()`),
          opts.timeoutMs,
          200,
          `theme switch to ${targetTheme}`,
        );
        summary.checks.themeSync = { initialTheme, switchedState };
      } finally {
        const restorePattern = initialTheme === 'light' ? 'cahaya' : initialTheme === 'tactical' ? 'tactical' : initialTheme === 'hybrid' ? 'hybrid' : initialTheme === 'bento' ? 'midnight bento' : 'obsidian intelligence';
        await applyTheme(restorePattern).catch(() => undefined);
      }
    }

    // 5. OfficeCode Offline Fallback Check
    if (!opts.skipOfflineCheck) {
      const initialHealth = await cdp.evalJson(`(async () => {
        const res = await fetch('/api/officecode/health');
        return { status: res.status, body: await res.json().catch(() => null) };
      })()`);

      if (initialHealth?.status !== 200 || !initialHealth.body) {
        throw new Error(`GET /api/officecode/health failed: ${JSON.stringify(initialHealth)}`);
      }

      if (initialHealth.body.online === false) {
        const fallbackOk = await waitForCondition(
          async () =>
            cdp.evalJson(`(() => {
              const text = document.body.innerText || '';
              const hasBtn = Array.from(document.querySelectorAll('button')).some((b) =>
                /nyalakan|coba lagi/i.test(b.textContent || '')
              );
              return hasBtn && /offline|mati|tidak aktif|terputus/i.test(text) ? { mode: 'already-offline', hasBtn } : null;
            })()`),
          opts.timeoutMs,
          200,
          'OfficeCode offline fallback UI',
        );
        summary.checks.offlineFallback = fallbackOk;
      } else if (opts.allowStopOfficeCode) {
        await cdp.evalJson(`fetch('/api/officecode/stop', { method: 'POST' })`);
        try {
          const fallbackOk = await waitForCondition(
            async () =>
              cdp.evalJson(`(() => {
                const text = document.body.innerText || '';
                const hasBtn = Array.from(document.querySelectorAll('button')).some((b) =>
                  /nyalakan|coba lagi/i.test(b.textContent || '')
                );
                return hasBtn && /offline|mati|tidak aktif|terputus/i.test(text) ? { mode: 'live-stop', hasBtn } : null;
              })()`),
            opts.timeoutMs,
            250,
            'OfficeCode live-stop offline fallback UI',
          );
          summary.checks.offlineFallback = fallbackOk;
        } finally {
          await cdp.evalJson(`fetch('/api/officecode/start', { method: 'POST' })`).catch(() => undefined);
        }
      } else {
        // Intercept /api/officecode/health via CDP Fetch without disrupting external OfficeCode
        await cdp.send('Fetch.enable', {
          patterns: [{ urlPattern: '*/api/officecode/health*', requestStage: 'Request' }],
        });
        const unsubFetch = cdp.on('Fetch.requestPaused', async (params) => {
          try {
            if (params.request?.url?.includes('/api/officecode/health')) {
              const mockBody = Buffer.from(
                JSON.stringify({
                  ok: true,
                  online: false,
                  url: initialHealth.body.url || 'http://127.0.0.1:8787',
                  port: initialHealth.body.port || 8787,
                  managedPid: null,
                  queuedCount: 0,
                  droppedCount: 0,
                  lastError: 'Simulated ECONNREFUSED via CDP Fetch',
                  lastSuccessAt: null,
                }),
                'utf8',
              ).toString('base64');
              await cdp.send('Fetch.fulfillRequest', {
                requestId: params.requestId,
                responseCode: 200,
                responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
                body: mockBody,
              });
            } else {
              await cdp.send('Fetch.continueRequest', { requestId: params.requestId });
            }
          } catch {
            // ignore on teardown
          }
        });

        try {
          await cdp.evalJson(`(() => {
            const btn = Array.from(document.querySelectorAll('button')).find((b) =>
              /coba lagi|periksa|refresh/i.test(b.textContent || '')
            );
            if (btn) btn.click();
            return Boolean(btn);
          })()`);

          const fallbackOk = await waitForCondition(
            async () =>
              cdp.evalJson(`(() => {
                const text = document.body.innerText || '';
                const hasBtn = Array.from(document.querySelectorAll('button')).some((b) =>
                  /nyalakan|coba lagi/i.test(b.textContent || '')
                );
                return hasBtn && /offline|mati|tidak aktif|terputus/i.test(text) ? { mode: 'cdp-fetch-probe', hasBtn } : null;
              })()`),
            opts.timeoutMs,
            250,
            'OfficeCode CDP offline fallback UI',
          );
          summary.checks.offlineFallback = fallbackOk;
        } finally {
          unsubFetch();
          await cdp.send('Fetch.disable').catch(() => undefined);
          await cdp.evalJson(`fetch('/api/officecode/retry', { method: 'POST' })`).catch(() => undefined);
        }
      }
    }

    // 6. Live SSE agent:status (working -> idle) without page reload
    if (!opts.skipSseCheck) {
      const sseLive = await cdp.evalJson(`!((document.body.innerText || '').includes('Pembaruan otomatis terputus.'))`);
      if (!sseLive) {
        throw new Error('SSE EventSource indicator shows disconnected ("Pembaruan otomatis terputus.")');
      }

      if (opts.dispatchGoal || opts.waitSse) {
        const readAgentStatuses = () =>
          cdp.evalJson(`(() => {
            const out = {};
            for (const id of ${JSON.stringify(CANONICAL_AGENTS)}) {
              const card = document.querySelector(\`[data-agent-id="\${id}"], [data-testid="agent-card-\${id}"]\`);
              if (card) {
                const attrStatus = card.getAttribute('data-status');
                const txt = (card.textContent || '').toLowerCase();
                out[id] = attrStatus || (txt.includes('working') ? 'working' : txt.includes('waiting-approval') ? 'waiting-approval' : 'idle');
              }
            }
            return out;
          })()`);

        if (opts.dispatchGoal) {
          // Fire dispatch asynchronously inside browser context while polling roster transitions
          await cdp.evalJson(`(() => {
            window.__llamreiE2EDispatchResult = null;
            fetch('/api/agent/dispatch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ goal: ${JSON.stringify(opts.dispatchGoal)}, agents: [${JSON.stringify(opts.agent)}] }),
            })
              .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))
              .then((res) => { window.__llamreiE2EDispatchResult = res; })
              .catch((err) => { window.__llamreiE2EDispatchResult = { status: 0, error: String(err) }; });
            return true;
          })()`);
        }

        const observedWorking = await waitForCondition(
          async () => {
            const statuses = await readAgentStatuses();
            const active = Object.entries(statuses).find(([, st]) => st === 'working');
            return active ? { agent: active[0], statuses } : null;
          },
          opts.sseTimeoutMs,
          150,
          'SSE agent:status transition to working',
        );

        const observedIdle = await waitForCondition(
          async () => {
            const statuses = await readAgentStatuses();
            return statuses[observedWorking.agent] === 'idle' ? { agent: observedWorking.agent, statuses } : null;
          },
          opts.sseTimeoutMs,
          150,
          `SSE agent:status transition back to idle for ${observedWorking.agent}`,
        );

        summary.checks.sseLifecycle = {
          mode: opts.dispatchGoal ? 'active-dispatch' : 'external-wait',
          observedWorking,
          observedIdle,
        };
      } else {
        summary.checks.sseLifecycle = { mode: 'connected-no-trigger', sseLive: true };
      }

      const tokenAfter = await cdp.evalJson(`window.__llamreiE2ENoReloadToken`);
      if (tokenAfter !== noReloadToken) {
        throw new Error(`Page reloaded unexpectedly during E2E checks (token mismatch)`);
      }
      summary.checks.noReloadVerified = true;
    }

    if (summary.consoleErrors.length > 0 || summary.pageErrors.length > 0) {
      throw new Error(
        `Browser errors detected: consoleErrors=${JSON.stringify(summary.consoleErrors)}, pageErrors=${JSON.stringify(summary.pageErrors)}`,
      );
    }

    console.log(JSON.stringify({ ok: true, ...summary }, null, 2));
  } finally {
    process.removeListener('SIGINT', onSig);
    process.removeListener('SIGTERM', onSig);
    await cdp.close();
    await browser.cleanup();
  }
}

run().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
  process.exit(1);
});
