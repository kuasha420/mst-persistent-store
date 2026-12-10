/**
 * Cohesive 2.5D hero camera driver + scroll parallax fallback.
 *
 * - Hero camera (`--hero-scroll`, `--ptr-x`, `--ptr-y`): runs with smooth rAF lerp
 *   on desktop fine-pointer devices so `hero-scene`, `StateTreeCanvas`, and `hero-near`
 *   move in lockstep. Disabled under `prefers-reduced-motion: reduce`; pointer tracking
 *   is also disabled under `pointer: coarse`.
 * - Below-the-fold scroll fallback: does nothing when `animation-timeline: view()` is
 *   supported (`parallax.css` handles it natively), and uses IntersectionObserver to
 *   drive `--parallax-shift` and `data-revealed` otherwise.
 */

export interface ParallaxFallbackOptions {
  /** Root to search within. Defaults to `document`. */
  root?: ParentNode;
  /** Hero container selector. Defaults to `.hero`. */
  heroSelector?: string;
  /** Scene selector. Defaults to `.parallax-scene`. */
  sceneSelector?: string;
  /** Layer selector inside a scene. Defaults to `.parallax-layer`. */
  layerSelector?: string;
  /** Reveal selector. Defaults to `.parallax-reveal`. */
  revealSelector?: string;
  /** Optional callback receiving the lerped hero scroll progress (`0..1`). */
  onHeroScroll?: (progress: number) => void;
  /** Force the below-the-fold fallback even if CSS scroll timelines are supported. */
  force?: boolean;
}

const DEPTH_SHIFT: Record<string, { value: number; unit: 'px' | '%' }> = {
  back: { value: 14, unit: '%' },
  mid: { value: 6, unit: '%' },
  near: { value: -64, unit: 'px' },
};

const FALLBACK_CLASS = 'parallax-fallback';
const LERP_SPEED = 9;
const SETTLE_EPSILON = 0.0004;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function supportsScrollTimeline(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('(animation-timeline: view()) and (animation-range: entry)')
  );
}

/**
 * Attach the hero camera driver and (when needed) the scroll-timeline fallback.
 * Returns a cleanup function that removes every listener, observer, and CSS variable.
 */
