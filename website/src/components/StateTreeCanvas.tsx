import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type StateTreeNodeKind = 'persisted' | 'derived' | 'migrated';
export type StateTreeTheme = 'dark' | 'light';

export interface StateTreeNode {
  id: string;
  label: string;
  kind: StateTreeNodeKind;
  weight: number;
}

export interface StateTreeCanvasProps {
  /** Live tree nodes. MST arrays are fine; the component reads each node's fields during render. */
  nodes: ReadonlyArray<StateTreeNode>;
  selectedId: string | null;
  theme: StateTreeTheme;
  /** Increment on every hydrate / write to trigger a calm ripple. */
  hydrationPulse: number;
  className?: string;
  /** Accessible description override. */
  label?: string;
}

interface Palette {
  kinds: Record<StateTreeNodeKind, string>;
  root: string;
  core: string;
  filament: string;
  halo: string;
  ripple: string;
  mote: string;
  edges: string;
  exposure: number;
  ambient: number;
  key: number;
  rim: number;
  emissive: number;
  haloBlending: THREE.Blending;
  haloBase: number;
  haloSelected: number;
}

const PALETTES: Record<StateTreeTheme, Palette> = {
  dark: {
    kinds: { persisted: '#68c3b7', derived: '#b9d3dc', migrated: '#e2b77a' },
    root: '#9ad9cf',
    core: '#68c3b7',
    filament: '#8fd0c6',
    halo: '#bdeee6',
    ripple: '#7fd6ca',
    mote: '#cfe9e5',
    edges: '#c8f1ea',
    exposure: 1.05,
    ambient: 0.35,
    key: 1.6,
    rim: 1.1,
    emissive: 0.22,
    haloBlending: THREE.AdditiveBlending,
    haloBase: 0.16,
    haloSelected: 0.85,
  },
  light: {
    kinds: { persisted: '#2f8f83', derived: '#6f95a3', migrated: '#c0864a' },
    root: '#4aa397',
    core: '#2f8f83',
    filament: '#4f9f95',
    halo: '#6fc2b6',
    ripple: '#3f9c90',
    mote: '#5d8c87',
    edges: '#2f7f75',
    exposure: 0.95,
    ambient: 0.65,
    key: 1.2,
    rim: 0.6,
    emissive: 0.1,
    haloBlending: THREE.NormalBlending,
    haloBase: 0.12,
    haloSelected: 0.55,
  },
};

const ROOT_POSITION = new THREE.Vector3(0, -1.0, 0);
const ROOT_TOP = new THREE.Vector3(0, -0.4, 0);
const RIPPLE_DURATION = 2.8;
const GROW_DURATION = 1.3;
const MAX_PIXEL_RATIO = 2;

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stable, id-derived position so adding or removing nodes never shuffles the others. */
function layoutFor(id: string): THREE.Vector3 {
  const h = hashString(id);
  const a = (h & 0xffff) / 0xffff;
  const b = ((h >>> 16) & 0xff) / 0xff;
  const c = ((h >>> 24) & 0xff) / 0xff;
  const angle = a * Math.PI * 2;
  const radius = 1.15 + b * 1.25;
  const y = c * 1.05;
  return new THREE.Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
}

function sizeForWeight(weight: number): number {
  const w = Number.isFinite(weight) ? THREE.MathUtils.clamp(weight, 0.1, 10) : 1;
  return 0.11 + Math.sqrt(w) * 0.085;
}

function easeOutCubic(x: number): number {
  return 1 - Math.pow(1 - x, 3);
}

/** Smooth bump in [0, 1] that peaks around x = 0.25. */
function pulseEnvelope(x: number): number {
  if (x <= 0 || x >= 1) return 0;
  return Math.sin(Math.PI * Math.pow(x, 0.6)) * (1 - x);
}

function supportsWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    return Boolean(probe.getContext('webgl2') ?? probe.getContext('webgl'));
  } catch {
    return false;
  }
}

function createHaloTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface NodeEntry {
  id: string;
  kind: StateTreeNodeKind;
  weight: number;
  base: THREE.Vector3;
  phase: number;
  group: THREE.Group;
  crystal: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
  halo: THREE.Sprite;
  filament: THREE.Mesh<THREE.TubeGeometry, THREE.MeshStandardMaterial>;
  bornAt: number;
  selectAmount: number;
}

