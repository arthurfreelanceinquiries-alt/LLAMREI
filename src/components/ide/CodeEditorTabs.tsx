import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { AlertTriangle, Check, FileCode2, RefreshCw, Save, Sparkles, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTheme } from '../../theme/ThemeContext';
import { Control } from '../ui/Control';
import { EmptyState } from '../ui/EmptyState';
import type { AiEditProposal, EditorTab } from './types';

interface CodeEditorTabsProps {
  tabs: EditorTab[];
  activePath: string | null;
  savingPath: string | null;
  aiProposal?: AiEditProposal | null;
  applyingProposal?: boolean;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeContent: (path: string, nextContent: string) => void;
  onSaveTab: (path: string, forceOverwrite?: boolean) => Promise<void>;
  onReloadTab: (path: string) => Promise<void>;
  onAcceptProposal?: () => Promise<void>;
  onRejectProposal?: () => void;
}

function languageExtension(path: string, language: string) {
  const lower = path.toLowerCase();
  if (lower.endsWith('.json') || language === 'json') return json();
  if (lower.endsWith('.md') || lower.endsWith('.mdx') || language === 'markdown') return markdown();
  if (
    lower.endsWith('.ts') ||
    lower.endsWith('.tsx') ||
    lower.endsWith('.js') ||
    lower.endsWith('.jsx') ||
    lower.endsWith('.mjs') ||
    language === 'typescript' ||
    language === 'javascript'
  ) {
    return javascript({
      typescript: lower.endsWith('.ts') || lower.endsWith('.tsx') || language === 'typescript',
      jsx: lower.endsWith('.tsx') || lower.endsWith('.jsx'),
    });
  }
  return [];
}

