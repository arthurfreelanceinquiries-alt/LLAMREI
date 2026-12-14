'use strict';

const vscode = require('vscode');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const CORE_HOST = '127.0.0.1';
const CORE_PORT = 4321;
const CORE_BASE_URL = `http://${CORE_HOST}:${CORE_PORT}`;
const DEFAULT_REPO_DIR = '/home/arthurreezan/Documents/Proyek-AI/LLAMREI';

const LLAMREI_MODULES = [
  { id: 'overview', label: 'Overview', icon: 'dashboard' },
  { id: 'tasks', label: 'Tasks', icon: 'checklist' },
  { id: 'calendar', label: 'Calendar & Alarms', icon: 'calendar' },
  { id: 'memory', label: 'Knowledge', icon: 'book' },
  { id: 'missions', label: 'Missions', icon: 'rocket' },
  { id: 'automations', label: 'Automations', icon: 'zap' },
  { id: 'inbox', label: 'Inbox', icon: 'mail' },
  { id: 'lifeos', label: 'Personal OS', icon: 'heart' },
  { id: 'devices', label: 'Devices', icon: 'device-mobile' },
  { id: 'system', label: 'System', icon: 'settings-gear' },
];

let spawnedCoreChild = null;
let activePanel = null;
let statusBarItem = null;
let healthTimer = null;
let outputChannel = null;

function log(msg) {
  if (outputChannel) {
    outputChannel.appendLine(`[${new Date().toISOString()}] ${msg}`);
  }
}

