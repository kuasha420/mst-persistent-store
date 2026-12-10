import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import type { HydrationStatus } from 'mst-persistent-store';
import {
  ArrowDownRight,
  BookOpen,
  Check,
  Copy,
  Moon,
  Sparkles,
  Sun,
  Terminal,
  Zap,
} from 'lucide-react';
import {
  SCHEMA_VERSION,
  flushToStorage,
  useHydrationStatus,
  usePersistentStore,
  useStoragePulseEvent,
  type StoragePulseDirection,
} from './store/siteStore';
import { StateTreeCanvas, type StateTreeNode, type StateTreeTheme } from './components/StateTreeCanvas';
import { Playground } from './components/Playground';
import { LiveStorageInspector } from './components/LiveStorageInspector';
import { SetupConfigurator } from './components/SetupConfigurator';
import { InfoDialogs, type InfoDialogKind } from './components/InfoDialogs';
import { attachParallaxFallback } from './utils/parallaxFallback';

const INSTALL_COMMAND = 'yarn add mst-persistent-store mobx-state-tree';

const HERO_STATUS_LABELS: Record<HydrationStatus, string> = {
  idle: 'Idle',
  hydrating: 'Hydrating',
  hydrated: 'Hydrated',
  partial: 'Partial',
  error: 'Error',
};

interface HeroCanvasBridgeProps {
  nodes: ReadonlyArray<StateTreeNode>;
  selectedId: string | null;
  onSelectNode: (id: string) => void;
  theme: StateTreeTheme;
  hydrationPulse: number;
  pulseDirection: StoragePulseDirection;
  registerScrollListener: (listener: ((progress: number) => void) | null) => void;
}

function HeroCanvasBridge({
  nodes,
  selectedId,
  onSelectNode,
  theme,
  hydrationPulse,
  pulseDirection,
  registerScrollListener,
}: HeroCanvasBridgeProps) {
  const [scrollProgress, setScrollProgress] = useState(0);

  useEffect(() => {
    registerScrollListener(setScrollProgress);
    return () => registerScrollListener(null);
  }, [registerScrollListener]);

  return (
    <div className="hero-canvas-layer">
      <StateTreeCanvas
        variant="hero"
        nodes={nodes}
        selectedId={selectedId}
        onSelectNode={onSelectNode}
        theme={theme}
        hydrationPulse={hydrationPulse}
        pulseDirection={pulseDirection}
        scrollProgress={scrollProgress}
        label="Interactive crystal state tree driven by the live MobX-State-Tree store"
      />
    </div>
  );
}

