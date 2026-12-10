import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { ArrowDownRight, BookOpen, Moon, Sparkles, Sun } from 'lucide-react';
import {
  usePersistentStore,
  useStoragePulse,
} from './store/siteStore';
import { StateTreeCanvas } from './components/StateTreeCanvas';
import { Playground } from './components/Playground';
import { LiveStorageInspector } from './components/LiveStorageInspector';
import { SetupConfigurator } from './components/SetupConfigurator';
import { InfoDialogs, type InfoDialogKind } from './components/InfoDialogs';
import { attachParallaxFallback } from './utils/parallaxFallback';

export const App = observer(function App() {
  const store = usePersistentStore();
  const hydrationPulse = useStoragePulse();
  const [isScrolled, setIsScrolled] = useState(false);
  const [activeDialog, setActiveDialog] = useState<InfoDialogKind | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = store.theme;
  }, [store.theme]);

  useEffect(() => {
    return attachParallaxFallback();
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

  const nodes = store.nodeList;
  const selectedId = store.selectedId;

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
            className="parallax-layer hero-scene-img"
            data-depth="back"
            src="/assets/hero-scene.png"
            alt=""
          />
          <div className="hero-scrim" aria-hidden="true" />

          <img
            className="parallax-layer hero-near-layer"
            data-depth="near"
            src="/assets/hero-near.png"
            alt=""
          />

          <div className="hero-stage">
            <div className="hero-display-layer parallax-hero-exit">
              <h1 id="hero-title" className="hero-title">
                State that stays rooted.
              </h1>
            </div>

            <div className="hero-canvas-wrap parallax-hero-exit">
              <StateTreeCanvas
                nodes={nodes}
                selectedId={selectedId}
                theme={store.theme}
                hydrationPulse={hydrationPulse}
                label="Interactive crystal state tree driven by the live MobX-State-Tree store"
              />
            </div>

            <div className="hero-cta-layer">
              <p className="hero-subtitle">
                Zero-dependency persistence, surgical partial hydration, and schema migrations for
                MobX-State-Tree.
              </p>
              <a href="#playground" className="btn-primary">
                <span>Open playground</span>
                <ArrowDownRight size={16} aria-hidden="true" />
              </a>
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
            src="/assets/chapter-hydration.png"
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
                    nodes={nodes}
                    selectedId={selectedId}
                    theme={store.theme}
                    hydrationPulse={hydrationPulse}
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
            src="/assets/chapter-finale.png"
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
              href="https://github.com/kuasha420/mst-persistent-store/blob/feat/v4/LICENSE"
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
