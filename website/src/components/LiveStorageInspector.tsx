import { observer } from 'mobx-react-lite';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  SCHEMA_VERSION,
  STORAGE_KEY,
  VERSION_ENVELOPE_KEY,
  getLastWriteAt,
  pushLog,
  siteControl,
  useHydrationLog,
  useHydrationStatus,
  usePersistentStore,
  useRawStorage,
  useStoragePulseEvent,
} from '../store/siteStore';
import type { HydrationLogEntry } from '../store/siteStore';
import type { HydrationStatus } from 'mst-persistent-store';
import { CodeEditorStage } from './CodeEditorStage';
import type { CodeStagePulseTone } from './CodeStage3D';

const STATUS_LABELS: Record<HydrationStatus, string> = {
  idle: 'Waiting to hydrate',
  hydrating: 'Hydrating',
  hydrated: 'Hydrated',
  partial: 'Partially hydrated',
  error: 'Hydration failed',
};

type ParsedStorage =
  | { kind: 'empty' }
  | { kind: 'invalid'; raw: string; message: string }
  | { kind: 'json'; pretty: string; version: number | null; scratchPersisted: boolean };

type DraftValidation =
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string }
  | { kind: 'valid'; pretty: string; version: number | null };

const parseStorage = (raw: string | null): ParsedStorage => {
  if (raw === null) return { kind: 'empty' };
  try {
    const value: unknown = JSON.parse(raw);
    const record =
      typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
    const version =
      record && typeof record[VERSION_ENVELOPE_KEY] === 'number'
        ? (record[VERSION_ENVELOPE_KEY] as number)
        : null;
    const snapshot = version !== null && record ? record.snapshot : value;
    const transient =
      typeof snapshot === 'object' && snapshot !== null
        ? (snapshot as Record<string, unknown>).transient
        : undefined;
    const scratchPersisted =
      typeof transient === 'object' && transient !== null && 'scratchNote' in transient;
    return { kind: 'json', pretty: JSON.stringify(value, null, 2), version, scratchPersisted };
  } catch (error) {
    return {
      kind: 'invalid',
      raw,
      message: error instanceof Error ? error.message : String(error),
    };
  }
};

const validateDraft = (draft: string): DraftValidation => {
  if (draft.trim().length === 0) {
    return { kind: 'empty' };
  }
  try {
    const value: unknown = JSON.parse(draft);
    const record =
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    const version =
      record && typeof record[VERSION_ENVELOPE_KEY] === 'number'
        ? (record[VERSION_ENVELOPE_KEY] as number)
        : null;
    return { kind: 'valid', pretty: JSON.stringify(value, null, 2), version };
  } catch (error) {
    return {
      kind: 'invalid',
      message: error instanceof Error ? error.message : String(error),
    };
  }
};

const formatBytes = (raw: string | null) => {
  if (raw === null) return '0 B';
  const bytes = new TextEncoder().encode(raw).length;
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
};

const formatTime = (time: number) =>
  new Date(time).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

const LogItem = ({ entry }: { entry: HydrationLogEntry }) => (
  <li className="inspector-log-item" data-level={entry.level}>
    <time className="inspector-log-time" dateTime={new Date(entry.time).toISOString()}>
      {formatTime(entry.time)}
    </time>
    <span className="inspector-log-message">{entry.message}</span>
    {entry.detail ? <span className="inspector-log-detail">{entry.detail}</span> : null}
  </li>
);

/**
 * Live view and editable JSON stage for what mst-persistent-store has written
 * to localStorage, plus hydration status and event log.
 */
