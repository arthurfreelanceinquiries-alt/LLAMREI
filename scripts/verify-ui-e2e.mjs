#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const ALL_TABS = [
  'morning',
  'studio',
  'clickup',
  'calendar',
  'knowledge',
  'research',
  'automation',
  'inbox',
  'watags',
  'scheduler',
  'crm',
  'journal',
  'academic',
  'finance',
  'goals',
  'phonehub',
  'integrations',
  'system',
];

const AUDIT_TABS_CONTRAST = ALL_TABS;

function parseArgs(argv) {
  const opts = {
    url: process.env.LLAMREI_URL || 'http://127.0.0.1:4321',
    brave: process.env.BRAVE_BIN || '/usr/bin/brave-browser',
    timeoutMs: 30_000,
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--url') opts.url = argv[++i] ?? opts.url;
    else if (argv[i] === '--brave') opts.brave = argv[++i] ?? opts.brave;
    else if (argv[i] === '--timeout-ms') opts.timeoutMs = Number(argv[++i] ?? opts.timeoutMs);
  }
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') return srv.close(() => reject(new Error('No port')));
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForCondition(fn, timeoutMs, intervalMs = 150, desc = 'condition') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${desc}`);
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
      const timer = setTimeout(() => reject(new Error('CDP open timeout')), this.timeoutMs);
      this.#ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      this.#ws.addEventListener('error', (ev) => {
        clearTimeout(timer);
        reject(new Error(`CDP error: ${ev.message || 'failed'}`));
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
        if (msg.error) entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message}`));
        else entry.resolve(msg.result ?? {});
        return;
      }
      if (msg.method) {
        const set = this.#listeners.get(msg.method);
        if (set) for (const cb of set) cb(msg.params ?? {});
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
        reject(new Error(`CDP ${method} timeout`));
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
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Runtime error');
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

async function launchHeadlessBrave(bravePath, timeoutMs) {
  const debugPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-ui-e2e-'));
  const child = spawn(
    bravePath,
    [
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
    ],
    { detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );

  const cleanup = async () => {
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {}
      await sleep(250);
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    }
    child.unref();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  };

  try {
    const target = await waitForCondition(
      async () => {
        try {
          const res = await fetch(`http://127.0.0.1:${debugPort}/json`);
          if (!res.ok) return null;
          const list = await res.json();
          return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) ?? null;
        } catch {
          return null;
        }
      },
      timeoutMs,
      150,
      'Brave CDP endpoint',
    );
    return { wsUrl: target.webSocketDebuggerUrl, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

async function setViewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 768,
  });
  await sleep(120);
}

async function switchTabAndMeasure(cdp, tabId, timeoutMs = 10_000) {
  const result = await cdp.evalJson(`(async () => {
    const btn = document.querySelector('[data-tab="' + ${JSON.stringify(tabId)} + '"]');
    if (!btn) return { found: false };
    const t0 = performance.now();
    btn.click();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { found: true, clickToRafMs: Math.round((performance.now() - t0) * 100) / 100 };
  })()`);
  if (!result?.found) {
    throw new Error(`Sidebar button [data-tab="${tabId}"] not found`);
  }

  await waitForCondition(
    async () =>
      cdp.evalJson(`(() => {
        const main = document.querySelector('#workspace-main');
        if (!main) return null;
        const txt = main.innerText || '';
        if (txt.includes('Memuat bagian ruang kerja')) return null;
        if (txt.includes('Bagian ruang kerja belum dapat dimuat')) {
          return { errorBoundary: true, txt: txt.slice(0, 200) };
        }
        return { ready: txt.trim().length > 0 };
      })()`),
    timeoutMs,
    50,
    `tab ${tabId} load`,
  ).then((res) => {
    if (res.errorBoundary) throw new Error(`ErrorBoundary triggered on tab ${tabId}: ${res.txt}`);
  });

  return result.clickToRafMs;
}

