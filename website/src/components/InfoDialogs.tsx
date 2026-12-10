import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import '../styles/code-stage.css';
import { tokenizeCode } from '../utils/syntaxHighlight';

export type InfoDialogKind = 'migration' | 'skills';

export interface InfoDialogsProps {
  activeDialog: InfoDialogKind | null;
  onClose: () => void;
}

const MIGRATION_DOCS_URL =
  'https://github.com/kuasha420/mst-persistent-store/blob/develop/docs/migrating-v3-to-v4.md';

const SKILLS_INSTALL_CMD = 'npx skills add kuasha420/mst-persistent-store';
const SKILLS_INSTALL_TOKENS = tokenizeCode(SKILLS_INSTALL_CMD, 'bash');

const MIGRATION_HIGHLIGHTS: ReadonlyArray<{
  topic: string;
  v3: string;
  v4: string;
}> = [
  {
    topic: 'Signature & control tuple',
    v3: 'createPersistentStore(RootStore, storage, init, disallowList, options) returning [Provider, useStore].',
    v4: 'createPersistentStore(RootStore, { storage, init, disallowList, ... }) returning [Provider, useStore, control].',
  },
  {
    topic: 'Hydration lifecycle',
    v3: 'Manual hydrated boolean stored on the model and excluded in disallowList.',
    v4: 'control.useHydrationStatus(), <Provider fallback={...}>, or React 19 use(control.hydrationPromise).',
  },
  {
    topic: 'Storage adapters & subpaths',
    v3: 'Internal imports from mst-persistent-store/dist/storage and dist/utils/merge.',
    v4: "Use mst-persistent-store/storage, createWebStorage('local'), or createJsonStorage(() => backend) with MMKV v4 createMMKV() + .remove().",
  },
  {
    topic: 'ESM, errors & migrations',
    v3: 'CommonJS interop hacks and clearStorageOnError defaulted to true.',
    v4: 'ESM-only ("type": "module"), clearStorageOnError defaults to false, and migrate(persisted, fromVersion) receives 0 for unversioned v3 data.',
  },
];

const AGENT_SKILLS: ReadonlyArray<{
  name: string;
  invocation: string;
  summary: string;
}> = [
  {
    name: 'mst-persistent-store',
    invocation: 'Model-invoked automatically',
    summary:
      'Active-codebase guidance for v4 APIs, hydration, SSR, multi-tab sync, React 19, React Native, Expo, and mst-persistent-store/core.',
  },
  {
    name: 'mst-persistent-store-install',
    invocation: 'User-invoked via /mst-persistent-store-install',
    summary:
      'Step-by-step setup wizard to inspect your stack, install peer dependencies, scaffold your store or core handle, and verify.',
  },
  {
    name: 'mst-persistent-store-migrate',
    invocation: 'User-invoked via /mst-persistent-store-migrate',
    summary:
      'Step-by-step upgrade workflow from v1, v2, or v3 to v4.0.0 options, control handle, ESM exports, and schema migrations.',
  },
];

const STARTER_PROMPTS: readonly string[] = [
  '/mst-persistent-store-install Set up mst-persistent-store v4 in this Next.js App Router project with localStorage and a hydration fallback.',
  '/mst-persistent-store-migrate Upgrade our mst-persistent-store v3 setup to v4.0.0 and replace our manual hydrated flag with control.useHydrationStatus().',
  'Add version: 2 and an async migrate() function to our RootStore so legacy v3 snapshots upgrade cleanly.',
  "Configure Expo Web persistence with createJsonStorage(() => AsyncStorage) so we don't pull in localforage.",
  'Set up a framework-agnostic persistent store using mst-persistent-store/core in our Vue 3 app.',
];

export function supportsClosedBy(): boolean {
  return typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
}

export function supportsTopLayerExit(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof CSS === 'undefined' ||
    typeof CSS.supports !== 'function'
  ) {
    return false;
  }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return false;
  }
  return CSS.supports('transition-behavior', 'allow-discrete') && CSS.supports('overlay', 'auto');
}