function checkCoreHealth(timeoutMs = 800) {
  return new Promise((resolve) => {
    const req = http.get(`${CORE_BASE_URL}/api/health`, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          resolve(res.statusCode === 200 && Boolean(parsed && parsed.ok));
        } catch {
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function resolveNodeBinary() {
  const hermesRoot = path.join(os.homedir(), '.hermes', 'tools');
  if (fs.existsSync(hermesRoot)) {
    try {
      const dirs = fs.readdirSync(hermesRoot).filter((d) => d.startsWith('node-')).sort().reverse();
      for (const dir of dirs) {
        const candidate = path.join(hermesRoot, dir, 'bin', 'node');
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch {
      // fall through
    }
  }
  return 'node';
}

function resolveLlamreiRepoDir() {
  const folders = vscode.workspace.workspaceFolders || [];
  for (const folder of folders) {
    const srv = path.join(folder.uri.fsPath, 'server', 'index.ts');
    if (fs.existsSync(srv)) return folder.uri.fsPath;
  }
  return DEFAULT_REPO_DIR;
}

async function ensureCoreRunning() {
  if (await checkCoreHealth()) {
    log(`Attached to already-healthy LLAMREI Core at ${CORE_BASE_URL}`);
    return true;
  }
  if (spawnedCoreChild && !spawnedCoreChild.killed) {
    return await waitForCoreReady(6000);
  }

  const repoDir = resolveLlamreiRepoDir();
  const entry = path.join(repoDir, 'server', 'index.ts');
  if (!fs.existsSync(entry)) {
    log(`LLAMREI Core entry not found at ${entry}`);
    return false;
  }

  const nodeBin = resolveNodeBinary();
  log(`Spawning LLAMREI Core: ${nodeBin} server/index.ts in ${repoDir}`);
  const child = spawn(nodeBin, ['server/index.ts'], {
    cwd: repoDir,
    shell: false,
    windowsHide: true,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      LLAMREI_HOST: CORE_HOST,
      LLAMREI_PORT: String(CORE_PORT),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  spawnedCoreChild = child;
  child.stdout?.on('data', (chunk) => log(String(chunk).trimEnd()));
  child.stderr?.on('data', (chunk) => log(`[stderr] ${String(chunk).trimEnd()}`));
  child.on('exit', (code, signal) => {
    log(`Spawned LLAMREI Core exited (code=${code}, signal=${signal})`);
    if (spawnedCoreChild === child) {
      spawnedCoreChild = null;
    }
  });

  return await waitForCoreReady(8000);
}

async function waitForCoreReady(maxMs) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    if (await checkCoreHealth(500)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function openSafeExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      log(`Blocked unsafe external URL scheme: ${parsed.protocol}`);
      return;
    }
    await vscode.env.openExternal(vscode.Uri.parse(parsed.toString()));
  } catch (err) {
    log(`Invalid external URL: ${String(err)}`);
  }
}

function buildWebviewHtml(webview, targetUrl) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const escapedUrl = targetUrl.replace(/"/g, '&quot;');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${CORE_BASE_URL} http://localhost:${CORE_PORT}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LLAMREI Hub</title>
  <style nonce="${nonce}">
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #09090b;
      color: #f4f4f5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    iframe {
      border: 0;
      width: 100%;
      height: 100%;
      display: block;
    }
  </style>
</head>
<body>
  <iframe id="llamrei-frame" src="${escapedUrl}" allow="clipboard-read; clipboard-write"></iframe>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    window.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'llamrei:openExternal' && typeof ev.data.url === 'string') {
        vscode.postMessage({ type: 'openExternal', url: ev.data.url });
      }
    });
  </script>
</body>
</html>`;
}

async function openLlamreiTab(context, tabId = 'overview') {
  const healthy = await ensureCoreRunning();
  if (!healthy) {
    vscode.window.showWarningMessage(
      `LLAMREI Core (${CORE_BASE_URL}) is offline. Run "LLAMREI: Start / Reconnect Core" or check Output -> LLAMREI Hub.`,
    );
  }

  const safeTab = encodeURIComponent(tabId || 'overview');
  const targetUrl = `${CORE_BASE_URL}/?tab=${safeTab}`;

  if (activePanel) {
    activePanel.reveal(vscode.ViewColumn.Active);
    activePanel.webview.html = buildWebviewHtml(activePanel.webview, targetUrl);
    return;
  }

  activePanel = vscode.window.createWebviewPanel(
    'llamreiHub.panel',
    'LLAMREI Hub',
    vscode.ViewColumn.Active,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      portMapping: [{ webviewPort: CORE_PORT, extensionHostPort: CORE_PORT }],
    },
  );

  activePanel.webview.html = buildWebviewHtml(activePanel.webview, targetUrl);
  activePanel.webview.onDidReceiveMessage(
    async (msg) => {
      if (msg && msg.type === 'openExternal' && typeof msg.url === 'string') {
        await openSafeExternalUrl(msg.url);
      }
    },
    undefined,
    context.subscriptions,
  );

  activePanel.onDidDispose(
    () => {
      activePanel = null;
    },
    undefined,
    context.subscriptions,
  );
}

class LlamreiModuleTreeProvider {
  getTreeItem(element) {
    const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
    item.iconPath = new vscode.ThemeIcon(element.icon);
    item.command = {
      command: 'llamreiWorkbench.openModule',
      title: `Open ${element.label}`,
      arguments: [element.id],
    };
    item.tooltip = `Open LLAMREI ${element.label} (${CORE_BASE_URL}/?tab=${element.id})`;
    return item;
  }

  getChildren() {
    return LLAMREI_MODULES;
  }
}

async function updateStatusBar() {
  if (!statusBarItem) return;
  const ok = await checkCoreHealth(700);
  if (ok) {
    statusBarItem.text = '$(rocket) LLAMREI: Online';
    statusBarItem.tooltip = `LLAMREI Core healthy at ${CORE_BASE_URL} (click to open)`;
  } else {
    statusBarItem.text = '$(warning) LLAMREI: Offline';
    statusBarItem.tooltip = `LLAMREI Core offline at ${CORE_BASE_URL} (click to start/open)`;
  }
}

function activate(context) {
  outputChannel = vscode.window.createOutputChannel('LLAMREI Hub');
  context.subscriptions.push(outputChannel);
  log('LLAMREI Hub extension activated');

  const treeProvider = new LlamreiModuleTreeProvider();
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('llamreiHub.modules', treeProvider),
  );

  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBarItem.command = 'llamreiWorkbench.open';
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);

  context.subscriptions.push(
    vscode.commands.registerCommand('llamreiWorkbench.open', () => openLlamreiTab(context, 'overview')),
    vscode.commands.registerCommand('llamreiWorkbench.openModule', (tabId) =>
      openLlamreiTab(context, typeof tabId === 'string' ? tabId : 'overview'),
    ),
    vscode.commands.registerCommand('llamreiWorkbench.openExternal', () =>
      openSafeExternalUrl(CORE_BASE_URL),
    ),
    vscode.commands.registerCommand('llamreiWorkbench.restartCore', async () => {
      const ok = await ensureCoreRunning();
      await updateStatusBar();
      vscode.window.showInformationMessage(
        ok ? `LLAMREI Core connected at ${CORE_BASE_URL}` : `LLAMREI Core failed to start at ${CORE_BASE_URL}`,
      );
    }),
  );

  void updateStatusBar();
  healthTimer = setInterval(() => {
    void updateStatusBar();
  }, 10_000);
  context.subscriptions.push({
    dispose: () => {
      if (healthTimer) {
        clearInterval(healthTimer);
        healthTimer = null;
      }
    },
  });
}

function deactivate() {
  if (healthTimer) {
    clearInterval(healthTimer);
    healthTimer = null;
  }
  if (spawnedCoreChild && !spawnedCoreChild.killed) {
    log('Stopping LLAMREI Core child spawned by this extension');
    try {
      spawnedCoreChild.kill('SIGTERM');
    } catch {
      // ignore
    }
    spawnedCoreChild = null;
  }
}

module.exports = {
  activate,
  deactivate,
};