async function auditContrastInCurrentView(cdp, mode = 'workspace') {
  return await cdp.evalJson(`(() => {
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = 1;
    colorCanvas.height = 1;
    const colorCtx = colorCanvas.getContext('2d', { willReadFrequently: true });

    function parseCssColor(str) {
      if (!str || str === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
      const m = str.match(/rgba?\\(\\s*(\\d+(?:\\.\\d+)?)[,\\s]+(\\d+(?:\\.\\d+)?)[,\\s]+(\\d+(?:\\.\\d+)?)(?:[,\\/\\s]+(\\d+(?:\\.\\d+)?))?\\s*\\)/i);
      if (m) {
        return {
          r: Number(m[1]),
          g: Number(m[2]),
          b: Number(m[3]),
          a: m[4] === undefined ? 1 : Number(m[4]),
        };
      }
      if (!colorCtx) return null;
      try {
        colorCtx.clearRect(0, 0, 1, 1);
        colorCtx.fillStyle = 'rgba(0, 0, 0, 0)';
        colorCtx.fillStyle = str;
        colorCtx.fillRect(0, 0, 1, 1);
        const [r, g, b, aByte] = colorCtx.getImageData(0, 0, 1, 1).data;
        return { r, g, b, a: aByte / 255 };
      } catch {
        return null;
      }
    }
    function blendOver(fg, bg) {
      const a = fg.a;
      return {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a),
        a: 1,
      };
    }
    function luminance(c) {
      const toLin = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * toLin(c.r) + 0.7152 * toLin(c.g) + 0.0722 * toLin(c.b);
    }
    function contrast(c1, c2) {
      const l1 = luminance(c1);
      const l2 = luminance(c2);
      const hi = Math.max(l1, l2);
      const lo = Math.min(l1, l2);
      return (hi + 0.05) / (lo + 0.05);
    }
    function resolveEffectiveBg(el) {
      const chain = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseCssColor(getComputedStyle(cur).backgroundColor);
        if (bg && bg.a > 0) chain.push(bg);
        cur = cur.parentElement;
      }
      const rootTheme = document.documentElement.getAttribute('data-theme') || 'obsidian';
      let acc = rootTheme === 'light' ? { r: 245, g: 246, b: 249, a: 1 } : { r: 9, g: 9, b: 11, a: 1 };
      for (let i = chain.length - 1; i >= 0; i--) {
        acc = blendOver(chain[i], acc);
      }
      return acc;
    }

    const violations = [];
    let minRatio = 99;
    let checked = 0;

    const tags = ['div', 'li', 'td', 'th', 'dt', 'dd', 'summary', 'time', 'strong', 'code', 'pre', 'p', 'h1', 'h2', 'h3', 'h4', 'label', 'span', 'button', 'a', 'kbd', 'small', 'caption', 'figcaption', 'b', 'i', 'em', 'blockquote'];
    const roots = ${JSON.stringify(mode)} === 'media_dialog'
      ? ['dialog[open][aria-label="Kontrol Suara, Visi & Sandbox"]']
      : ['#workspace-main', 'header.workspace-topbar', '.workspace-sidebar', '.workspace-copilot'];
    const selector = roots.flatMap((root) => tags.map((tag) => root + ' ' + tag)).join(', ');
    const candidates = Array.from(document.querySelectorAll(selector));
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (el.classList.contains('sr-only') || (rect.width <= 2 && rect.height <= 2)) continue;
      // Only check elements that own direct non-empty text
      const directText = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent || '')
        .join('')
        .trim();
      if (!directText || directText.length < 2) continue;
      const st = getComputedStyle(el);
      if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) < 0.2) continue;
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') continue;
      const fg = parseCssColor(st.color);
      if (!fg) continue;
      const bg = resolveEffectiveBg(el);
      const ratio = contrast(blendOver(fg, bg), bg);
      checked += 1;
      if (ratio < minRatio) minRatio = ratio;
      const fontSize = parseFloat(st.fontSize) || 12;
      const isBold = (parseInt(st.fontWeight, 10) || 400) >= 700;
      const threshold = fontSize >= 24 || (isBold && fontSize >= 18.66) ? 3.0 : 4.5;
      if (ratio < threshold) {
        violations.push({
          tag: el.tagName.toLowerCase(),
          text: directText.slice(0, 40),
          ratio: Math.round(ratio * 100) / 100,
          threshold,
          color: st.color,
          bg: \`rgb(\${Math.round(bg.r)},\${Math.round(bg.g)},\${Math.round(bg.b)})\`,
        });
      }
    }
    return { checked, minRatio: Math.round(minRatio * 100) / 100, violations: violations.slice(0, 12) };
  })()`);
}