export function CodeEditorTabs({
  tabs,
  activePath,
  savingPath,
  aiProposal = null,
  applyingProposal = false,
  onSelectTab,
  onCloseTab,
  onChangeContent,
  onSaveTab,
  onReloadTab,
  onAcceptProposal,
  onRejectProposal,
}: CodeEditorTabsProps) {
  const { theme } = useTheme();
  const isLight = theme === 'light';
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const activeTab = tabs.find((t) => t.path === activePath) ?? null;

  const onSaveRef = useRef(onSaveTab);
  onSaveRef.current = onSaveTab;
  const onChangeRef = useRef(onChangeContent);
  onChangeRef.current = onChangeContent;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !activeTab) return;

    const extensions = [
      lineNumbers(),
      history(),
      bracketMatching(),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      languageExtension(activeTab.path, activeTab.language),
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        {
          key: 'Mod-s',
          run: () => {
            void onSaveRef.current(activeTab.path);
            return true;
          },
        },
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onChangeRef.current(activeTab.path, update.state.doc.toString());
        }
      }),
      EditorView.theme({
        '&': {
          height: '100%',
          fontSize: '13px',
          backgroundColor: 'var(--void)',
          color: 'var(--text-primary)',
        },
        '.cm-scroller': {
          fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
          overflow: 'auto',
        },
        '.cm-gutters': {
          backgroundColor: 'var(--surface)',
          color: 'var(--text-secondary)',
          borderRight: '1px solid var(--border)',
        },
      }),
      ...(isLight ? [] : [oneDark]),
    ];

    const state = EditorState.create({
      doc: activeTab.content,
      extensions,
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [activeTab?.path, activeTab?.language, isLight]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activeTab) return;
    const current = view.state.doc.toString();
    if (current !== activeTab.content) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: activeTab.content },
      });
    }
  }, [activeTab?.content]);

  if (tabs.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyState
          icon={FileCode2}
          title="Belum ada file terbuka"
          description="Pilih file di Explorer untuk melihat atau mengedit kode dengan CodeMirror 6."
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-2">
        <div role="tablist" aria-label="Tab editor" className="themed-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1">
          {tabs.map((tab) => {
            const selected = tab.path === activeTab?.path;
            const fileName = tab.path.split('/').pop() ?? tab.path;
            return (
              <div
                key={tab.path}
                role="tab"
                aria-selected={selected}
                className={`group flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
                  selected
                    ? 'border-[var(--border-accent)] bg-[var(--elevated)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--elevated)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectTab(tab.path)}
                  className="flex items-center gap-1.5 text-left"
                  title={tab.path}
                >
                  {tab.dirty && (
                    <span
                      aria-label="Belum disimpan"
                      className="size-2 shrink-0 rounded-full bg-[var(--attention)]"
                    />
                  )}
                  <span className="max-w-[10rem] truncate font-mono-num">{fileName}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Tutup ${fileName}`}
                  onClick={() => onCloseTab(tab.path)}
                  className="rounded p-0.5 text-[var(--text-secondary)] hover:bg-[var(--surface)] hover:text-[var(--text-primary)]"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        {activeTab && (
          <div className="flex shrink-0 items-center gap-1.5 py-1">
            <span className="hidden sm:inline font-mono-num text-[11px] text-[var(--text-secondary)]">
              {activeTab.language}
            </span>
            <Control
              className={`!h-8 !px-2.5 text-xs ${activeTab.dirty ? 'ds-control--primary' : 'ds-control--outline'}`}
              disabled={!activeTab.dirty || savingPath === activeTab.path}
              onClick={() => void onSaveTab(activeTab.path)}
              title="Simpan (Ctrl+S / Cmd+S)"
            >
              <Save size={13} aria-hidden="true" />
              <span>{savingPath === activeTab.path ? 'Menyimpan…' : 'Simpan'}</span>
            </Control>
          </div>
        )}
      </div>

      {activeTab?.conflict && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-amber-500/10 px-3 py-2 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 text-[var(--attention)]">
            <AlertTriangle size={14} aria-hidden="true" />
            File berubah di disk sejak terakhir dibuka (konflik sha256/mtime).
          </span>
          <div className="flex items-center gap-2">
            <Control className="!h-8 !px-2.5 text-xs ds-control--outline" onClick={() => void onReloadTab(activeTab.path)}>
              <RefreshCw size={12} aria-hidden="true" />
              <span>Muat ulang disk</span>
            </Control>
            <Control className="!h-8 !px-2.5 text-xs ds-control--primary" onClick={() => void onSaveTab(activeTab.path, true)}>
              <span>Timpa disk</span>
            </Control>
          </div>
        </div>
      )}

      {aiProposal && activeTab?.path === aiProposal.path && (
        <div
          role="region"
          aria-label="AI Diff Review"
          className="border-b border-[var(--border-accent)] bg-[var(--elevated)] p-3 text-xs"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--agent)]">
              <Sparkles size={14} aria-hidden="true" />
              <span>AI Diff Review: {aiProposal.path}</span>
            </span>
            <div className="flex items-center gap-1.5">
              <Control
                className="ds-control--primary !h-8 !px-2.5 text-xs"
                disabled={applyingProposal}
                onClick={() => void onAcceptProposal?.()}
              >
                <Check size={13} aria-hidden="true" />
                <span>{applyingProposal ? 'Menerapkan…' : 'Accept & Apply'}</span>
              </Control>
              <Control
                className="ds-control--outline !h-8 !px-2.5 text-xs"
                disabled={applyingProposal}
                onClick={() => onRejectProposal?.()}
              >
                <X size={13} aria-hidden="true" />
                <span>Reject</span>
              </Control>
            </div>
          </div>
          <pre className="themed-scroll max-h-48 overflow-auto rounded-md border border-[var(--border)] bg-[var(--void)] p-2 font-mono-num text-[11px] leading-relaxed text-[var(--text-primary)]">
            {aiProposal.diff || '(Tidak ada perubahan diff)'}
          </pre>
        </div>
      )}

      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden" />
    </div>
  );
}