export const App = observer(function App() {
  const store = usePersistentStore();
  const pulseEvent = useStoragePulseEvent();
  const hydration = useHydrationStatus();
  const [isScrolled, setIsScrolled] = useState(false);
  const [activeDialog, setActiveDialog] = useState<InfoDialogKind | null>(null);
  const [copiedInstall, setCopiedInstall] = useState(false);
  const [isFlushing, setIsFlushing] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const heroScrollListenerRef = useRef<((progress: number) => void) | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = store.theme;
  }, [store.theme]);

  useEffect(() => {
    return attachParallaxFallback({
      onHeroScroll: (progress) => {
        heroScrollListenerRef.current?.(progress);
      },
    });
  }, []);

  useEffect(() => {
    const updateScrolled = () => {
      setIsScrolled(window.scrollY > 24);
    };
    updateScrolled();
    window.addEventListener('scroll', updateScrolled, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateScrolled);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyInstall = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_COMMAND);
      setCopiedInstall(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedInstall(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts; ignore silently.
    }
  };

  const handleFlush = async () => {
    if (isFlushing) return;
    setIsFlushing(true);
    try {
      await flushToStorage();
    } finally {
      setIsFlushing(false);
    }
  };

  const nodes = store.nodeList;
  const selectedId = store.selectedId;
  const selectedNode = store.selectedNode;

  return (
    <>
      <header className={`site-header${isScrolled ? ' is-scrolled' : ''}`}>
        <div className="site-header-inner">
          <a href="#top" className="brand-wordmark">
            mst-persistent-store
          </a>

          <nav className="site-nav" aria-label="Primary">
            <a href="#playground" className="site-nav-link">
              Playground
            </a>
            <a href="#setup" className="site-nav-link">
              Setup
            </a>
            <a href="#resources" className="site-nav-link">
              Resources
            </a>
            <button
              type="button"
              className="theme-toggle"
              onClick={() => store.toggleTheme()}
              aria-label={store.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {store.theme === 'dark' ? (
                <>
                  <Sun size={15} aria-hidden="true" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon size={15} aria-hidden="true" />
                  <span>Dark</span>
                </>
              )}
            </button>
          </nav>
        </div>
      </header>

      <main id="top">
        <section className="hero parallax-scene" aria-labelledby="hero-title">
          <img
            className="hero-scene-img"
            src={`${import.meta.env.BASE_URL}assets/hero-scene.png`}
            alt=""
          />
          <div className="hero-scrim" aria-hidden="true" />

          <HeroCanvasBridge
            nodes={nodes}
            selectedId={selectedId}
            onSelectNode={(id) => store.selectNode(id)}
            theme={store.theme}
            hydrationPulse={pulseEvent.count}
            pulseDirection={pulseEvent.direction}
            registerScrollListener={(listener) => {
              heroScrollListenerRef.current = listener;
            }}
          />

          <img
            className="hero-near-layer"
            src={`${import.meta.env.BASE_URL}assets/hero-near.png`}
            alt=""
          />

          <div className="hero-stage">
            <div className="hero-sky-band">
              <h1 id="hero-title" className="hero-title">
                State that stays rooted.
              </h1>
              <p className="hero-subtitle">
                Zero-dependency persistence, surgical partial hydration, and schema migrations for
                MobX-State-Tree.
              </p>
            </div>

            <div className="hero-open-window" aria-hidden="true" />

            <div className="hero-horizon-bar">
              <div className="hero-actions">
                <a href="#playground" className="btn-primary">
                  <span>Open playground</span>
                  <ArrowDownRight size={16} aria-hidden="true" />
                </a>

                <button
                  type="button"
                  className="hero-install-cmd"
                  onClick={handleCopyInstall}
                  aria-label={copiedInstall ? 'Install command copied' : 'Copy install command'}
                >
                  <Terminal size={14} aria-hidden="true" />
                  <code>{INSTALL_COMMAND}</code>
                  {copiedInstall ? (
                    <Check size={14} aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                </button>
              </div>

              <div className="hero-telemetry" aria-label="Live store telemetry">
                <div className="hero-telemetry-cell">
                  <span className="hero-telemetry-label">Store</span>
                  <span className="hero-telemetry-value" data-status={hydration.status}>
                    {HERO_STATUS_LABELS[hydration.status]} · v{SCHEMA_VERSION}
                  </span>
                </div>

                <div className="hero-telemetry-cell">
                  <span className="hero-telemetry-label">Nodes</span>
                  <span className="hero-telemetry-value mono">{nodes.length}</span>
                </div>

                <div className="hero-telemetry-cell hero-telemetry-cell--node">
                  <span className="hero-telemetry-label">Click any crystal</span>
                  <span className="hero-telemetry-value">
                    {selectedNode ? selectedNode.label : 'None selected'}
                  </span>
                </div>

                <div className="hero-telemetry-action">
                  <button
                    type="button"
                    className="hero-flush-btn"
                    onClick={handleFlush}
                    disabled={isFlushing}
                  >
                    <Zap size={14} aria-hidden="true" />
                    <span>{isFlushing ? 'Flushing...' : 'Flush'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          id="playground"
          className="chapter parallax-scene"
          aria-labelledby="playground-heading"
        >
          <img
            className="parallax-layer chapter-backdrop-img"
            data-depth="back"
            src={`${import.meta.env.BASE_URL}assets/chapter-hydration.png`}
            alt=""
          />
          <div className="chapter-backdrop-scrim" aria-hidden="true" />

          <div className="chapter-inner">
            <header className="chapter-header parallax-reveal">
              <h2 id="playground-heading">Live state tree playground</h2>
              <p>
                Edit nodes, inspect localStorage writes, and test recovery from corrupt or legacy
                snapshots.
              </p>
            </header>

            <div className="playground-layout">
              <div className="playground-visual-pane">
                <div className="playground-canvas-wrap">
                  <StateTreeCanvas
                    variant="playground"
                    nodes={nodes}
                    selectedId={selectedId}
                    onSelectNode={(id) => store.selectNode(id)}
                    theme={store.theme}
                    hydrationPulse={pulseEvent.count}
                    pulseDirection={pulseEvent.direction}
                    label="Live state tree stage synchronized with playground edits"
                  />
                </div>
                <div className="playground-visual-meta">
                  <div className="playground-visual-legend" aria-label="Node kind legend">
                    <span className="legend-item">
                      <span className="legend-swatch legend-swatch--persisted" aria-hidden="true" />
                      Persisted
                    </span>
                    <span className="legend-item">
                      <span className="legend-swatch legend-swatch--derived" aria-hidden="true" />
                      Derived
                    </span>
                    <span className="legend-item">
                      <span className="legend-swatch legend-swatch--migrated" aria-hidden="true" />
                      Migrated
                    </span>
                  </div>
                  <span>{nodes.length} nodes</span>
                </div>
              </div>

              <div className="playground-work-stack">
                <Playground />
                <LiveStorageInspector />
              </div>
            </div>
          </div>
        </section>

        <section
          id="setup"
          className="chapter chapter--elevated"
          aria-labelledby="setup-heading"
        >
          <div className="chapter-inner">
            <header className="chapter-header parallax-reveal">
              <h2 id="setup-heading">Configure for your stack</h2>
              <p>
                Select your framework, storage adapter, and v4 options to generate a ready store
                module.
              </p>
            </header>

            <SetupConfigurator />
          </div>
        </section>

        <section
          id="resources"
          className="chapter finale-stage parallax-scene"
          aria-labelledby="resources-heading"
        >
          <img
            className="parallax-layer chapter-backdrop-img"
            data-depth="back"
            src={`${import.meta.env.BASE_URL}assets/chapter-finale.png`}
            alt=""
          />
          <div className="chapter-backdrop-scrim chapter-backdrop-scrim--finale" aria-hidden="true" />

          <div className="chapter-inner">
            <div className="finale-content parallax-reveal">
              <h2 id="resources-heading">Upgrade or scaffold with confidence</h2>
              <p>
                Review the v3 to v4 migration guide or install the official agent skills into your
                coding assistant.
              </p>
              <div className="finale-actions">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setActiveDialog('migration')}
                >
                  <BookOpen size={16} aria-hidden="true" />
                  <span>Migration guide</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setActiveDialog('skills')}
                >
                  <Sparkles size={16} aria-hidden="true" />
                  <span>Agent skills</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="site-footer-inner">
          <span>mst-persistent-store v4.0.0</span>
          <div className="site-footer-links">
            <a
              href="https://github.com/kuasha420/mst-persistent-store"
              target="_blank"
              rel="noreferrer noopener"
            >
              GitHub
            </a>
            <a
              href="https://github.com/kuasha420/mst-persistent-store/blob/develop/LICENSE"
              target="_blank"
              rel="noreferrer noopener"
            >
              MIT License
            </a>
          </div>
        </div>
      </footer>

      <InfoDialogs activeDialog={activeDialog} onClose={() => setActiveDialog(null)} />
    </>
  );
});

export default App;
