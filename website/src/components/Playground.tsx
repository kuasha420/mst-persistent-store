import { observer } from 'mobx-react-lite';
import { Eraser, Plus, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import {
  MAX_WEIGHT,
  MIN_WEIGHT,
  NODE_KINDS,
  SCENARIOS,
  clearPersistedStorage,
  flushToStorage,
  injectScenario,
  rehydrateFromStorage,
  useHydrationStatus,
  usePersistentStore,
} from '../store/siteStore';
import type { NodeKind, ScenarioMode } from '../store/siteStore';

const KIND_LABELS: Record<NodeKind, string> = {
  persisted: 'Persisted',
  derived: 'Derived',
  migrated: 'Migrated',
};

interface SegmentedProps<T extends string> {
  label: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}

/** Connected segmented control backed by a native radio group. */
function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: SegmentedProps<T>) {
  const name = useId();
  return (
    <fieldset className="segmented" disabled={disabled}>
      <legend className="visually-hidden">{label}</legend>
      {options.map((option) => (
        <label key={option.value} className="segmented-option">
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

const kindOptions = NODE_KINDS.map((kind) => ({ value: kind, label: KIND_LABELS[kind] }));

const NodeList = observer(function NodeList() {
  const store = usePersistentStore();
  const selectedId = store.selectedId;
  const [draft, setDraft] = useState('');
  const [draftKind, setDraftKind] = useState<NodeKind>('persisted');
  const inputId = useId();

  const handleAdd = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    store.addNode(draft || `Node ${store.nodes.length + 1}`, draftKind);
    setDraft('');
  };

  return (
    <section className="pg-block" aria-labelledby={`${inputId}-heading`}>
      <h3 id={`${inputId}-heading`} className="pg-heading">
        State tree nodes
      </h3>
      <p className="pg-hint">
        Each change is snapshotted and written to localStorage after a 350 ms debounce.
      </p>

      <form className="pg-add" onSubmit={handleAdd}>
        <label htmlFor={inputId} className="visually-hidden">
          New node label
        </label>
        <input
          id={inputId}
          className="pg-input"
          type="text"
          placeholder="New node label"
          maxLength={40}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Segmented label="New node kind" value={draftKind} options={kindOptions} onChange={setDraftKind} />
        <button type="submit" className="button button-primary">
          <Plus aria-hidden="true" size={16} />
          Add node
        </button>
      </form>

      {store.nodes.length === 0 ? (
        <p className="pg-empty">The tree is empty. Add a node or reset to defaults.</p>
      ) : (
        <ul className="pg-node-list">
          {store.nodes.map((node) => {
            const isSelected = node.id === selectedId;
            return (
              <li key={node.id}>
                <button
                  type="button"
                  className="pg-node"
                  data-kind={node.kind}
                  aria-pressed={isSelected}
                  onClick={() => store.selectNode(isSelected ? null : node.id)}
                >
                  <span className="pg-node-label">{node.label}</span>
                  <span className="pg-node-meta">
                    {KIND_LABELS[node.kind]} · weight {node.weight.toFixed(1)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
});

const NodeEditor = observer(function NodeEditor() {
  const store = usePersistentStore();
  const node = store.selectedNode;
  const baseId = useId();

  if (!node) {
    return (
      <section className="pg-block" aria-labelledby={`${baseId}-heading`}>
        <h3 id={`${baseId}-heading`} className="pg-heading">
          Selected node
        </h3>
        <p className="pg-empty">
          Select a node to edit it. The selection is a persisted MST reference.
        </p>
      </section>
    );
  }

  return (
    <section className="pg-block" aria-labelledby={`${baseId}-heading`}>
      <h3 id={`${baseId}-heading`} className="pg-heading">
        Selected node
      </h3>
      <div className="pg-field">
        <label htmlFor={`${baseId}-label`} className="pg-label">
          Label
        </label>
        <input
          id={`${baseId}-label`}
          className="pg-input"
          type="text"
          maxLength={40}
          value={node.label}
          onChange={(event) => store.updateNode(node.id, { label: event.target.value })}
        />
      </div>
      <div className="pg-field">
        <span className="pg-label">Kind</span>
        <Segmented
          label="Node kind"
          value={node.kind}
          options={kindOptions}
          onChange={(kind) => store.updateNode(node.id, { kind })}
        />
      </div>
      <div className="pg-field">
        <label htmlFor={`${baseId}-weight`} className="pg-label">
          Weight <output htmlFor={`${baseId}-weight`}>{node.weight.toFixed(1)}</output>
        </label>
        <input
          id={`${baseId}-weight`}
          className="pg-range"
          type="range"
          min={MIN_WEIGHT}
          max={MAX_WEIGHT}
          step={0.1}
          value={node.weight}
          onChange={(event) => store.updateNode(node.id, { weight: Number(event.target.value) })}
        />
      </div>
      <div className="pg-actions">
        <button
          type="button"
          className="button button-quiet button-danger"
          onClick={() => store.removeNode(node.id)}
        >
          <Trash2 aria-hidden="true" size={16} />
          Remove node
        </button>
      </div>
    </section>
  );
});

const ScratchNote = observer(function ScratchNote() {
  const store = usePersistentStore();
  const noteId = useId();
  return (
    <section className="pg-block" aria-labelledby={`${noteId}-heading`}>
      <h3 id={`${noteId}-heading`} className="pg-heading">
        Transient scratch note
      </h3>
      <label htmlFor={noteId} className="visually-hidden">
        Scratch note
      </label>
      <textarea
        id={noteId}
        className="pg-textarea"
        rows={3}
        placeholder="Type anything. It lives in the store but never reaches storage."
        value={store.transient.scratchNote}
        onChange={(event) => store.setScratchNote(event.target.value)}
      />
      <p className="pg-hint">
        <code>transient.scratchNote</code> is listed in <code>disallowList</code>, so it is stripped
        before every write and reset on rehydrate.
      </p>
    </section>
  );
});

const ScenarioLab = observer(function ScenarioLab() {
  const store = usePersistentStore();
  const status = useHydrationStatus();
  const [active, setActive] = useState<ScenarioMode | null>(null);
  const [busy, setBusy] = useState(false);
  const headingId = useId();

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  const handleScenario = (mode: ScenarioMode) => {
    setActive(mode);
    void run(() => injectScenario(mode));
  };

  const activeScenario = SCENARIOS.find((scenario) => scenario.mode === active);

  return (
    <section className="pg-block" aria-labelledby={headingId} aria-busy={busy || status.isHydrating}>
      <h3 id={headingId} className="pg-heading">
        Hydration scenarios
      </h3>
      <p className="pg-hint">
        Each scenario writes a payload straight into localStorage, then calls{' '}
        <code>control.rehydrate()</code>.
      </p>
      <Segmented
        label="Scenario to inject"
        value={active}
        options={SCENARIOS.map((scenario) => ({ value: scenario.mode, label: scenario.label }))}
        onChange={handleScenario}
        disabled={busy}
      />
      <p className="pg-scenario-note" aria-live="polite">
        {activeScenario ? activeScenario.description : 'Pick a scenario to see how v4 recovers.'}
      </p>
      <div className="pg-actions">
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => void run(rehydrateFromStorage)}
        >
          <RefreshCw aria-hidden="true" size={16} />
          Rehydrate
        </button>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => void run(flushToStorage)}
        >
          <Save aria-hidden="true" size={16} />
          Flush
        </button>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => void run(clearPersistedStorage)}
        >
          <Eraser aria-hidden="true" size={16} />
          Clear storage
        </button>
        <button
          type="button"
          className="button button-quiet"
          disabled={busy}
          onClick={() => {
            setActive(null);
            store.resetDefaults();
          }}
        >
          <RotateCcw aria-hidden="true" size={16} />
          Reset defaults
        </button>
      </div>
    </section>
  );
});

/**
 * Interactive playground for the real mst-persistent-store v4 site store.
 * Edits sync to the Three.js stage (via the shared store) and to localStorage.
 */
export const Playground = observer(function Playground() {
  return (
    <div className="playground">
      <NodeList />
      <NodeEditor />
      <ScratchNote />
      <ScenarioLab />
    </div>
  );
});

export default Playground;