export function attachParallaxFallback(options: ParallaxFallbackOptions = {}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  const root = options.root ?? document;
  const heroSelector = options.heroSelector ?? '.hero';
  const sceneSelector = options.sceneSelector ?? '.parallax-scene';
  const layerSelector = options.layerSelector ?? '.parallax-layer';
  const revealSelector = options.revealSelector ?? '.parallax-reveal';
  const useFallback = options.force || !supportsScrollTimeline();

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarsePointer = window.matchMedia('(pointer: coarse)');
  const rootStyle = document.documentElement.style;

  let active = false;

  // Hero camera lerp state
  let heroFrame = 0;
  let lastTick = 0;
  let targetScroll = 0;
  let targetPtrX = 0;
  let targetPtrY = 0;
  let curScroll = 0;
  let curPtrX = 0;
  let curPtrY = 0;
  let lastReportedScroll = -1;

  // Fallback observer state
  let fallbackFrame = 0;
  let sceneObserver: IntersectionObserver | null = null;
  let revealObserver: IntersectionObserver | null = null;
  const visibleScenes = new Set<HTMLElement>();
  const touchedLayers = new Set<HTMLElement>();
  const touchedReveals = new Set<HTMLElement>();

  const computeHeroScrollTarget = () => {
    const hero = root.querySelector<HTMLElement>(heroSelector);
    if (!hero) {
      targetScroll = 0;
      return;
    }
    const rect = hero.getBoundingClientRect();
    const travel = Math.max(1, rect.height);
    targetScroll = clamp(-rect.top / travel, 0, 1);
  };

  const writeHeroVars = (scroll: number, ptrX: number, ptrY: number) => {
    rootStyle.setProperty('--hero-scroll', scroll.toFixed(4));
    rootStyle.setProperty('--ptr-x', ptrX.toFixed(4));
    rootStyle.setProperty('--ptr-y', ptrY.toFixed(4));
    if (options.onHeroScroll && Math.abs(scroll - lastReportedScroll) > 0.0002) {
      lastReportedScroll = scroll;
      options.onHeroScroll(scroll);
    }
  };

  const stepHero = (timestamp: number) => {
    heroFrame = 0;
    if (!active) return;

    const dt = lastTick ? Math.min(0.05, (timestamp - lastTick) / 1000) : 1 / 60;
    lastTick = timestamp;
    const alpha = 1 - Math.exp(-dt * LERP_SPEED);

    curScroll += (targetScroll - curScroll) * alpha;
    curPtrX += (targetPtrX - curPtrX) * alpha;
    curPtrY += (targetPtrY - curPtrY) * alpha;

    const settled =
      Math.abs(targetScroll - curScroll) < SETTLE_EPSILON &&
      Math.abs(targetPtrX - curPtrX) < SETTLE_EPSILON &&
      Math.abs(targetPtrY - curPtrY) < SETTLE_EPSILON;

    if (settled) {
      curScroll = targetScroll;
      curPtrX = targetPtrX;
      curPtrY = targetPtrY;
      lastTick = 0;
    }

    writeHeroVars(curScroll, curPtrX, curPtrY);

    if (!settled) {
      heroFrame = requestAnimationFrame(stepHero);
    }
  };

  const scheduleHero = () => {
    if (!active || heroFrame) return;
    lastTick = 0;
    heroFrame = requestAnimationFrame(stepHero);
  };

  const onHeroScrollEvent = () => {
    computeHeroScrollTarget();
    scheduleHero();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (coarsePointer.matches) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    targetPtrX = clamp((event.clientX / width) * 2 - 1, -1, 1);
    targetPtrY = clamp((event.clientY / height) * 2 - 1, -1, 1);
    scheduleHero();
  };

  const onPointerLeave = () => {
    targetPtrX = 0;
    targetPtrY = 0;
    scheduleHero();
  };

  const onCoarseChange = () => {
    if (coarsePointer.matches) {
      targetPtrX = 0;
      targetPtrY = 0;
      scheduleHero();
    }
  };

  const updateFallback = () => {
    fallbackFrame = 0;
    const viewport = window.innerHeight || document.documentElement.clientHeight;
    for (const scene of visibleScenes) {
      const rect = scene.getBoundingClientRect();
      const total = rect.height + viewport;
      const progress = total > 0 ? ((viewport - rect.top) / total) * 2 - 1 : 0;
      const clamped = clamp(progress, -1, 1);
      scene.querySelectorAll<HTMLElement>(layerSelector).forEach((layer) => {
        const depth = layer.dataset.depth ?? 'mid';
        const cfg = DEPTH_SHIFT[depth] ?? DEPTH_SHIFT.mid;
        layer.style.setProperty('--parallax-shift', `${(clamped * cfg.value).toFixed(2)}${cfg.unit}`);
        if (depth === 'back') layer.style.setProperty('--parallax-scale', '1.06');
        touchedLayers.add(layer);
      });
    }
  };

  const scheduleFallback = () => {
    if (!fallbackFrame && visibleScenes.size > 0) {
      fallbackFrame = requestAnimationFrame(updateFallback);
    }
  };

  const enable = () => {
    if (active) return;
    active = true;

    computeHeroScrollTarget();
    curScroll = targetScroll;
    curPtrX = 0;
    curPtrY = 0;
    lastReportedScroll = -1;
    writeHeroVars(curScroll, curPtrX, curPtrY);

    window.addEventListener('scroll', onHeroScrollEvent, { passive: true });
    window.addEventListener('resize', onHeroScrollEvent, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    coarsePointer.addEventListener('change', onCoarseChange);

    if (useFallback && typeof IntersectionObserver !== 'undefined') {
      document.documentElement.classList.add(FALLBACK_CLASS);

      sceneObserver = new IntersectionObserver(
        (records) => {
          for (const record of records) {
            const scene = record.target as HTMLElement;
            if (record.isIntersecting) visibleScenes.add(scene);
            else visibleScenes.delete(scene);
          }
          scheduleFallback();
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

      window.addEventListener('scroll', scheduleFallback, { passive: true });
      window.addEventListener('resize', scheduleFallback, { passive: true });
    }
  };

  const disable = () => {
    if (!active) return;
    active = false;

    if (heroFrame) cancelAnimationFrame(heroFrame);
    heroFrame = 0;
    window.removeEventListener('scroll', onHeroScrollEvent);
    window.removeEventListener('resize', onHeroScrollEvent);
    window.removeEventListener('pointermove', onPointerMove);
    document.documentElement.removeEventListener('pointerleave', onPointerLeave);
    coarsePointer.removeEventListener('change', onCoarseChange);

    rootStyle.removeProperty('--hero-scroll');
    rootStyle.removeProperty('--ptr-x');
    rootStyle.removeProperty('--ptr-y');
    if (options.onHeroScroll) {
      lastReportedScroll = 0;
      options.onHeroScroll(0);
    }

    if (fallbackFrame) cancelAnimationFrame(fallbackFrame);
    fallbackFrame = 0;
    sceneObserver?.disconnect();
    revealObserver?.disconnect();
    sceneObserver = null;
    revealObserver = null;
    visibleScenes.clear();
    window.removeEventListener('scroll', scheduleFallback);
    window.removeEventListener('resize', scheduleFallback);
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