export const LiveStorageInspector = observer(function LiveStorageInspector() {
  const store = usePersistentStore();
  const status = useHydrationStatus();
  const log = useHydrationLog();
  const raw = useRawStorage();
  const pulseEvent = useStoragePulseEvent();
  const parsed = useMemo(() => parseStorage(raw), [raw]);
  const headingId = useId();
  const lastWrite = getLastWriteAt();
  const scratchNote = store.transient.scratchNote;

  const externalText = useMemo(() => {
    if (parsed.kind === 'json') return parsed.pretty;
    if (parsed.kind === 'invalid') return parsed.raw;
    return '';
  }, [parsed]);

  const [draft, setDraft] = useState(externalText);
  const [actionPulse, setActionPulse] = useState(0);
  const [isApplying, setIsApplying] = useState(false);

  useEffect(() => {
    setDraft(externalText);
  }, [raw, externalText]);

  const draftValidation = useMemo(() => validateDraft(draft), [draft]);
  const isDirty = draft !== externalText;

  const editorStatus = useMemo<{
    text?: string;
    tone?: 'ok' | 'warn' | 'error';
  }>(() => {
    if (draftValidation.kind === 'invalid') {
      return { text: `Syntax error: ${draftValidation.message}`, tone: 'error' };
    }
    if (draftValidation.kind === 'valid') {
      return {
        text: 'Valid JSON',
        tone:
          draftValidation.version === null || draftValidation.version < SCHEMA_VERSION
            ? 'warn'
            : 'ok',
      };
    }
    return { text: 'Empty', tone: 'warn' };
  }, [draftValidation]);

  const pulseTone = useMemo<CodeStagePulseTone>(() => {
    if (draftValidation.kind === 'invalid' || (!isDirty && status.status === 'error')) {
      return 'error';
    }
    if (
      (draftValidation.kind === 'valid' &&
        (draftValidation.version === null || draftValidation.version < SCHEMA_VERSION)) ||
      status.status === 'partial' ||
      pulseEvent.direction === 'partial'
    ) {
      return 'migrated';
    }
    return 'accent';
  }, [draftValidation, isDirty, status.status, pulseEvent.direction]);

  const handleDraftChange = useCallback(
    (nextDraft: string) => {
      const prevKind = draftValidation.kind;
      const nextKind = validateDraft(nextDraft).kind;
      setDraft(nextDraft);
      if (nextKind === 'invalid' && prevKind !== 'invalid') {
        setActionPulse((prev) => prev + 1);
      }
    },
    [draftValidation.kind]
  );

  const handleFormat = useCallback(() => {
    if (draftValidation.kind !== 'valid') return;
    setDraft(draftValidation.pretty);
    setActionPulse((prev) => prev + 1);
  }, [draftValidation]);

  const handleReset = useCallback(() => {
    setDraft(externalText);
    setActionPulse((prev) => prev + 1);
  }, [externalText]);

  const handleApplyAndRehydrate = useCallback(async () => {
    if (isApplying || draft.trim().length === 0) return;
    setIsApplying(true);
    setActionPulse((prev) => prev + 1);
    try {
      await siteControl.flush();
      window.localStorage.setItem(STORAGE_KEY, draft);
      pushLog('info', 'Applied edited JSON to storage');
      await siteControl.rehydrate();
    } catch (error) {
      pushLog(
        'error',
        'Failed to write edited JSON',
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      setIsApplying(false);
    }
  }, [draft, isApplying]);

  const editorActions = (
    <>
      <button
        type="button"
        className="code-stage-btn"
        onClick={handleFormat}
        disabled={draftValidation.kind !== 'valid' || draft === draftValidation.pretty}
      >
        Format
      </button>
      <button
        type="button"
        className="code-stage-btn"
        onClick={handleReset}
        disabled={!isDirty}
      >
        Reset
      </button>
      <button
        type="button"
        className="code-stage-btn inspector-apply-btn"
        onClick={() => void handleApplyAndRehydrate()}
        disabled={isApplying || draft.trim().length === 0}
      >
        {isApplying ? 'Applying...' : 'Apply & Rehydrate'}
      </button>
    </>
  );

  return (
    <section className="inspector" aria-labelledby={headingId}>
      <style>{INSPECTOR_STAGE_CSS}</style>
      <h3 id={headingId} className="inspector-heading">
        Stored snapshot
      </h3>

      <dl className="inspector-meta">
        <div>
          <dt>Status</dt>
          <dd data-status={status.status} role="status">
            {STATUS_LABELS[status.status]}
          </dd>
        </div>
        <div>
          <dt>Key</dt>
          <dd>
            <code>{STORAGE_KEY}</code>
          </dd>
        </div>
        <div>
          <dt>Schema</dt>
          <dd>
            {parsed.kind === 'json'
              ? parsed.version !== null
                ? `v${parsed.version} envelope`
                : 'Unversioned'
              : 'None'}
          </dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>{formatBytes(raw)}</dd>
        </div>
        <div>
          <dt>Last write</dt>
          <dd>{lastWrite ? formatTime(lastWrite) : 'Not yet'}</dd>
        </div>
      </dl>

      <p className="inspector-exclusion" data-ok={parsed.kind !== 'json' || !parsed.scratchPersisted}>
        {parsed.kind === 'json' && parsed.scratchPersisted
          ? 'The scratch note is present in storage. It will be stripped on the next write.'
          : scratchNote
            ? `Scratch note in memory (${scratchNote.length} characters), absent from storage.`
            : 'Scratch note is excluded from storage by disallowList.'}
      </p>

      {parsed.kind === 'empty' && !isDirty ? (
        <p className="inspector-empty">
          Nothing stored yet. Make a change, press Flush, or type JSON below and click Apply &amp; Rehydrate.
        </p>
      ) : null}

      {parsed.kind === 'invalid' && !isDirty ? (
        <p className="inspector-error" role="alert">
          Stored text is not valid JSON: {parsed.message}
        </p>
      ) : null}

      <CodeEditorStage
        title={`${STORAGE_KEY}.json`}
        language="json"
        code={draft}
        theme={store.theme}
        editable
        onChange={handleDraftChange}
        pulse={pulseEvent.count + actionPulse}
        pulseTone={pulseTone}
        statusText={editorStatus.text}
        statusTone={editorStatus.tone}
        extraActions={editorActions}
        maxHeight="19rem"
      />

      {status.status === 'error' && status.error ? (
        <p className="inspector-error">
          {status.error instanceof Error ? status.error.message : String(status.error)}. The
          in-memory store kept its previous state.
        </p>
      ) : null}

      <h4 className="inspector-subheading">Hydration log</h4>
      {log.length === 0 ? (
        <p className="inspector-empty">No events yet.</p>
      ) : (
        <ol className="inspector-log" aria-live="polite">
          {log.map((entry) => (
            <LogItem key={entry.id} entry={entry} />
          ))}
        </ol>
      )}
    </section>
  );
});

const INSPECTOR_STAGE_CSS = `
.inspector-apply-btn:not(:disabled) {
  background-color: var(--accent-soft);
  border-color: var(--accent-border);
  color: var(--accent-strong);
}

.inspector-apply-btn:hover:not(:disabled) {
  background-color: color-mix(in srgb, var(--accent) 22%, transparent);
  border-color: var(--accent);
}
`;

export default LiveStorageInspector;