function useAnimatedDialog(
  dialogRef: { current: HTMLDialogElement | null },
  isOpen: boolean,
  onClose: () => void
) {
  const cleanupRef = useRef<(() => void) | null>(null);

  const requestClose = useCallback(
    (notifyParent: boolean) => {
      const dialog = dialogRef.current;
      if (!dialog) {
        if (notifyParent) onClose();
        return;
      }

      if (!dialog.open) {
        delete dialog.dataset.closing;
        if (notifyParent) onClose();
        return;
      }

      if (dialog.dataset.closing === 'true') {
        return;
      }

      if (!supportsTopLayerExit()) {
        dialog.close();
        if (notifyParent) onClose();
        return;
      }

      dialog.dataset.closing = 'true';

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        cleanupRef.current?.();
        cleanupRef.current = null;
        delete dialog.dataset.closing;
        if (dialog.open) {
          dialog.close();
        }
        if (notifyParent) {
          onClose();
        }
      };

      const onTransitionEnd = (event: TransitionEvent) => {
        if (event.target === dialog) {
          finish();
        }
      };

      dialog.addEventListener('transitionend', onTransitionEnd);
      const timerId = window.setTimeout(finish, 260);

      cleanupRef.current = () => {
        dialog.removeEventListener('transitionend', onTransitionEnd);
        window.clearTimeout(timerId);
      };
    },
    [dialogRef, onClose]
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      cleanupRef.current?.();
      cleanupRef.current = null;
      delete dialog.dataset.closing;
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      requestClose(false);
    }
  }, [dialogRef, isOpen, requestClose]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const handleCancel = useCallback(
    (event: React.SyntheticEvent<HTMLDialogElement>) => {
      if (supportsTopLayerExit()) {
        event.preventDefault();
        requestClose(true);
      }
    },
    [requestClose]
  );

  const handleDialogClick = useCallback(
    (event: React.MouseEvent<HTMLDialogElement>) => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (!supportsClosedBy() && event.target === dialog) {
        requestClose(true);
      }
    },
    [dialogRef, requestClose]
  );

  const handleNativeClose = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog?.dataset.closing === 'true') {
      return;
    }
    onClose();
  }, [dialogRef, onClose]);

  return {
    requestClose: () => requestClose(true),
    handleCancel,
    handleDialogClick,
    handleNativeClose,
  };
}

function useCopyText() {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const copy = useCallback(async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopiedId(null);
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }, []);

  return { copiedId, copy };
}