async function applyTheme(cdp, themeName) {
  await cdp.evalJson(`(() => {
    const alert = document.querySelector('dialog[open][role="alertdialog"]');
    if (alert) {
      const dismissBtn = Array.from(alert.querySelectorAll('button')).find((b) => /^Hentikan alarm$/i.test((b.textContent || '').trim()));
      if (dismissBtn) dismissBtn.click();
    }
    const btn = document.querySelector('button[aria-label="Pengaturan"]');
    if (!btn) throw new Error('Settings button not found');
    btn.click();
    return true;
  })()`);
  const regexSource = themeName === 'light' ? 'cahaya' : 'obsidian intelligence';
  await waitForCondition(
    async () =>
      cdp.evalJson(`(() => {
        const dlg = document.querySelector('dialog[open][aria-label="Pengaturan"]');
        if (!dlg) return false;
        const buttons = Array.from(dlg.querySelectorAll('button'));
        const match = buttons.find((b) => new RegExp(${JSON.stringify(regexSource)}, 'i').test(b.textContent || ''));
        if (!match || match.disabled) return false;
        match.click();
        return true;
      })()`),
    10_000,
    100,
    `theme option ${themeName}`,
  );
  await waitForCondition(
    async () =>
      cdp.evalJson(`(() => {
        const dlg = document.querySelector('dialog[open][aria-label="Pengaturan"]');
        if (!dlg) return false;
        const buttons = Array.from(dlg.querySelectorAll('button'));
        const match = buttons.find((b) => new RegExp(${JSON.stringify(regexSource)}, 'i').test(b.textContent || ''));
        if (!match || match.getAttribute('aria-pressed') !== 'true') return false;
        const submit = dlg.querySelector('form button[type="submit"]');
        if (!submit || submit.disabled) return false;
        submit.click();
        return true;
      })()`),
    10_000,
    100,
    `theme save ${themeName}`,
  );
  await waitForCondition(
    async () => cdp.evalJson(`document.documentElement.getAttribute('data-theme') === ${JSON.stringify(themeName)}`),
    10_000,
    100,
    `data-theme=${themeName}`,
  );
  await waitForCondition(
    async () =>
      cdp.evalJson(`(() => {
        const closeBtn = document.querySelector('button[aria-label="Tutup pengaturan"]');
        if (!closeBtn || closeBtn.disabled) return false;
        closeBtn.click();
        return true;
      })()`),
    10_000,
    100,
    `settings close click for ${themeName}`,
  );
  await waitForCondition(
    async () => cdp.evalJson(`!document.querySelector('dialog[open][aria-label="Pengaturan"]')`),
    10_000,
    50,
    `settings dialog closed for ${themeName}`,
  );
  await sleep(100);
}