interface Ripple {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  startedAt: number;
}

interface SceneApi {
  setNodes(nodes: ReadonlyArray<StateTreeNode>): void;
  setSelected(id: string | null): void;
  setTheme(theme: StateTreeTheme): void;
  pulse(): void;
  dispose(): void;
}

interface SceneOptions {
  theme: StateTreeTheme;
  initialNodes: ReadonlyArray<StateTreeNode>;
  initialSelectedId: string | null;
  onContextLost: () => void;
}

function createStateTreeScene(container: HTMLElement, options: SceneOptions): SceneApi {
  const canvas = document.createElement('canvas');
  canvas.className = 'state-tree-canvas__surface';
  canvas.setAttribute('aria-hidden', 'true');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'low-power',
  });
  container.appendChild(canvas);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnvironment = new RoomEnvironment();
  const envTarget = pmrem.fromScene(roomEnvironment, 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.55;

  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 60);
  const lookTarget = new THREE.Vector3(0, 0.05, 0);

  const ambient = new THREE.AmbientLight(0xffffff, 0.4);
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(3, 5, 4);
  const rim = new THREE.DirectionalLight(0xbfe8e2, 1);
  rim.position.set(-4, 2, -3);
  scene.add(ambient, key, rim);

  // Pivot receives pointer tilt; tree receives ambient rotation.
  const pivot = new THREE.Group();
  const tree = new THREE.Group();
  pivot.add(tree);
  scene.add(pivot);

  // Shared resources.
  const haloTexture = createHaloTexture();
  const crystalGeometries: Record<StateTreeNodeKind, THREE.BufferGeometry> = {
    persisted: new THREE.OctahedronGeometry(1, 0).scale(0.85, 1.25, 0.85),
    derived: new THREE.IcosahedronGeometry(1, 0),
    migrated: new THREE.DodecahedronGeometry(0.95, 0),
  };

  // Root crystal: translucent faceted octahedron with a soft inner core and crisp edges.
  const rootGeometry = new THREE.OctahedronGeometry(0.56, 0).scale(1, 1.25, 1);
  const rootMaterial = new THREE.MeshPhysicalMaterial({
    roughness: 0.08,
    metalness: 0,
    transmission: 0.9,
    thickness: 1.1,
    ior: 1.45,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    iridescence: 0.35,
    iridescenceIOR: 1.3,
    flatShading: true,
    transparent: true,
    opacity: 0.92,
  });
  const root = new THREE.Mesh(rootGeometry, rootMaterial);
  root.position.copy(ROOT_POSITION);

  const coreGeometry = new THREE.OctahedronGeometry(0.18, 0).scale(1, 1.25, 1);
  const coreMaterial = new THREE.MeshStandardMaterial({ roughness: 0.4, emissiveIntensity: 0.8 });
  const core = new THREE.Mesh(coreGeometry, coreMaterial);
  core.position.copy(ROOT_POSITION);

  const edgesGeometry = new THREE.EdgesGeometry(rootGeometry);
  const edgesMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.35 });
  const edges = new THREE.LineSegments(edgesGeometry, edgesMaterial);
  edges.position.copy(ROOT_POSITION);

  const rootHaloMaterial = new THREE.SpriteMaterial({
    map: haloTexture,
    transparent: true,
    depthWrite: false,
    opacity: 0.22,
  });
  const rootHalo = new THREE.Sprite(rootHaloMaterial);
  rootHalo.position.copy(ROOT_POSITION);
  rootHalo.scale.setScalar(2.4);

  tree.add(rootHalo, root, core, edges);

  // Pulse ripples: a small pool of horizontal rings expanding from the root.
  const rippleGeometry = new THREE.RingGeometry(0.96, 1, 128);
  rippleGeometry.rotateX(-Math.PI / 2);
  const ripples: Ripple[] = [];
  for (let i = 0; i < 3; i++) {
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(rippleGeometry, material);
    mesh.position.set(0, ROOT_POSITION.y - 0.35, 0);
    mesh.visible = false;
    tree.add(mesh);
    ripples.push({ mesh, startedAt: -Infinity });
  }

  // Ambient motes drifting around the tree.
  const moteCount = 90;
  const motePositions = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    const h = hashString(`mote-${i}`);
    const r = 1.4 + ((h & 0xff) / 0xff) * 2.8;
    const theta = (((h >>> 8) & 0xfff) / 0xfff) * Math.PI * 2;
    const y = -1.3 + (((h >>> 20) & 0xff) / 0xff) * 3.1;
    motePositions[i * 3] = Math.cos(theta) * r;
    motePositions[i * 3 + 1] = y;
    motePositions[i * 3 + 2] = Math.sin(theta) * r;
  }
  const moteGeometry = new THREE.BufferGeometry();
  moteGeometry.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMaterial = new THREE.PointsMaterial({
    size: 0.05,
    map: haloTexture,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const motes = new THREE.Points(moteGeometry, moteMaterial);
  scene.add(motes);

  // State.
  const entries = new Map<string, NodeEntry>();
  let palette = PALETTES[options.theme];
  let selectedId: string | null = options.initialSelectedId;
  let rootGlow = 0;
  let frame = 0;
  let lastFrame = 0;
  let inView = true;
  let pageVisible = document.visibilityState !== 'hidden';
  let disposed = false;
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;
  const finePointerQuery = window.matchMedia('(pointer: fine)');
  const tiltTarget = new THREE.Vector2();
  const tilt = new THREE.Vector2();

  const now = () => performance.now() / 1000;
  const shouldAnimate = () => !disposed && inView && pageVisible && !reducedMotion;

  function applyPalette() {
    renderer.toneMappingExposure = palette.exposure;
    ambient.intensity = palette.ambient;
    key.intensity = palette.key;
    rim.intensity = palette.rim;
    rootMaterial.color.set(palette.root);
    rootMaterial.attenuationColor.set(palette.root);
    coreMaterial.color.set(palette.core);
    coreMaterial.emissive.set(palette.core);
    edgesMaterial.color.set(palette.edges);
    rootHaloMaterial.color.set(palette.halo);
    rootHaloMaterial.blending = palette.haloBlending;
    rootHaloMaterial.needsUpdate = true;
    moteMaterial.color.set(palette.mote);
    moteMaterial.blending = palette.haloBlending;
    moteMaterial.needsUpdate = true;
    for (const ripple of ripples) ripple.mesh.material.color.set(palette.ripple);
    for (const entry of entries.values()) paintEntry(entry);
  }

  function paintEntry(entry: NodeEntry) {
    const tint = palette.kinds[entry.kind];
    entry.crystal.material.color.set(tint);
    entry.crystal.material.emissive.set(tint);
    entry.crystal.material.attenuationColor.set(tint);
    const haloMaterial = entry.halo.material;
    haloMaterial.color.set(tint).lerp(new THREE.Color(palette.halo), 0.4);
    haloMaterial.blending = palette.haloBlending;
    haloMaterial.needsUpdate = true;
    entry.filament.material.color.set(palette.filament);
    entry.filament.material.emissive.set(palette.filament);
  }

  function buildFilament(target: THREE.Vector3) {
    const control = new THREE.Vector3(
      target.x * 0.14,
      (ROOT_TOP.y + target.y) / 2 + 0.34,
      target.z * 0.14,
    );
    const curve = new THREE.QuadraticBezierCurve3(ROOT_TOP.clone(), control, target.clone());
    return new THREE.TubeGeometry(curve, 56, 0.016, 8, false);
  }

  function createEntry(node: StateTreeNode, bornAt: number): NodeEntry {
    const base = layoutFor(node.id);
    const crystal = new THREE.Mesh(
      crystalGeometries[node.kind],
      new THREE.MeshPhysicalMaterial({
        roughness: 0.14,
        metalness: 0,
        transmission: 0.55,
        thickness: 0.6,
        ior: 1.5,
        clearcoat: 0.8,
        clearcoatRoughness: 0.15,
        flatShading: true,
        transparent: true,
        opacity: 0.95,
        emissiveIntensity: palette.emissive,
      }),
    );
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: haloTexture, transparent: true, depthWrite: false, opacity: 0 }),
    );
    const group = new THREE.Group();
    group.position.copy(base);
    group.add(halo, crystal);

    const filament = new THREE.Mesh(
      buildFilament(base),
      new THREE.MeshStandardMaterial({
        roughness: 0.25,
        metalness: 0.05,
        transparent: true,
        opacity: 0.5,
        emissiveIntensity: 0.2,
        depthWrite: false,
      }),
    );

    const entry: NodeEntry = {
      id: node.id,
      kind: node.kind,
      weight: node.weight,
      base,
      phase: (hashString(node.id) % 1000) / 159.15,
      group,
      crystal,
      halo,
      filament,
      bornAt,
      selectAmount: 0,
    };
    paintEntry(entry);
    tree.add(filament, group);
    return entry;
  }

  function disposeEntry(entry: NodeEntry) {
    tree.remove(entry.group, entry.filament);
    entry.crystal.material.dispose();
    entry.halo.material.dispose();
    entry.filament.geometry.dispose();
    entry.filament.material.dispose();
  }

  function update(t: number, dt: number, settle: boolean) {
    const k = settle ? 1 : 1 - Math.exp(-dt * 4);

    if (settle) {
      tree.rotation.y = 0.55;
      tilt.set(0, 0);
    } else {
      tree.rotation.y += dt * 0.07;
      tilt.lerp(tiltTarget, 1 - Math.exp(-dt * 2.5));
    }
    pivot.rotation.x = tilt.y * 0.12;
    pivot.rotation.z = -tilt.x * 0.08;
    motes.rotation.y = settle ? 0 : motes.rotation.y - dt * 0.015;

    // Ripples and global pulse energy.
    let pulseEnergy = 0;
    let latestAge = Infinity;
    for (const ripple of ripples) {
      const age = (t - ripple.startedAt) / RIPPLE_DURATION;
      if (age < 0 || age >= 1 || settle) {
        ripple.mesh.visible = false;
        continue;
      }
      ripple.mesh.visible = true;
      ripple.mesh.scale.setScalar(0.5 + easeOutCubic(age) * 3.4);
      ripple.mesh.material.opacity = Math.pow(1 - age, 2) * 0.45;
      pulseEnergy = Math.max(pulseEnergy, pulseEnvelope(age));
      latestAge = Math.min(latestAge, age);
    }
    rootGlow = settle ? 0 : rootGlow + (pulseEnergy - rootGlow) * k;
    coreMaterial.emissiveIntensity = 0.7 + rootGlow * 1.6;
    rootHaloMaterial.opacity = 0.2 + rootGlow * 0.35;
    const breathe = settle ? 0 : Math.sin(t * 0.8) * 0.03;
    root.rotation.y = settle ? 0.4 : root.rotation.y + dt * 0.12;
    edges.rotation.y = root.rotation.y;
    core.rotation.y = -root.rotation.y * 1.5;
    root.scale.setScalar(1 + breathe);
    edges.scale.setScalar(1 + breathe);

    for (const entry of entries.values()) {
      const selected = entry.id === selectedId;
      entry.selectAmount += ((selected ? 1 : 0) - entry.selectAmount) * k;

      const grow = settle ? 1 : THREE.MathUtils.clamp((t - entry.bornAt) / GROW_DURATION, 0, 1);
      const growEase = easeOutCubic(grow);
      const indexCount = entry.filament.geometry.index?.count ?? 0;
      entry.filament.geometry.setDrawRange(0, Math.floor(indexCount * growEase));

      const bob = settle ? 0 : Math.sin(t * 0.6 + entry.phase) * 0.035;
      entry.group.position.set(entry.base.x, entry.base.y + bob, entry.base.z);

      const crystalGrow = THREE.MathUtils.clamp((grow - 0.55) / 0.45, 0, 1);
      const size = sizeForWeight(entry.weight) * easeOutCubic(crystalGrow);
      entry.crystal.scale.setScalar(Math.max(size * (1 + entry.selectAmount * 0.18), 1e-4));
      if (!settle) {
        entry.crystal.rotation.y += dt * (0.25 + (entry.phase % 1) * 0.2);
        entry.crystal.rotation.x = Math.sin(t * 0.3 + entry.phase) * 0.15;
      } else {
        entry.crystal.rotation.set(0.1, entry.phase, 0);
      }

      // Ripple reaches nodes in order of distance from the root.
      const distance = entry.base.length() / 3;
      const localPulse = Number.isFinite(latestAge) ? pulseEnvelope(latestAge * 1.25 - distance * 0.35) : 0;
      entry.crystal.material.emissiveIntensity =
        palette.emissive + entry.selectAmount * 0.45 + localPulse * 0.5;

      const haloOpacity =
        palette.haloBase + (palette.haloSelected - palette.haloBase) * entry.selectAmount + localPulse * 0.2;
      entry.halo.material.opacity = haloOpacity * crystalGrow;
      entry.halo.scale.setScalar(size * (5 + entry.selectAmount * 2.5));
      entry.filament.material.opacity = 0.42 + entry.selectAmount * 0.35 + localPulse * 0.15;
      entry.filament.material.emissiveIntensity = 0.18 + entry.selectAmount * 0.5;
    }
  }

  function renderFrame(settle: boolean) {
    const t = now();
    const dt = lastFrame ? Math.min(0.05, t - lastFrame) : 0;
    lastFrame = t;
    update(t, dt, settle);
    renderer.render(scene, camera);
  }

  function tick() {
    frame = 0;
    if (!shouldAnimate()) return;
    renderFrame(false);
    frame = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (frame || !shouldAnimate()) return;
    lastFrame = now();
    frame = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  let staticFrame = 0;
  /** Renders a single settled frame when the loop is not running (reduced motion or paused). */
  function requestRender() {
    if (disposed || frame || staticFrame) return;
    staticFrame = requestAnimationFrame(() => {
      staticFrame = 0;
      if (disposed) return;
      if (shouldAnimate()) {
        startLoop();
      } else {
        renderFrame(reducedMotion);
      }
    });
  }

  function resize(scheduleRender = true) {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Pull back on narrow viewports so the canopy stays framed with generous top headroom.
    const distance = THREE.MathUtils.clamp(7.8 / Math.min(1, camera.aspect * 1.1), 7.8, 12.5);
    camera.position.set(0, 0.95, distance);
    camera.lookAt(lookTarget);
    camera.updateProjectionMatrix();
    if (scheduleRender) requestRender();
  }

  function applyNodes(nodes: ReadonlyArray<StateTreeNode>, settleInitial: boolean) {
    const t = now();
    const seen = new Set<string>();
    for (const node of nodes) {
      seen.add(node.id);
      const existing = entries.get(node.id);
      if (existing && existing.kind !== node.kind) {
        disposeEntry(existing);
        entries.delete(node.id);
      }
      const entry = entries.get(node.id);
      if (entry) {
        entry.weight = node.weight;
      } else {
        const bornAt = existing || settleInitial ? t - GROW_DURATION : t;
        entries.set(node.id, createEntry(node, bornAt));
      }
    }
    for (const [id, entry] of entries) {
      if (!seen.has(id)) {
        disposeEntry(entry);
        entries.delete(id);
      }
    }
  }

  // Observers and listeners.
  const resizeObserver = new ResizeObserver(() => resize());
  resizeObserver.observe(container);

  const intersectionObserver = new IntersectionObserver(
    (records) => {
      const record = records[records.length - 1];
      inView = record ? record.isIntersecting : true;
      if (inView) startLoop();
      else stopLoop();
    },
    { rootMargin: '120px' },
  );
  intersectionObserver.observe(container);

  const onVisibility = () => {
    pageVisible = document.visibilityState !== 'hidden';
    if (pageVisible) startLoop();
    else stopLoop();
  };
  document.addEventListener('visibilitychange', onVisibility);

  const onReducedMotion = (event: MediaQueryListEvent) => {
    reducedMotion = event.matches;
    if (reducedMotion) {
      stopLoop();
      tiltTarget.set(0, 0);
      requestRender();
    } else {
      startLoop();
    }
  };
  reducedMotionQuery.addEventListener('change', onReducedMotion);

  const onPointerMove = (event: PointerEvent) => {
    if (reducedMotion || !finePointerQuery.matches || !inView) return;
    const rect = container.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    tiltTarget.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1));
  };
  const onPointerLeave = () => tiltTarget.set(0, 0);
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', onPointerLeave);

  const onContextLost = (event: Event) => {
    event.preventDefault();
    stopLoop();
    options.onContextLost();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);

  applyNodes(options.initialNodes, true);
  applyPalette();
  resize(false);
  // Render the initial frame synchronously on mount so there is zero blank flash before rAF.
  renderFrame(reducedMotion);
  startLoop();

  return {
    setNodes(nodes) {
      applyNodes(nodes, false);
      requestRender();
    },
    setSelected(id) {
      selectedId = id;
      requestRender();
    },
    setTheme(theme) {
      palette = PALETTES[theme];
      applyPalette();
      requestRender();
    },
    pulse() {
      if (reducedMotion || !shouldAnimate()) return;
      const t = now();
      const ripple = ripples.reduce((oldest, r) => (r.startedAt < oldest.startedAt ? r : oldest));
      ripple.startedAt = t;
    },
    dispose() {
      disposed = true;
      stopLoop();
      if (staticFrame) cancelAnimationFrame(staticFrame);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reducedMotionQuery.removeEventListener('change', onReducedMotion);
      window.removeEventListener('pointermove', onPointerMove);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      for (const entry of entries.values()) disposeEntry(entry);
      entries.clear();

      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      scene.traverse((object) => {
        const renderable = object as THREE.Object3D & {
          geometry?: THREE.BufferGeometry;
          material?: THREE.Material | THREE.Material[];
        };
        if (renderable.geometry) geometries.add(renderable.geometry);
        if (Array.isArray(renderable.material)) renderable.material.forEach((m) => materials.add(m));
        else if (renderable.material) materials.add(renderable.material);
      });
      Object.values(crystalGeometries).forEach((g) => geometries.add(g));
      geometries.add(rippleGeometry);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      haloTexture.dispose();
      envTarget.dispose();
      roomEnvironment.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry.dispose();
          const material = mesh.material;
          if (Array.isArray(material)) material.forEach((m) => m.dispose());
          else material.dispose();
        }
      });
      pmrem.dispose();
      scene.clear();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}

