import { observer } from 'mobx-react-lite';
import { useId, useMemo } from 'react';
import {
  STORAGE_KEY,
  VERSION_ENVELOPE_KEY,
  getLastWriteAt,
  useHydrationLog,
  useHydrationStatus,
  usePersistentStore,
  useRawStorage,
} from '../store/siteStore';
import type { HydrationLogEntry } from '../store/siteStore';
import type { HydrationStatus } from 'mst-persistent-store';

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
 * Read-only view of what mst-persistent-store has actually written to localStorage,
 * plus the hydration status and an event log.
 */
export const LiveStorageInspector = observer(function LiveStorageInspector() {
  const store = usePersistentStore();
  const status = useHydrationStatus();
  const log = useHydrationLog();
  const raw = useRawStorage();
  const parsed = useMemo(() => parseStorage(raw), [raw]);
  const headingId = useId();
  const lastWrite = getLastWriteAt();
  const scratchNote = store.transient.scratchNote;

  return (
    <section className="inspector" aria-labelledby={headingId}>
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

      {parsed.kind === 'empty' ? (
        <p className="inspector-empty">
          Nothing stored yet. Make a change, or press Flush, to write a snapshot.
        </p>
      ) : parsed.kind === 'invalid' ? (
        <>
          <p className="inspector-error" role="alert">
            Stored text is not valid JSON: {parsed.message}
          </p>
          <pre className="inspector-json" tabIndex={0}>
            <code>{parsed.raw}</code>
          </pre>
        </>
      ) : (
        <pre className="inspector-json" tabIndex={0} aria-label="Persisted JSON">
          <code>{parsed.pretty}</code>
        </pre>
      )}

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

export default LiveStorageInspector;
