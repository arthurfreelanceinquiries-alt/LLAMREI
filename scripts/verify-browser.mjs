import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { chromium } from 'playwright';
import { startProductionFixture } from './production-fixture.mjs';

const taskTitle = 'Tinjau tugas sintetis';
const threadTitle = 'Percakapan sintetis';
const threadMessage = 'Isi pesan untuk pengujian browser.';
const documentText = 'Teks DOCX sintetis untuk pratinjau lokal.';
const viewports = [[360, 'obsidian'], [768, 'obsidian'], [1440, 'obsidian'], [1440, 'light']];

async function seedBrowserData(database) {
  const db = database.getDb();
  // The application populates an empty database with its normal starter records.
  // Replace that content before the browser loads or captures any view.
  db.exec(`
    DELETE FROM scheduled_messages;
    DELETE FROM contacts;
    DELETE FROM phone_notifications;
    DELETE FROM wa_tag_mentions;
    DELETE FROM workspace_docs;
    DELETE FROM task_alarms_reminders;
    DELETE FROM calendar_events;
    DELETE FROM tasks;
    DELETE FROM spaces;
    DELETE FROM macro_goals;
    DELETE FROM device_timeline;
    DELETE FROM paired_devices;
    DELETE FROM news_articles;
    DELETE FROM economic_events;
    DELETE FROM habits;
    DELETE FROM chat_sessions;
    DELETE FROM app_launchers;
    DELETE FROM task_templates;
    DELETE FROM trading_journal_entries;
  `);

  const { createList, createSpace, createTask } = await import('../server/services/workspace.service.ts');
  const space = createSpace('Workspace sintetis', '#818cf8');
  const list = createList(space.id, 'Daftar sintetis');
  createTask({ id: 'task_browser_fixture', listId: list.id, title: taskTitle });

  const threadId = 'browser-fixture@conference';
  db.prepare('INSERT INTO wa_chat_threads (chat_jid, name, unread_count) VALUES (?, ?, 1)').run(threadId, threadTitle);
  db.prepare(`INSERT INTO wa_chat_messages (id, chat_jid, sender_name, text, timestamp, created_at)
    VALUES ('browser-fixture-message', ?, 'Pengirim contoh', ?, '15.15', '2026-01-15 08:15:00')`).run(threadId, threadMessage);
}

async function checkLayout(page, width, label) {
  const viewport = await page.evaluate(() => ({ width: innerWidth, content: document.documentElement.scrollWidth }));
  assert.equal(viewport.width, width, `${label} uses the requested viewport`);
  assert.ok(viewport.content <= width, `${label} overflows ${width}px horizontally (${viewport.content}px)`);
}

async function checkFocus(locator, label) {
  assert.equal(await locator.evaluate((element) => document.activeElement === element), true, label);
}

async function checkFieldBoundary(field) {
  const contrast = await field.evaluate((element) => {
    function luminance(color) {
      const channels = color.match(/[\d.]+/g).slice(0, 3).map((channel) => {
        const srgb = Number(channel) / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }
    const fieldStyle = getComputedStyle(element);
    const border = luminance(fieldStyle.borderTopColor);
    const panel = luminance(getComputedStyle(element.closest('dialog')).backgroundColor);
    const fill = luminance(fieldStyle.backgroundColor);
    const ratio = (background) => (Math.max(border, background) + 0.05) / (Math.min(border, background) + 0.05);
    return Math.min(ratio(panel), ratio(fill));
  });
  assert.ok(contrast >= 3, `Document field boundary must reach 3:1 contrast, measured ${contrast.toFixed(2)}:1`);
  return contrast;
}

async function navigate(page, name) {
  const nav = page.getByRole('navigation', { name: 'Navigasi utama' });
  if (!await nav.isVisible()) {
    const toggle = page.getByRole('button', { name: 'Navigasi', exact: true });
    await toggle.focus();
    await page.keyboard.press('Enter');
  }
  await nav.getByRole('button', { name, exact: true }).click();
}

async function checkCommandPalette(page, capture) {
  const trigger = page.getByRole('button', { name: 'Cari dan buka perintah' });
  const palette = page.getByRole('dialog', { name: 'Palet perintah' });
  const query = palette.getByRole('combobox', { name: 'Cari atau tanyakan ke Llamrei' });
  await trigger.focus();
  await page.keyboard.press('Control+k');
  await query.waitFor();
  await checkFocus(query, 'The command palette focuses its search field');
  for (const key of ['Shift+Tab', 'Tab', 'Tab', 'Tab']) {
    await page.keyboard.press(key);
    assert.equal(await palette.evaluate((element) => element.contains(document.activeElement)), true, 'Tab keeps focus inside the modal');
  }
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'hidden' });
  await checkFocus(trigger, 'Closing the command palette restores focus to its trigger');

  await page.keyboard.press('Control+k');
  await query.fill(taskTitle);
  const option = palette.getByRole('option', { name: new RegExp(taskTitle), selected: true });
  await option.waitFor();
  assert.equal(await query.getAttribute('aria-activedescendant'), await option.getAttribute('id'));
  await capture('command-palette');
  await page.keyboard.press('Enter');
  const detail = page.getByRole('dialog', { name: 'Detail tugas' });
  const title = detail.getByRole('textbox', { name: 'Judul tugas' });
  assert.equal(await title.inputValue(), taskTitle);
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'hidden' });
  await palette.waitFor({ state: 'hidden' });
}