function describe(nodes: ReadonlyArray<StateTreeNode>, selectedId: string | null): string {
  const selected = selectedId ? nodes.find((n) => n.id === selectedId) : undefined;
  const count = nodes.length === 1 ? '1 node' : `${nodes.length} nodes`;
  return selected
    ? `State tree with ${count}. Selected node: ${selected.label}.`
    : `State tree with ${count}.`;
}

export function StateTreeCanvas({
  nodes,
  selectedId,
  theme,
  hydrationPulse,
  className,
  label,
}: StateTreeCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<SceneApi | null>(null);
  const [failed, setFailed] = useState(false);

  // Read node fields during render so observer() parents track MST mutations,
  // and so effects re-run on content changes even when the array identity is stable.
  const snapshot = nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind, weight: n.weight }));
  const signature = snapshot.map((n) => `${n.id}\u0001${n.kind}\u0001${n.weight}`).join('\u0002');

  const latest = useRef({ snapshot, selectedId, theme });
  latest.current = { snapshot, selectedId, theme };

  const mountedRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || failed) return;
    if (!supportsWebGL()) {
      setFailed(true);
      return;
    }
    let api: SceneApi;
    try {
      api = createStateTreeScene(container, {
        theme: latest.current.theme,
        initialNodes: latest.current.snapshot,
        initialSelectedId: latest.current.selectedId,
        onContextLost: () => setFailed(true),
      });
    } catch {
      setFailed(true);
      return;
    }
    apiRef.current = api;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      apiRef.current = null;
      api.dispose();
    };
  }, [failed]);

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setNodes(latest.current.snapshot);
  }, [signature]);

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setSelected(selectedId);
  }, [selectedId]);

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setTheme(theme);
  }, [theme]);

  const lastPulse = useRef(hydrationPulse);
  useEffect(() => {
    if (hydrationPulse === lastPulse.current) return;
    lastPulse.current = hydrationPulse;
    apiRef.current?.pulse();
  }, [hydrationPulse]);

  const classes = ['state-tree-canvas', failed ? 'state-tree-canvas--fallback' : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={containerRef}
      className={classes}
      data-theme-variant={theme}
      role="img"
      aria-label={label ?? describe(snapshot, selectedId)}
    >
      {failed ? <div className="state-tree-canvas__fallback" aria-hidden="true" /> : null}
    </div>
  );
}

export default StateTreeCanvas;
