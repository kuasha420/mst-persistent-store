/**
 * Scroll parallax fallback for browsers without CSS scroll-driven animations.
 *
 * - Does nothing when `animation-timeline: view()` is supported (parallax.css handles it).
 * - Does nothing (and leaves content fully visible) under `prefers-reduced-motion: reduce`,
 *   and tears itself down if the user switches that preference on later.
 * - IntersectionObserver gates work: only scenes near the viewport are updated, and
 *   `.parallax-reveal` elements get `data-revealed="true"` once they enter.
 * - Writes only a CSS custom property (`--parallax-shift`) consumed by a `transform`.
 */

export interface ParallaxFallbackOptions {
  /** Root to search within. Defaults to `document`. */
  root?: ParentNode;
  /** Scene selector. Defaults to `.parallax-scene`. */
  sceneSelector?: string;
  /** Layer selector inside a scene. Defaults to `.parallax-layer`. */
  layerSelector?: string;
  /** Reveal selector. Defaults to `.parallax-reveal`. */
  revealSelector?: string;
  /** Force the fallback even if CSS scroll timelines are supported (testing). */
  force?: boolean;
}

/** Maximum shift in px at the scene's extremes, per depth. Negative moves against scroll. */
const DEPTH_SHIFT: Record<string, number> = {
  back: 48,
  mid: 24,
  near: -64,
};

const FALLBACK_CLASS = 'parallax-fallback';

export function supportsScrollTimeline(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('(animation-timeline: view()) and (animation-range: entry)')
  );
}

/**
 * Attach the fallback. Returns a cleanup function that removes every listener,
 * observer and inline style it created. Safe to call during SSR (returns a no-op).
 */
export function attachParallaxFallback(options: ParallaxFallbackOptions = {}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  if (!options.force && supportsScrollTimeline()) return () => {};
  if (typeof IntersectionObserver === 'undefined') return () => {};

  const root = options.root ?? document;
  const sceneSelector = options.sceneSelector ?? '.parallax-scene';
  const layerSelector = options.layerSelector ?? '.parallax-layer';
  const revealSelector = options.revealSelector ?? '.parallax-reveal';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let active = false;
  let frame = 0;
  let sceneObserver: IntersectionObserver | null = null;
  let revealObserver: IntersectionObserver | null = null;
  const visibleScenes = new Set<HTMLElement>();
  const touchedLayers = new Set<HTMLElement>();
  const touchedReveals = new Set<HTMLElement>();

  const update = () => {
    frame = 0;
    const viewport = window.innerHeight || document.documentElement.clientHeight;
    for (const scene of visibleScenes) {
      const rect = scene.getBoundingClientRect();
      // Progress from -1 (scene entering at bottom) to 1 (scene leaving at top), like `cover`.
      const total = rect.height + viewport;
      const progress = total > 0 ? ((viewport - rect.top) / total) * 2 - 1 : 0;
      const clamped = Math.max(-1, Math.min(1, progress));
      scene.querySelectorAll<HTMLElement>(layerSelector).forEach((layer) => {
        const depth = layer.dataset.depth ?? 'mid';
        const max = DEPTH_SHIFT[depth] ?? DEPTH_SHIFT.mid;
        layer.style.setProperty('--parallax-shift', `${(clamped * max).toFixed(2)}px`);
        if (depth === 'back') layer.style.setProperty('--parallax-scale', '1.04');
        touchedLayers.add(layer);
      });
    }
  };

  const schedule = () => {
    if (!frame && visibleScenes.size > 0) frame = requestAnimationFrame(update);
  };

  const enable = () => {
    if (active) return;
    active = true;
    document.documentElement.classList.add(FALLBACK_CLASS);

    sceneObserver = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          const scene = record.target as HTMLElement;
          if (record.isIntersecting) visibleScenes.add(scene);
          else visibleScenes.delete(scene);
        }
        schedule();
      },
      { rootMargin: '10% 0px' },
    );
    root.querySelectorAll<HTMLElement>(sceneSelector).forEach((scene) => sceneObserver?.observe(scene));

    revealObserver = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          if (!record.isIntersecting) continue;
          const el = record.target as HTMLElement;
          el.dataset.revealed = 'true';
          touchedReveals.add(el);
          revealObserver?.unobserve(el);
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.1 },
    );
    root.querySelectorAll<HTMLElement>(revealSelector).forEach((el) => revealObserver?.observe(el));

    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
  };

  const disable = () => {
    if (!active) return;
    active = false;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    sceneObserver?.disconnect();
    revealObserver?.disconnect();
    sceneObserver = null;
    revealObserver = null;
    visibleScenes.clear();
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    touchedLayers.forEach((layer) => {
      layer.style.removeProperty('--parallax-shift');
      layer.style.removeProperty('--parallax-scale');
    });
    touchedLayers.clear();
    touchedReveals.forEach((el) => {
      delete el.dataset.revealed;
    });
    touchedReveals.clear();
    document.documentElement.classList.remove(FALLBACK_CLASS);
  };

  const onPreferenceChange = () => {
    if (reducedMotion.matches) disable();
    else enable();
  };

  if (!reducedMotion.matches) enable();
  reducedMotion.addEventListener('change', onPreferenceChange);

  return () => {
    reducedMotion.removeEventListener('change', onPreferenceChange);
    disable();
  };
}