async function checkInbox(page, width, capture) {
  await navigate(page, 'Inbox');
  await page.getByRole('heading', { name: 'Inbox', exact: true }).waitFor();
  const thread = page.getByRole('button', { name: new RegExp(threadTitle) });
  await thread.focus();
  await page.keyboard.press('Enter');
  const detail = page.getByRole('region', { name: 'Percakapan terpilih' });
  await detail.getByRole('heading', { name: threadTitle }).waitFor();
  await detail.getByText(threadMessage, { exact: true }).waitFor();
  await checkFocus(detail, 'Opening a conversation moves focus to its detail');
  await checkLayout(page, width, 'Inbox detail');
  await capture('inbox-detail');

  const back = detail.getByRole('button', { name: 'Kembali ke inbox' });
  if (width < 1024) {
    await back.focus();
    await page.keyboard.press('Enter');
    await detail.waitFor({ state: 'hidden' });
    await checkFocus(thread, 'Returning to the Inbox restores focus to the opened conversation');
  } else {
    await thread.waitFor();
    assert.equal(await back.isVisible(), false, 'Wide layouts keep the list and detail side by side');
  }

  const search = page.getByRole('searchbox', { name: 'Cari percakapan' });
  await search.fill('Tidak cocok dengan fixture');
  await page.getByText('Belum ada percakapan untuk filter ini.', { exact: true }).waitFor();
  await search.clear();
  await thread.waitFor();
  await checkLayout(page, width, 'Inbox list');
}

async function checkDocumentPreview(page, origin, capture) {
  await navigate(page, 'Riset & Sitasi');
  await page.getByRole('button', { name: 'Ekstrak dokumen', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Ekstrak dokumen' });
  const archive = zipSync({
    'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body><w:p><w:r><w:t>${documentText}</w:t></w:r></w:p></w:body>
    </w:document>`),
  });
  const [worker] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.origin === origin && url.pathname.startsWith('/assets/office-archive.worker-');
    }),
    dialog.getByLabel('File untuk ekstraksi').setInputFiles({
      name: 'browser-fixture.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: Buffer.from(archive),
    }),
  ]);
  assert.equal(worker.status(), 200, 'The production build serves the Office worker');
  assert.match(worker.headers()['content-type'], /application\/javascript/);
  const preview = dialog.getByRole('textbox', { name: 'Teks pratinjau' });
  assert.equal(await preview.inputValue(), documentText);
  const titleContrast = await checkFieldBoundary(dialog.getByRole('textbox', { name: 'Judul workspace' }));
  const previewContrast = await checkFieldBoundary(preview);
  console.log(`Document field boundary contrast ${Math.min(titleContrast, previewContrast).toFixed(2)}:1`);
  await capture('document-preview');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

async function checkViewport(browser, origin, width, theme, screenshotDirectory) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
  });
  context.setDefaultTimeout(15_000);
  const writes = [];
  const pageErrors = [];

  try {
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
      writes.push(`${request.method()} ${url.pathname}`);
      return route.abort();
    });
    await context.routeWebSocket('**/*', (socket) => socket.close());
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.addInitScript(({ expectedOrigin, theme }) => {
      if (location.origin === expectedOrigin) localStorage.setItem('llamrei_theme', theme);
    }, { expectedOrigin: origin, theme });
    await page.clock.setFixedTime(new Date('2026-01-15T09:00:00+07:00'));

    async function capture(name) {
      if (!screenshotDirectory) return;
      await page.screenshot({
        path: join(screenshotDirectory, `${width}-${theme}-${name}.png`),
        animations: 'disabled',
        caret: 'hide',
      });
    }

    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Hari ini', exact: true }).waitFor();
    await checkLayout(page, width, 'Overview');
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
    await capture('overview');
    await checkCommandPalette(page, capture);
    await checkInbox(page, width, capture);
    if (width === 1440) await checkDocumentPreview(page, origin, capture);
    assert.deepEqual(writes, [], 'Browser smoke must stay read-only');
    assert.deepEqual(pageErrors, [], 'The browser reported uncaught page errors');
    console.log(`Browser verified ${width}px ${theme}${width === 1440 ? ' with DOCX worker preview' : ''}`);
  } finally {
    await context.close();
  }
}

await access(new URL('../dist/index.html', import.meta.url)).catch(() => {
  throw new Error('Build the production app with npm run build before running the browser smoke.');
});

let screenshotDirectory;
if (process.env.LLAMREI_TEST_SCREENSHOTS) {
  const parent = resolve(process.env.LLAMREI_TEST_SCREENSHOTS);
  await mkdir(parent, { recursive: true });
  screenshotDirectory = await mkdtemp(join(parent, 'llamrei-browser-'));
  console.log(`Synthetic screenshots will be saved in ${screenshotDirectory}`);
}

const fixture = await startProductionFixture();
try {
  const { origin, database } = fixture;
  await seedBrowserData(database);
  const browser = await chromium.launch({
    executablePath: process.env.LLAMREI_TEST_CHROMIUM || undefined,
    args: ['--no-proxy-server'],
  });
  try {
    for (const [width, theme] of viewports) await checkViewport(browser, origin, width, theme, screenshotDirectory);
  } finally {
    await browser.close();
  }
} finally {
  await fixture.close();
}