async function run() {
  const opts = parseArgs(process.argv.slice(2));
  const browser = await launchHeadlessBrave(opts.brave, opts.timeoutMs);
  const cdp = new CdpClient(browser.wsUrl, opts.timeoutMs);
  const consoleErrors = [];
  const pageErrors = [];

  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.bringToFront').catch(() => undefined);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
    cdp.on('Runtime.consoleAPICalled', (ev) => {
      if (ev.type === 'error') {
        consoleErrors.push(ev.args?.map((a) => a.value ?? a.description ?? '').join(' ') || 'console.error');
      }
    });
    cdp.on('Runtime.exceptionThrown', (ev) => {
      const d = ev.exceptionDetails;
      const topFrame = d?.stackTrace?.callFrames?.[0];
      pageErrors.push({
        message: d?.exception?.description || d?.text || 'exceptionThrown',
        url: d?.url || topFrame?.url || null,
        line: topFrame?.lineNumber ?? d?.lineNumber ?? null,
      });
    });

    await setViewport(cdp, 1440, 900);

    // 1. Cold Dashboard Load (< 2000ms target)
    const tLoad0 = performance.now();
    await cdp.send('Page.navigate', { url: opts.url });
    await waitForCondition(
      async () =>
        cdp.evalJson(`(() => {
          const main = document.querySelector('#workspace-main');
          const nav = document.querySelector('[data-tab="morning"]');
          return Boolean(main && nav && (main.innerText || '').trim().length > 20);
        })()`),
      opts.timeoutMs,
      50,
      'cold dashboard load',
    );
    const coldLoadMs = Math.round((performance.now() - tLoad0) * 100) / 100;
    const navTiming = await cdp.evalJson(`(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      return nav ? { domInteractiveMs: Math.round(nav.domInteractive), loadEventEndMs: Math.round(nav.loadEventEnd) } : null;
    })()`);

    // Dismiss any startup ringing alarm dialog so top-bar focus tests measure unblocked workspace state
    await cdp.evalJson(`(() => {
      const alert = document.querySelector('dialog[open][role="alertdialog"]');
      if (!alert) return false;
      const btn = Array.from(alert.querySelectorAll('button')).find((b) => /^Hentikan alarm$/i.test((b.textContent || '').trim()));
      if (btn) btn.click();
      return Boolean(btn);
    })()`);
    await waitForCondition(
      async () => cdp.evalJson(`!document.querySelector('dialog[open][role="alertdialog"]')`),
      5_000,
      50,
      'clear startup alertdialog',
    );

    // 2. Command Palette latency + Escape focus return (< 100ms target)
    const paletteCheck = await cdp.evalJson(`(async () => {
      const trigger = document.querySelector('.workspace-search');
      if (!trigger) throw new Error('Search trigger missing');
      trigger.focus();
      const beforeTag = document.activeElement?.tagName + '.' + (document.activeElement?.className || '');
      const t0 = performance.now();
      trigger.click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const openDialog = document.querySelector('dialog[open]:not([role="alertdialog"])');
      const openMs = Math.round((performance.now() - t0) * 100) / 100;
      const activeInside = openDialog ? openDialog.contains(document.activeElement) : false;
      const activeTag = document.activeElement?.tagName + '#' + (document.activeElement?.id || '');
      return { opened: Boolean(openDialog), openMs, activeInside, activeTag, beforeTag };
    })()`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(100);
    const paletteFocusRestored = await cdp.evalJson(`(() => {
      const openDialog = document.querySelector('dialog[open]:not([role="alertdialog"])');
      const activeIsTrigger = document.activeElement?.classList?.contains('workspace-search') ?? false;
      const afterTag = document.activeElement?.tagName + '.' + (document.activeElement?.className || '');
      return { closed: !openDialog, activeIsTrigger, afterTag };
    })()`);

    // 3. Visit all 18 tabs (first pass preloads lazy chunks, second pass measures warm navigation latency)
    const initialTabTimes = {};
    for (const tabId of ALL_TABS) {
      initialTabTimes[tabId] = await switchTabAndMeasure(cdp, tabId, opts.timeoutMs);
    }
    const warmTabTimes = {};
    for (const tabId of ALL_TABS) {
      warmTabTimes[tabId] = await switchTabAndMeasure(cdp, tabId, opts.timeoutMs);
    }

    // Dismiss any alarm that became due while touring tabs before opening MediaControlsDialog
    await cdp.evalJson(`(() => {
      const alert = document.querySelector('dialog[open][role="alertdialog"]');
      if (!alert) return false;
      const btn = Array.from(alert.querySelectorAll('button')).find((b) => /^Hentikan alarm$/i.test((b.textContent || '').trim()));
      if (btn) btn.click();
      return Boolean(btn);
    })()`);

    // 4. Media Controls Dialog check (all 4 capabilities default OFF)
    await cdp.evalJson(`(() => {
      const btn = document.querySelector('button[aria-label*="Kontrol Suara" i], button[aria-label*="kontrol media" i]');
      if (!btn) throw new Error('Media controls trigger missing');
      btn.click();
      return true;
    })()`);
    const mediaState = await waitForCondition(
      async () =>
        cdp.evalJson(`(() => {
          const dlg = document.querySelector('dialog[open][aria-label="Kontrol Suara, Visi & Sandbox"]');
          if (!dlg) return null;
          const txt = dlg.innerText || '';
          if (!txt.includes('Mikrofon') || !txt.includes('Berbagi Layar')) return null;
          const checkedBoxes = Array.from(dlg.querySelectorAll('input[type="checkbox"]:checked'));
          return { opened: true, optedInCount: checkedBoxes.length };
        })()`),
      10_000,
      100,
      'MediaControlsDialog render',
    );
    await cdp.evalJson(`(() => {
      const closeBtn = document.querySelector('button[aria-label="Tutup kontrol media"]');
      if (closeBtn) closeBtn.click();
      return true;
    })()`);
    await sleep(100);

    // 4b. Interactive Phase 08 Voice Opt-In, Revocation Focus Retention, TTS Interruption & Fetch Fault Alert Check
    const phase08Interactive = await cdp.evalJson(`(async () => {
      const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
      const cancelCalls = [];
      const speakCalls = [];
      let activeRecognition = null;

      class MockSpeechRecognition {
        constructor() {
          this.continuous = false;
          this.interimResults = false;
          this.lang = 'id-ID';
          this.onresult = null;
          this.onerror = null;
          this.onend = null;
        }
        start() {
          activeRecognition = this;
        }
        stop() {
          if (activeRecognition === this) activeRecognition = null;
          this.onend?.();
        }
      }

      const prevSR = window.SpeechRecognition;
      const prevWebkitSR = window.webkitSpeechRecognition;
      const prevSynth = window.speechSynthesis;
      const prevUtter = window.SpeechSynthesisUtterance;
      const prevFetch = window.fetch.bind(window);

      window.SpeechRecognition = MockSpeechRecognition;
      window.webkitSpeechRecognition = MockSpeechRecognition;
      window.SpeechSynthesisUtterance = function (txt) {
        this.text = txt;
        this.lang = 'id-ID';
        this.rate = 1;
        this.onend = null;
        this.onerror = null;
      };
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          speaking: false,
          speak(utter) {
            speakCalls.push(utter.text);
            this.speaking = true;
          },
          cancel() {
            cancelCalls.push(Date.now());
            this.speaking = false;
          },
        },
      });

      try {
        // Ensure RightLlamreiDrawer is open
        const jarvisBtn = document.querySelector('button[aria-label="JARVIS"]');
        if (jarvisBtn && jarvisBtn.getAttribute('aria-pressed') === 'false') {
          jarvisBtn.click();
          await sleepMs(120);
        }

        // Default-deny check: clicking Dikte pesan before opt-in must NOT start listening
        const micBtnBefore = document.querySelector('button[aria-label="Dikte pesan"], button[aria-label="Hentikan dikte"]');
        if (micBtnBefore) {
          micBtnBefore.click();
          await sleepMs(80);
        }
        const deniedPressed = micBtnBefore?.getAttribute('aria-pressed');

        // Open MediaControlsDialog and opt-in microphone
        const mediaTrigger = document.querySelector('button[aria-label*="Kontrol Suara" i], button[aria-label*="kontrol media" i]');
        mediaTrigger?.click();
        await sleepMs(200);
        const dlg1 = document.querySelector('dialog[open][aria-label="Kontrol Suara, Visi & Sandbox"]');
        const micToggle1 = dlg1?.querySelector('input[type="checkbox"]');
        if (!micToggle1) throw new Error('Microphone opt-in checkbox missing');
        micToggle1.click();
        await sleepMs(200);
        dlg1.querySelector('button[aria-label="Tutup kontrol media"]')?.click();
        await sleepMs(120);

        // Start listening now that microphone is opted-in
        const micBtnAfter = document.querySelector('button[aria-label="Dikte pesan"]');
        if (!micBtnAfter || micBtnAfter.disabled) throw new Error('Mic button stayed disabled after SpeechRecognition + opt-in');
        micBtnAfter.click();
        await sleepMs(80);
        const listeningStarted = document.querySelector('button[aria-label="Hentikan dikte"]')?.getAttribute('aria-pressed') === 'true';

        // Revoke mic inside MediaControlsDialog and verify listening stops WITHOUT stealing dialog focus
        document.querySelector('button[aria-label*="Kontrol Suara" i], button[aria-label*="kontrol media" i]')?.click();
        await sleepMs(200);
        const dlg2 = document.querySelector('dialog[open][aria-label="Kontrol Suara, Visi & Sandbox"]');
        const micToggle2 = dlg2?.querySelector('input[type="checkbox"]');
        micToggle2?.focus();
        micToggle2?.click();
        await sleepMs(250);
        const focusStayedInDialog = Boolean(document.activeElement?.closest('dialog[open]'));
        const stoppedAfterRevoke = document.querySelector('button[aria-label="Dikte pesan"]')?.getAttribute('aria-pressed') === 'false';
        const revocationNoteShown = (document.body.innerText || '').includes('Izin mikrofon dicabut');
        dlg2?.querySelector('button[aria-label="Tutup kontrol media"]')?.click();
        await sleepMs(120);

        // Mock /api/agent/prompt/stream (NDJSON complete frame) + /api/academic/courses (400 fault)
        window.fetch = async (input, init) => {
          const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
          if (url.includes('/api/agent/prompt/stream')) {
            const now = new Date().toISOString();
            const frame = {
              type: 'complete',
              result: {
                userMessage: { id: 'e2e_u1', role: 'user', content: 'halo', created_at: now },
                assistantMessage: { id: 'e2e_a1', role: 'assistant', content: 'Siap, suara asisten sedang berbicara sekarang.', created_at: now },
                approvalCard: null,
                providerUsed: 'local',
                attempts: [],
                usage: null,
              },
            };
            return new Response(JSON.stringify(frame) + '\\n', {
              status: 200,
              headers: { 'Content-Type': 'application/x-ndjson' },
            });
          }
          if (url.includes('/api/academic/courses') && (init?.method || '').toUpperCase() === 'POST') {
            return new Response(JSON.stringify({ error: 'Simulasi error HTTP 400 SKS' }), {
              status: 400,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return prevFetch(input, init);
        };

        // TTS barge-in: enable Bacakan balasan, send mocked prompt so TTS starts speaking, then type in composer
        const ttsToggle = document.querySelector('button[aria-label="Bacakan balasan"]');
        if (ttsToggle && ttsToggle.getAttribute('aria-pressed') === 'false') {
          ttsToggle.click();
          await sleepMs(60);
        }
        const composer = document.querySelector('textarea[aria-label="Pesan ke asisten"]');
        const taSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        if (composer && taSetter) {
          taSetter.call(composer, 'halo');
          composer.dispatchEvent(new Event('input', { bubbles: true }));
          await sleepMs(50);
          const form = composer.closest('form');
          form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          await sleepMs(250);
        }
        const ttsStartedSpeaking = speakCalls.length >= 1 && (document.body.innerText || '').includes('Berbicara');
        const cancelBeforeType = cancelCalls.length;
        if (composer && taSetter) {
          taSetter.call(composer, 'Interupsi mengetik');
          composer.dispatchEvent(new Event('input', { bubbles: true }));
          await sleepMs(80);
          taSetter.call(composer, '');
          composer.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const cancelTriggeredOnType = cancelCalls.length > cancelBeforeType;
        if (ttsToggle && ttsToggle.getAttribute('aria-pressed') === 'true') {
          ttsToggle.click();
        }

        // Fault-injected API error banner check on Academic -> Courses sub-tab
        document.querySelector('[data-tab="academic"]')?.click();
        await sleepMs(250);
        const coursesTabBtn = Array.from(document.querySelectorAll('#workspace-main button')).find((b) =>
          (b.textContent || '').includes('Mata Kuliah & Nilai'),
        );
        coursesTabBtn?.click();
        await sleepMs(120);
        const courseForm = Array.from(document.querySelectorAll('form')).find((f) => (f.textContent || '').includes('Tambah Mata Kuliah'));
        if (courseForm) {
          const inputs = courseForm.querySelectorAll('input');
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          if (inputs[0]) { setter?.call(inputs[0], 'TST99'); inputs[0].dispatchEvent(new Event('input', { bubbles: true })); }
          if (inputs[1]) { setter?.call(inputs[1], 'Uji Error'); inputs[1].dispatchEvent(new Event('input', { bubbles: true })); }
          courseForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
          await sleepMs(250);
        }
        const faultAlertText = document.querySelector('#workspace-main [role="alert"]')?.textContent || '';

        return {
          deniedBeforeOptIn: deniedPressed === 'false',
          listeningStarted,
          stoppedAfterRevoke,
          focusStayedInDialog,
          revocationNoteShown,
          ttsStartedSpeaking,
          cancelTriggeredOnType,
          ttsToggleFound: Boolean(ttsToggle),
          faultAlertRendered: faultAlertText.includes('Simulasi error HTTP 400 SKS'),
        };
      } finally {
        window.fetch = prevFetch;
        if (prevSR === undefined) delete window.SpeechRecognition;
        else window.SpeechRecognition = prevSR;
        if (prevWebkitSR === undefined) delete window.webkitSpeechRecognition;
        else window.webkitSpeechRecognition = prevWebkitSR;
        if (prevSynth) {
          Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: prevSynth });
        }
        if (prevUtter) window.SpeechSynthesisUtterance = prevUtter;
      }
    })()`);

    // 5. Responsive overflow checks across ALL 18 tabs at 1440x900, 768x1024, 360x800
    const responsiveResults = [];
    for (const vp of [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'mobile', width: 360, height: 800 },
    ]) {
      await setViewport(cdp, vp.width, vp.height);
      for (const tabId of ALL_TABS) {
        if (vp.width >= 1024) {
          await switchTabAndMeasure(cdp, tabId, opts.timeoutMs);
        } else {
          // Open mobile navigation drawer to navigate on < 1024px
          await cdp.evalJson(`(() => {
            const navBtn = document.querySelector('button[aria-label="Navigasi"]');
            if (navBtn) navBtn.click();
            return true;
          })()`);
          await waitForCondition(
            async () => cdp.evalJson(`Boolean(document.querySelector('[data-tab="' + ${JSON.stringify(tabId)} + '"]'))`),
            5_000,
            50,
            `mobile nav tab ${tabId}`,
          );
          await switchTabAndMeasure(cdp, tabId, opts.timeoutMs);
        }
        const overflow = await cdp.evalJson(`({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        })`);
        responsiveResults.push({ viewport: vp.name, tab: tabId, ...overflow });
      }
    }

    // 6. WCAG 2.2 AA contrast audit in Obsidian + Light themes on Desktop (including open Drawer & MediaControlsDialog)
    await setViewport(cdp, 1440, 900);
    await cdp.evalJson(`(() => {
      const jarvisBtn = document.querySelector('button[aria-label="JARVIS"]');
      if (jarvisBtn && jarvisBtn.getAttribute('aria-pressed') === 'false') jarvisBtn.click();
      return true;
    })()`);
    await sleep(100);
    const contrastReport = {};
    let journalCsvExportLinkPresent = false;
    for (const theme of ['obsidian', 'light']) {
      const currentTheme = await cdp.evalJson(`document.documentElement.getAttribute('data-theme') || 'obsidian'`);
      if (currentTheme !== theme) {
        await applyTheme(cdp, theme);
      }
      const perTab = {};
      for (const tabId of AUDIT_TABS_CONTRAST) {
        await switchTabAndMeasure(cdp, tabId, opts.timeoutMs);
        await waitForCondition(
          async () =>
            cdp.evalJson(`(() => {
              const statuses = Array.from(document.querySelectorAll('#workspace-main [role="status"]'));
              return !statuses.some((el) => /^(Memuat percakapan|Memuat misi dan aturan|Mencari catatan)/.test((el.textContent || '').trim()));
            })()`),
          5_000,
          40,
          `tab ${tabId} async content settle`,
        );
        if (theme === 'obsidian' && tabId === 'journal') {
          journalCsvExportLinkPresent = await cdp.evalJson(`Boolean(document.querySelector('a[href="/api/journal/export/csv"]'))`);
        }
        perTab[tabId] = await auditContrastInCurrentView(cdp);
      }
      // Also audit open MediaControlsDialog in this theme
      await cdp.evalJson(`(() => {
        document.querySelector('button[aria-label*="Kontrol Suara" i], button[aria-label*="kontrol media" i]')?.click();
        return true;
      })()`);
      await waitForCondition(
        async () => cdp.evalJson(`(() => {
          const dlg = document.querySelector('dialog[open][aria-label="Kontrol Suara, Visi & Sandbox"]');
          if (!dlg) return false;
          const txt = dlg.innerText || '';
          return !txt.includes('Memuat izin') && txt.includes('Mikrofon') && txt.includes('Telemetri Suara');
        })()`),
        5_000,
        50,
        `MediaControlsDialog ${theme} contrast`,
      );
      perTab.media_dialog = await auditContrastInCurrentView(cdp, 'media_dialog');
      await cdp.evalJson(`(() => {
        document.querySelector('button[aria-label="Tutup kontrol media"]')?.click();
        return true;
      })()`);
      await sleep(80);
      contrastReport[theme] = perTab;
    }
    const endTheme = await cdp.evalJson(`document.documentElement.getAttribute('data-theme') || 'obsidian'`);
    if (endTheme !== 'obsidian') {
      await applyTheme(cdp, 'obsidian');
    }

    const overflowFailures = responsiveResults.filter((r) => r.overflowPx > 1);
    const warmValues = Object.values(warmTabTimes).sort((a, b) => a - b);
    const medianWarmMs = warmValues[Math.floor(warmValues.length / 2)] ?? 0;
    const maxWarmMs = warmValues[warmValues.length - 1] ?? 0;

    const allViolations = [];
    for (const [theme, tabs] of Object.entries(contrastReport)) {
      for (const [tabId, stats] of Object.entries(tabs)) {
        if (stats.checked === 0) {
          allViolations.push({ theme, tabId, count: 1, sample: [{ tag: 'root', text: 'No visible text nodes audited', ratio: 0, threshold: 4.5 }] });
        } else if (stats.violations.length > 0) {
          allViolations.push({ theme, tabId, count: stats.violations.length, sample: stats.violations.slice(0, 3) });
        }
      }
    }

    const phase08Ok =
      phase08Interactive.deniedBeforeOptIn &&
      phase08Interactive.listeningStarted &&
      phase08Interactive.stoppedAfterRevoke &&
      phase08Interactive.focusStayedInDialog &&
      phase08Interactive.revocationNoteShown &&
      phase08Interactive.ttsStartedSpeaking &&
      phase08Interactive.cancelTriggeredOnType &&
      phase08Interactive.faultAlertRendered;

    const passed =
      consoleErrors.length === 0 &&
      pageErrors.length === 0 &&
      overflowFailures.length === 0 &&
      allViolations.length === 0 &&
      journalCsvExportLinkPresent &&
      phase08Ok;

    console.log(
      JSON.stringify(
        {
          ok: passed,
          coldLoadMs,
          navTiming,
          paletteCheck,
          paletteFocusRestored,
          mediaState,
          phase08Interactive,
          journalCsvExportLinkPresent,
          tabsVisitedCount: ALL_TABS.length,
          responsiveChecksCount: responsiveResults.length,
          contrastTabsCount: AUDIT_TABS_CONTRAST.length,
          medianWarmNavMs: medianWarmMs,
          maxWarmNavMs: maxWarmMs,
          initialTabTimes,
          warmTabTimes,
          responsiveOverflowCount: overflowFailures.length,
          responsiveFailures: overflowFailures,
          contrastSummary: Object.fromEntries(
            Object.entries(contrastReport).map(([theme, tabs]) => [
              theme,
              Object.fromEntries(Object.entries(tabs).map(([t, s]) => [t, { checked: s.checked, minRatio: s.minRatio, violations: s.violations.length }])),
            ]),
          ),
          contrastViolations: allViolations,
          consoleErrors,
          pageErrors,
        },
        null,
        2,
      ),
    );

    if (!passed) {
      process.exitCode = 1;
    }
  } finally {
    await cdp.close();
    await browser.cleanup();
  }
}

run().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
  process.exit(1);
});