export function InfoDialogs({ activeDialog, onClose }: InfoDialogsProps) {
  const migrationRef = useRef<HTMLDialogElement | null>(null);
  const skillsRef = useRef<HTMLDialogElement | null>(null);

  const migration = useAnimatedDialog(migrationRef, activeDialog === 'migration', onClose);
  const skills = useAnimatedDialog(skillsRef, activeDialog === 'skills', onClose);
  const { copiedId, copy } = useCopyText();

  return (
    <>
      <style>{DIALOG_CSS}</style>

      <dialog
        ref={migrationRef}
        className="idlg-dialog"
        closedby="any"
        aria-labelledby="idlg-migration-title"
        onCancel={migration.handleCancel}
        onClick={migration.handleDialogClick}
        onClose={migration.handleNativeClose}
      >
        <div className="idlg-surface">
          <header className="idlg-header">
            <div>
              <h2 id="idlg-migration-title" className="idlg-title">
                Migration Guide: v3 to v4
              </h2>
              <p className="idlg-subtitle">
                Key breaking changes and direct replacements for mst-persistent-store v4.0.0.
              </p>
            </div>
            <button
              type="button"
              className="idlg-close-btn"
              onClick={migration.requestClose}
              aria-label="Close Migration Guide"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <div className="idlg-body">
            <div className="idlg-compare-head" aria-hidden="true">
              <span>Area</span>
              <span>v3 pattern</span>
              <span>v4.0.0 replacement</span>
            </div>

            <div className="idlg-compare-list">
              {MIGRATION_HIGHLIGHTS.map((item) => (
                <div key={item.topic} className="idlg-compare-row">
                  <div className="idlg-compare-topic">{item.topic}</div>
                  <div className="idlg-compare-col">
                    <span className="idlg-mobile-kicker">v3: </span>
                    {item.v3}
                  </div>
                  <div className="idlg-compare-col idlg-compare-col--v4">
                    <span className="idlg-mobile-kicker">v4: </span>
                    {item.v4}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <footer className="idlg-footer">
            <a
              href={MIGRATION_DOCS_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="btn-secondary idlg-doc-link"
            >
              <span>Read docs/migrating-v3-to-v4.md</span>
              <ExternalLink size={15} aria-hidden="true" />
            </a>
            <button type="button" className="btn-primary" onClick={migration.requestClose}>
              Done
            </button>
          </footer>
        </div>
      </dialog>

      <dialog
        ref={skillsRef}
        className="idlg-dialog"
        closedby="any"
        aria-labelledby="idlg-skills-title"
        onCancel={skills.handleCancel}
        onClick={skills.handleDialogClick}
        onClose={skills.handleNativeClose}
      >
        <div className="idlg-surface">
          <header className="idlg-header">
            <div>
              <h2 id="idlg-skills-title" className="idlg-title">
                AI Agent Skills
              </h2>
              <p className="idlg-subtitle">
                Install verified v4.0.0 skills for Claude Code, Codex, Cursor, and Antigravity.
              </p>
            </div>
            <button
              type="button"
              className="idlg-close-btn"
              onClick={skills.requestClose}
              aria-label="Close AI Agent Skills"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <div className="idlg-body">
            <div className="idlg-cmd-box">
              <code className="idlg-cmd-text mono">
                {SKILLS_INSTALL_TOKENS.map((token, index) =>
                  token.type === 'plain' ? (
                    token.value
                  ) : (
                    <span key={index} className={`syn-${token.type}`}>
                      {token.value}
                    </span>
                  )
                )}
              </code>
              <button
                type="button"
                className="idlg-copy-btn"
                onClick={() => void copy('skills-cmd', SKILLS_INSTALL_CMD)}
                aria-label="Copy skills install command"
              >
                {copiedId === 'skills-cmd' ? (
                  <>
                    <Check size={14} aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <section className="idlg-section" aria-labelledby="idlg-skills-list-heading">
              <h3 id="idlg-skills-list-heading" className="idlg-section-title">
                Included skills
              </h3>
              <div className="idlg-skills-list">
                {AGENT_SKILLS.map((skill) => (
                  <div key={skill.name} className="idlg-skill-row">
                    <div className="idlg-skill-meta">
                      <code className="idlg-skill-name mono">{skill.name}</code>
                      <span className="idlg-skill-invocation">{skill.invocation}</span>
                    </div>
                    <p className="idlg-skill-summary">{skill.summary}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="idlg-section" aria-labelledby="idlg-prompts-heading">
              <h3 id="idlg-prompts-heading" className="idlg-section-title">
                Starter prompts
              </h3>
              <div className="idlg-prompts-list">
                {STARTER_PROMPTS.map((prompt, index) => {
                  const key = `prompt-${index}`;
                  return (
                    <div key={prompt} className="idlg-prompt-row">
                      <code className="idlg-prompt-text mono">{prompt}</code>
                      <button
                        type="button"
                        className="idlg-copy-btn"
                        onClick={() => void copy(key, prompt)}
                        aria-label={`Copy starter prompt ${index + 1}`}
                      >
                        {copiedId === key ? (
                          <>
                            <Check size={14} aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy size={14} aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          <footer className="idlg-footer">
            <button type="button" className="btn-primary" onClick={skills.requestClose}>
              Done
            </button>
          </footer>
        </div>
      </dialog>
    </>
  );
}

const DIALOG_CSS = `
dialog.idlg-dialog {
  width: min(50rem, calc(100vw - 2rem));
  max-height: min(88dvh, 52rem);
  margin: auto;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-lg);
  background-color: var(--surface);
  color: var(--text);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.42);
  overscroll-behavior: contain;
  overflow: hidden;
}

dialog.idlg-dialog::backdrop {
  background-color: var(--dialog-backdrop);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

@supports (transition-behavior: allow-discrete) {
  dialog.idlg-dialog {
    opacity: 0;
    transform: translateY(10px) scale(0.985);
    transition:
      opacity 220ms var(--ease-calm),
      transform 220ms var(--ease-calm),
      overlay 220ms allow-discrete,
      display 220ms allow-discrete;
  }

  dialog.idlg-dialog::backdrop {
    opacity: 0;
    transition:
      opacity 220ms var(--ease-calm),
      overlay 220ms allow-discrete,
      display 220ms allow-discrete;
  }

  dialog.idlg-dialog[open] {
    opacity: 1;
    transform: translateY(0) scale(1);
  }

  dialog.idlg-dialog[open]::backdrop {
    opacity: 1;
  }

  @starting-style {
    dialog.idlg-dialog[open] {
      opacity: 0;
      transform: translateY(10px) scale(0.985);
    }

    dialog.idlg-dialog[open]::backdrop {
      opacity: 0;
    }
  }

  dialog.idlg-dialog[data-closing='true'] {
    opacity: 0;
    transform: translateY(8px) scale(0.985);
  }

  dialog.idlg-dialog[data-closing='true']::backdrop {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  dialog.idlg-dialog,
  dialog.idlg-dialog::backdrop {
    transition: none;
    transform: none;
  }
}

.idlg-surface {
  display: flex;
  flex-direction: column;
  max-height: min(88dvh, 52rem);
}

.idlg-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding: 1.1rem 1.4rem 0.9rem;
  border-bottom: 1px solid var(--border);
}

.idlg-title {
  margin: 0 0 0.3rem;
  font-size: 1.35rem;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--text);
}

.idlg-subtitle {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--text-muted);
}

.idlg-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.25rem;
  height: 2.25rem;
  flex-shrink: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background-color: var(--bg-elevated);
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-calm),
    border-color var(--duration-fast) var(--ease-calm),
    color var(--duration-fast) var(--ease-calm);
}

.idlg-close-btn:hover {
  background-color: var(--surface-strong);
  border-color: var(--border-strong);
  color: var(--text);
}

.idlg-body {
  padding: 1rem 1.4rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.idlg-compare-head {
  display: grid;
  grid-template-columns: 10.5rem minmax(0, 1fr) minmax(0, 1fr);
  gap: 0.85rem;
  padding-bottom: 0.45rem;
  border-bottom: 1px solid var(--border-strong);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-muted);
}

.idlg-compare-list {
  display: flex;
  flex-direction: column;
}

.idlg-compare-row {
  display: grid;
  grid-template-columns: 10.5rem minmax(0, 1fr) minmax(0, 1fr);
  gap: 0.85rem;
  padding-block: 0.68rem;
  border-bottom: 1px solid var(--border);
  font-size: var(--text-sm);
  line-height: 1.45;
}

.idlg-compare-row:last-child {
  border-bottom: 0;
  padding-bottom: 0.1rem;
}

.idlg-compare-topic {
  font-weight: 600;
  color: var(--text);
}

.idlg-compare-col {
  color: var(--text-muted);
}

.idlg-compare-col--v4 {
  color: var(--text);
}

.idlg-mobile-kicker {
  display: none;
  font-weight: 600;
  color: var(--text-muted);
}

.idlg-cmd-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.85rem;
  padding: 0.8rem 1rem;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  background-color: var(--surface-code);
}

.idlg-cmd-text {
  font-size: 0.875rem;
  color: var(--text);
  overflow-x: auto;
}

.idlg-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  flex-shrink: 0;
  padding: 0.38rem 0.72rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background-color: var(--surface-panel);
  color: var(--text);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-calm),
    border-color var(--duration-fast) var(--ease-calm);
}

.idlg-copy-btn:hover {
  background-color: var(--surface-strong);
  border-color: var(--accent-border);
}

.idlg-section {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.idlg-section-title {
  margin: 0;
  font-size: var(--text-body);
  font-weight: 600;
  color: var(--text);
}

.idlg-skills-list,
.idlg-prompts-list {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--border);
}

.idlg-skill-row {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  padding-block: 0.85rem;
  border-bottom: 1px solid var(--border);
}

.idlg-skill-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem 1rem;
}

.idlg-skill-name {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--accent-strong);
}

.idlg-skill-invocation {
  font-size: var(--text-sm);
  color: var(--text-subtle);
}

.idlg-skill-summary {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--text-muted);
  line-height: 1.5;
}

.idlg-prompt-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.85rem;
  padding-block: 0.78rem;
  border-bottom: 1px solid var(--border);
}

.idlg-prompt-text {
  font-size: 0.84rem;
  line-height: 1.5;
  color: var(--text);
  word-break: break-word;
}

.idlg-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.75rem;
  padding: 0.85rem 1.4rem 1rem;
  border-top: 1px solid var(--border);
  background-color: var(--bg-elevated);
}

.idlg-doc-link {
  margin-right: auto;
}

@media (max-width: 720px) {
  .idlg-compare-head {
    display: none;
  }

  .idlg-compare-row {
    grid-template-columns: 1fr;
    gap: 0.4rem;
  }

  .idlg-mobile-kicker {
    display: inline;
  }

  .idlg-prompt-row {
    flex-direction: column;
    align-items: flex-start;
  }
}
`;

export default InfoDialogs;
