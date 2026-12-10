import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type StateTreeNodeKind = 'persisted' | 'derived' | 'migrated';
export type StateTreeTheme = 'dark' | 'light';
export type StateTreePulseDirection = 'write' | 'hydrate' | 'partial';
export type StateTreeVariant = 'hero' | 'playground';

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
  onSelectNode?: (id: string) => void;
  theme: StateTreeTheme;
  /** Increment on every hydrate / write to trigger a calm ripple. */
  hydrationPulse: number;
  pulseDirection?: StateTreePulseDirection;
  variant?: StateTreeVariant;
  /** Normalized 0..1 scroll progress for hero camera dolly. */
  scrollProgress?: number;
  className?: string;
  /** Accessible description override. */
  label?: string;
}

interface Palette {
  kinds: Record<StateTreeNodeKind, string>;
  root: string;
  rootInner: string;
  core: string;
  meridian: string;
  filament: string;
  halo: string;
  ripple: string;
  rippleWrite: string;
  ripplePartial: string;
  packet: Record<StateTreePulseDirection, string>;
  water: string;
  waterOpacity: number;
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
    rootInner: '#56b5a8',
    core: '#68c3b7',
    meridian: '#8fd0c6',
    filament: '#8fd0c6',
    halo: '#bdeee6',
    ripple: '#7fd6ca',
    rippleWrite: '#a8e3da',
    ripplePartial: '#e2b77a',
    packet: {
      hydrate: '#9ff6ea',
      write: '#cfe9e5',
      partial: '#f0c47f',
    },
    water: '#173836',
    waterOpacity: 0.28,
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
    rootInner: '#2e8479',
    core: '#2f8f83',
    meridian: '#3f968b',
    filament: '#4f9f95',
    halo: '#6fc2b6',
    ripple: '#3f9c90',
    rippleWrite: '#2f8f83',
    ripplePartial: '#c0864a',
    packet: {
      hydrate: '#2f8f83',
      write: '#1d7d72',
      partial: '#c0864a',
    },
    water: '#9bc4be',
    waterOpacity: 0.22,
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

const WATER_Y = -1.6;
const ROOT_POSITION = new THREE.Vector3(0, -1.0, 0);
const ROOT_TOP = new THREE.Vector3(0, -0.34, 0);
const RIPPLE_DURATION = 3.0;
const GROW_DURATION = 1.3;
const MAX_PIXEL_RATIO = 2;
const PACKETS_PER_BRANCH = 2;

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Stable, id-derived position so adding or removing nodes never shuffles the others. */
function layoutFor(id: string): THREE.Vector3 {
  const h = hashString(id);
  const a = (h & 0xffff) / 0xffff;
  const b = ((h >>> 16) & 0xff) / 0xff;
  const c = ((h >>> 24) & 0xff) / 0xff;
  const angle = a * Math.PI * 2;
  const radius = 1.25 + b * 1.45;
  const y = 0.05 + c * 1.15;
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

function createWaterAlphaTexture(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.04, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.62)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.18)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(canvas);
}

interface DataPacket {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  halo: THREE.Sprite;
  offset: number;
}

interface NodeEntry {
  id: string;
  label: string;
  kind: StateTreeNodeKind;
  weight: number;
  canonicalBase: THREE.Vector3;
  base: THREE.Vector3;
  phase: number;
  group: THREE.Group;
  crystal: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
  hitMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  halo: THREE.Sprite;
  curve: THREE.QuadraticBezierCurve3;
  filament: THREE.Mesh<THREE.TubeGeometry, THREE.MeshStandardMaterial>;
  packets: DataPacket[];
  bornAt: number;
  selectAmount: number;
  hoverAmount: number;
}

interface Ripple {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  startedAt: number;
  direction: StateTreePulseDirection;
  strength: number;
}

interface HoveredNodeInfo {
  id: string;
  label: string;
  kind: StateTreeNodeKind;
  weight: number;
}

interface CalloutPosition {
  visible: boolean;
  x: number;
  y: number;
  flipBelow: boolean;
}

interface SceneApi {
  setNodes(nodes: ReadonlyArray<StateTreeNode>): void;
  setSelected(id: string | null): void;
  setTheme(theme: StateTreeTheme): void;
  setPulseDirection(direction: StateTreePulseDirection): void;
  setVariant(variant: StateTreeVariant): void;
  setScrollProgress(progress: number): void;
  pulse(direction: StateTreePulseDirection): void;
  dispose(): void;
}

interface SceneOptions {
  theme: StateTreeTheme;
  variant: StateTreeVariant;
  pulseDirection: StateTreePulseDirection;
  scrollProgress: number;
  initialNodes: ReadonlyArray<StateTreeNode>;
  initialSelectedId: string | null;
  onSelectNode?: (id: string) => void;
  onHoverChange: (info: HoveredNodeInfo | null) => void;
  onCalloutPosition: (pos: CalloutPosition) => void;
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
  scene.environmentIntensity = 0.58;

  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 60);

  const ambient = new THREE.AmbientLight(0xffffff, 0.4);
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(3, 5, 4);
  const rim = new THREE.DirectionalLight(0xbfe8e2, 1);
  rim.position.set(-4, 2, -3);
  scene.add(ambient, key, rim);

  // Pivot receives pointer tilt; tree receives gentle observatory rotation.
  const pivot = new THREE.Group();
  const tree = new THREE.Group();
  pivot.add(tree);
  scene.add(pivot);

  // Shared resources.
  const haloTexture = createHaloTexture();
  const waterAlphaTexture = createWaterAlphaTexture();
  const crystalGeometries: Record<StateTreeNodeKind, THREE.BufferGeometry> = {
    persisted: new THREE.OctahedronGeometry(1, 0).scale(0.85, 1.25, 0.85),
    derived: new THREE.IcosahedronGeometry(1, 0),
    migrated: new THREE.DodecahedronGeometry(0.95, 0),
  };
  const packetGeometry = new THREE.SphereGeometry(0.032, 12, 12);
  const hitGeometry = new THREE.SphereGeometry(1.45, 10, 10);
  const hitMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
    colorWrite: false,
  });

  // Subtle translucent mirror-water horizon plane at y = -1.6.
  const waterGeometry = new THREE.CircleGeometry(18, 96);
  waterGeometry.rotateX(-Math.PI / 2);
  const waterMaterial = new THREE.MeshPhysicalMaterial({
    roughness: 0.08,
    metalness: 0.14,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.15,
    transparent: true,
    alphaMap: waterAlphaTexture,
    opacity: 0.26,
    depthWrite: false,
  });
  const waterPlane = new THREE.Mesh(waterGeometry, waterMaterial);
  waterPlane.position.set(0, WATER_Y, 0);

  const waterRingGeometry = new THREE.RingGeometry(0.76, 0.785, 128);
  waterRingGeometry.rotateX(-Math.PI / 2);
  const waterRingMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const waterRing = new THREE.Mesh(waterRingGeometry, waterRingMaterial);
  waterRing.position.set(0, WATER_Y + 0.01, 0);
  pivot.add(waterPlane, waterRing);

  // Multi-layered faceted Root Monolith + glowing inner mineral core + two meridian rings.
  const rootGeometry = new THREE.OctahedronGeometry(0.58, 0).scale(1, 1.3, 1);
  const rootMaterial = new THREE.MeshPhysicalMaterial({
    roughness: 0.08,
    metalness: 0,
    transmission: 0.9,
    thickness: 1.15,
    ior: 1.45,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
    iridescence: 0.42,
    iridescenceIOR: 1.32,
    flatShading: true,
    transparent: true,
    opacity: 0.92,
  });
  const root = new THREE.Mesh(rootGeometry, rootMaterial);
  root.position.copy(ROOT_POSITION);

  const innerShellGeometry = new THREE.OctahedronGeometry(0.37, 0).scale(0.96, 1.24, 0.96);
  const innerShellMaterial = new THREE.MeshPhysicalMaterial({
    roughness: 0.15,
    metalness: 0.05,
    transmission: 0.55,
    thickness: 0.6,
    ior: 1.52,
    flatShading: true,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
  });
  const innerShell = new THREE.Mesh(innerShellGeometry, innerShellMaterial);
  innerShell.position.copy(ROOT_POSITION);

  const innerEdgesGeometry = new THREE.EdgesGeometry(innerShellGeometry);
  const innerEdgesMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.28 });
  const innerEdges = new THREE.LineSegments(innerEdgesGeometry, innerEdgesMaterial);
  innerEdges.position.copy(ROOT_POSITION);

  const coreGeometry = new THREE.OctahedronGeometry(0.18, 0).scale(1, 1.25, 1);
  const coreMaterial = new THREE.MeshStandardMaterial({ roughness: 0.32, emissiveIntensity: 0.85 });
  const core = new THREE.Mesh(coreGeometry, coreMaterial);
  core.position.copy(ROOT_POSITION);

  const edgesGeometry = new THREE.EdgesGeometry(rootGeometry);
  const edgesMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.36 });
  const edges = new THREE.LineSegments(edgesGeometry, edgesMaterial);
  edges.position.copy(ROOT_POSITION);

  // Two delicate slow-orbiting precision meridian rings.
  const meridianGroup = new THREE.Group();
  meridianGroup.position.copy(ROOT_POSITION);

  const meridian1Pivot = new THREE.Group();
  meridian1Pivot.rotation.set(0.45, 0, 0.28);
  const meridian1Geometry = new THREE.TorusGeometry(0.84, 0.0055, 12, 112);
  const meridian1Material = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const meridian1 = new THREE.Mesh(meridian1Geometry, meridian1Material);
  meridian1Pivot.add(meridian1);

  const meridian2Pivot = new THREE.Group();
  meridian2Pivot.rotation.set(-0.54, 0, -0.35);
  const meridian2Geometry = new THREE.TorusGeometry(1.02, 0.0045, 12, 112);
  const meridian2Material = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
  });
  const meridian2 = new THREE.Mesh(meridian2Geometry, meridian2Material);
  meridian2Pivot.add(meridian2);

  meridianGroup.add(meridian1Pivot, meridian2Pivot);

  const rootHaloMaterial = new THREE.SpriteMaterial({
    map: haloTexture,
    transparent: true,
    depthWrite: false,
    opacity: 0.24,
  });
  const rootHalo = new THREE.Sprite(rootHaloMaterial);
  rootHalo.position.copy(ROOT_POSITION);
  rootHalo.scale.setScalar(2.6);

  tree.add(rootHalo, root, innerShell, innerEdges, core, edges, meridianGroup);

  // Concentric expanding water/light ripple rings at y = -1.585.
  const rippleGeometry = new THREE.RingGeometry(0.95, 1, 128);
  rippleGeometry.rotateX(-Math.PI / 2);
  const ripples: Ripple[] = [];
  for (let i = 0; i < 6; i++) {
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(rippleGeometry, material);
    mesh.position.set(0, WATER_Y + 0.015, 0);
    mesh.visible = false;
    pivot.add(mesh);
    ripples.push({ mesh, startedAt: -Infinity, direction: 'hydrate', strength: 1 });
  }

  // Ambient motes drifting gently around the observatory.
  const moteCount = 90;
  const motePositions = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    const h = hashString(`mote-${i}`);
    const r = 1.4 + ((h & 0xff) / 0xff) * 3.4;
    const theta = (((h >>> 8) & 0xfff) / 0xfff) * Math.PI * 2;
    const y = -1.45 + (((h >>> 20) & 0xff) / 0xff) * 3.2;
    motePositions[i * 3] = Math.cos(theta) * r;
    motePositions[i * 3 + 1] = y;
    motePositions[i * 3 + 2] = Math.sin(theta) * r;
  }
  const moteGeometry = new THREE.BufferGeometry();
  moteGeometry.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMaterial = new THREE.PointsMaterial({
    size: 0.048,
    map: haloTexture,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const motes = new THREE.Points(moteGeometry, moteMaterial);
  scene.add(motes);

  // State.
  const entries = new Map<string, NodeEntry>();
  const hitToNodeId = new Map<THREE.Object3D, string>();
  let palette = PALETTES[options.theme];
  let variant: StateTreeVariant = options.variant;
  let activeDirection: StateTreePulseDirection = options.pulseDirection;
  let selectedId: string | null = options.initialSelectedId;
  let hoveredId: string | null = null;
  let scrollTarget = THREE.MathUtils.clamp(options.scrollProgress, 0, 1);
  let smoothScroll = scrollTarget;
  let currentSpreadX = 1;
  let currentSpreadZ = 1;
  let baseCamY = 0.9;
  let baseCamZ = 7.8;
  let baseLookY = 0.0;
  let viewportWidth = 1;
  let viewportHeight = 1;
  let rootGlow = 0;
  let packetPhase = 0;
  let frame = 0;
  let lastFrame = 0;
  let inView = true;
  let pageVisible = document.visibilityState !== 'hidden';
  let disposed = false;
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;
  const finePointerQuery = window.matchMedia('(pointer: fine)');
  const tiltTarget = new THREE.Vector2();
  const pointerParallax = new THREE.Vector2();

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const tempVec3 = new THREE.Vector3();
  const projVec3 = new THREE.Vector3();

  const now = () => performance.now() / 1000;
  const shouldAnimate = () => !disposed && inView && pageVisible && !reducedMotion;

  function rippleColorFor(direction: StateTreePulseDirection): string {
    if (direction === 'partial') return palette.ripplePartial;
    if (direction === 'write') return palette.rippleWrite;
    return palette.ripple;
  }

  function applyPalette() {
    renderer.toneMappingExposure = palette.exposure;
    ambient.intensity = palette.ambient;
    key.intensity = palette.key;
    rim.intensity = palette.rim;

    rootMaterial.color.set(palette.root);
    rootMaterial.attenuationColor.set(palette.root);
    innerShellMaterial.color.set(palette.rootInner);
    innerShellMaterial.attenuationColor.set(palette.rootInner);
    innerEdgesMaterial.color.set(palette.edges);
    coreMaterial.color.set(palette.core);
    coreMaterial.emissive.set(palette.core);
    edgesMaterial.color.set(palette.edges);
    meridian1Material.color.set(palette.meridian);
    meridian2Material.color.set(palette.meridian);

    waterMaterial.color.set(palette.water);
    waterMaterial.opacity = palette.waterOpacity;
    waterRingMaterial.color.set(palette.meridian);

    rootHaloMaterial.color.set(palette.halo);
    rootHaloMaterial.blending = palette.haloBlending;
    rootHaloMaterial.needsUpdate = true;

    moteMaterial.color.set(palette.mote);
    moteMaterial.blending = palette.haloBlending;
    moteMaterial.needsUpdate = true;

    for (const ripple of ripples) {
      ripple.mesh.material.color.set(rippleColorFor(ripple.direction));
    }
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

    const packetTint = palette.packet[activeDirection];
    for (const packet of entry.packets) {
      packet.mesh.material.color.set(packetTint);
      packet.halo.material.color.set(packetTint);
      packet.halo.material.blending = palette.haloBlending;
      packet.halo.material.needsUpdate = true;
    }
  }

  function scaledPosition(canonical: THREE.Vector3): THREE.Vector3 {
    return new THREE.Vector3(
      canonical.x * currentSpreadX,
      canonical.y,
      canonical.z * currentSpreadZ,
    );
  }

  function buildCurveAndTube(target: THREE.Vector3) {
    const control = new THREE.Vector3(
      target.x * 0.16,
      (ROOT_TOP.y + target.y) / 2 + 0.36,
      target.z * 0.16,
    );
    const curve = new THREE.QuadraticBezierCurve3(ROOT_TOP.clone(), control, target.clone());
    const geometry = new THREE.TubeGeometry(curve, 56, 0.015, 8, false);
    return { curve, geometry };
  }

  function rebuildEntryBranch(entry: NodeEntry) {
    entry.base.copy(scaledPosition(entry.canonicalBase));
    const { curve, geometry } = buildCurveAndTube(entry.base);
    entry.filament.geometry.dispose();
    entry.filament.geometry = geometry;
    entry.curve = curve;
  }

  function createEntry(node: StateTreeNode, bornAt: number): NodeEntry {
    const canonicalBase = layoutFor(node.id);
    const base = scaledPosition(canonicalBase);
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
    const hitMesh = new THREE.Mesh(hitGeometry, hitMaterial);
    hitMesh.userData.nodeId = node.id;

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: haloTexture, transparent: true, depthWrite: false, opacity: 0 }),
    );
    const group = new THREE.Group();
    group.position.copy(base);
    group.add(halo, crystal, hitMesh);

    const { curve, geometry } = buildCurveAndTube(base);
    const filament = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        roughness: 0.25,
        metalness: 0.05,
        transparent: true,
        opacity: 0.5,
        emissiveIntensity: 0.2,
        depthWrite: false,
      }),
    );

    const packets: DataPacket[] = [];
    for (let i = 0; i < PACKETS_PER_BRANCH; i++) {
      const mesh = new THREE.Mesh(
        packetGeometry,
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
        }),
      );
      const packetHalo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: haloTexture,
          transparent: true,
          depthWrite: false,
          opacity: 0.65,
        }),
      );
      packetHalo.scale.setScalar(0.2);
      mesh.add(packetHalo);
      tree.add(mesh);
      packets.push({ mesh, halo: packetHalo, offset: i / PACKETS_PER_BRANCH });
    }

    const entry: NodeEntry = {
      id: node.id,
      label: node.label,
      kind: node.kind,
      weight: node.weight,
      canonicalBase,
      base,
      phase: (hashString(node.id) % 1000) / 159.15,
      group,
      crystal,
      hitMesh,
      halo,
      curve,
      filament,
      packets,
      bornAt,
      selectAmount: 0,
      hoverAmount: 0,
    };
    hitToNodeId.set(hitMesh, node.id);
    paintEntry(entry);
    tree.add(filament, group);
    return entry;
  }

  function disposeEntry(entry: NodeEntry) {
    hitToNodeId.delete(entry.hitMesh);
    tree.remove(entry.group, entry.filament);
    for (const packet of entry.packets) {
      tree.remove(packet.mesh);
      packet.mesh.material.dispose();
      packet.halo.material.dispose();
    }
    entry.crystal.material.dispose();
    entry.halo.material.dispose();
    entry.filament.geometry.dispose();
    entry.filament.material.dispose();
  }

  function syncHoverInfo() {
    if (!hoveredId) {
      options.onHoverChange(null);
      return;
    }
    const entry = entries.get(hoveredId);
    if (!entry) {
      hoveredId = null;
      canvas.style.cursor = '';
      options.onHoverChange(null);
      return;
    }
    options.onHoverChange({
      id: entry.id,
      label: entry.label,
      kind: entry.kind,
      weight: entry.weight,
    });
  }

  function projectHoveredCallout() {
    if (!hoveredId) {
      options.onCalloutPosition({ visible: false, x: 0, y: 0, flipBelow: false });
      return;
    }
    const entry = entries.get(hoveredId);
    if (!entry || viewportWidth <= 1 || viewportHeight <= 1) {
      options.onCalloutPosition({ visible: false, x: 0, y: 0, flipBelow: false });
      return;
    }

    entry.group.getWorldPosition(projVec3);
    const crystalRadius = sizeForWeight(entry.weight) * (1 + entry.selectAmount * 0.18 + entry.hoverAmount * 0.16);
    projVec3.y += crystalRadius * 1.45 + 0.14;
    projVec3.project(camera);

    if (projVec3.z > 1 || projVec3.z < -1) {
      options.onCalloutPosition({ visible: false, x: 0, y: 0, flipBelow: false });
      return;
    }

    const rawX = (projVec3.x * 0.5 + 0.5) * viewportWidth;
    const rawY = (-projVec3.y * 0.5 + 0.5) * viewportHeight;

    const safeHalfW = Math.min(110, Math.max(56, viewportWidth * 0.25));
    const clampedX = THREE.MathUtils.clamp(rawX, safeHalfW, viewportWidth - safeHalfW);
    const flipBelow = rawY < 76;
    const clampedY = flipBelow
      ? THREE.MathUtils.clamp(rawY + 34, 24, viewportHeight - 64)
      : THREE.MathUtils.clamp(rawY - 10, 64, viewportHeight - 20);

    options.onCalloutPosition({
      visible: true,
      x: Math.round(clampedX * 10) / 10,
      y: Math.round(clampedY * 10) / 10,
      flipBelow,
    });
  }

  function updateCameraRig(settle: boolean, k: number) {
    if (settle) {
      smoothScroll = 0;
    } else {
      const targetScroll = variant === 'hero' ? scrollTarget : 0;
      smoothScroll += (targetScroll - smoothScroll) * k;
    }

    const dollyProgress = variant === 'hero' ? smoothScroll : 0;
    const dollyZ = dollyProgress * Math.min(2.15, baseCamZ * 0.27);
    const dollyY = dollyProgress * 0.44;
    const lookY = baseLookY - dollyProgress * 0.34;

    const parallaxXScale = variant === 'hero' ? 0.48 : 0.3;
    const parallaxYScale = variant === 'hero' ? 0.24 : 0.15;

    camera.position.set(
      pointerParallax.x * parallaxXScale,
      baseCamY + dollyY - pointerParallax.y * parallaxYScale,
      baseCamZ - dollyZ,
    );
    camera.lookAt(pointerParallax.x * 0.08, lookY, 0);
  }

  function update(t: number, dt: number, settle: boolean) {
    const k = settle ? 1 : 1 - Math.exp(-dt * 4.5);

    if (settle) {
      tree.rotation.y = 0.45;
      pointerParallax.set(0, 0);
    } else {
      if (currentSpreadX > 1.12) {
        // On ultrawide viewports, gently sway around the wide frontal plane so crystals stay fanned horizontally.
        const swayTarget = 0.38 + Math.sin(t * 0.13) * 0.3;
        const wrappedY = Math.atan2(Math.sin(tree.rotation.y), Math.cos(tree.rotation.y));
        tree.rotation.y = wrappedY + (swayTarget - wrappedY) * (1 - Math.exp(-dt * 2.2));
      } else {
        tree.rotation.y += dt * 0.065;
      }
      pointerParallax.lerp(tiltTarget, 1 - Math.exp(-dt * 3.2));
    }

    pivot.rotation.x = pointerParallax.y * 0.075;
    pivot.rotation.z = -pointerParallax.x * 0.05;
    motes.rotation.y = settle ? 0 : motes.rotation.y - dt * 0.014;

    updateCameraRig(settle, k);

    // Concentric ripples and global pulse energy.
    let pulseEnergy = 0;
    let latestAge = Infinity;
    for (const ripple of ripples) {
      const age = (t - ripple.startedAt) / RIPPLE_DURATION;
      if (age < 0 || age >= 1 || settle) {
        ripple.mesh.visible = false;
        continue;
      }
      ripple.mesh.visible = true;
      ripple.mesh.material.color.set(rippleColorFor(ripple.direction));
      ripple.mesh.scale.setScalar(0.35 + easeOutCubic(age) * 4.4);
      ripple.mesh.material.opacity = Math.pow(1 - age, 2) * 0.44 * ripple.strength;
      pulseEnergy = Math.max(pulseEnergy, pulseEnvelope(age) * ripple.strength);
      latestAge = Math.min(latestAge, age);
    }

    rootGlow = settle ? 0 : rootGlow + (pulseEnergy - rootGlow) * k;
    coreMaterial.emissiveIntensity = 0.85 + rootGlow * 1.8;
    rootHaloMaterial.opacity = 0.22 + rootGlow * 0.36;
    meridian1Material.opacity = 0.36 + rootGlow * 0.34;
    meridian2Material.opacity = 0.26 + rootGlow * 0.28;
    waterRingMaterial.opacity = 0.18 + rootGlow * 0.24;

    const breathe = settle ? 0 : Math.sin(t * 0.8) * 0.028;
    if (settle) {
      root.rotation.set(0, 0.4, 0);
      edges.rotation.set(0, 0.4, 0);
      innerShell.rotation.set(0, -0.3, 0);
      innerEdges.rotation.set(0, -0.3, 0);
      core.rotation.set(0, -0.6, 0);
      meridian1.rotation.set(0, 0.2, 0);
      meridian2.rotation.set(0, -0.2, 0);
    } else {
      root.rotation.y += dt * 0.12;
      edges.rotation.y = root.rotation.y;
      innerShell.rotation.y -= dt * 0.18;
      innerEdges.rotation.y = innerShell.rotation.y;
      core.rotation.y = -root.rotation.y * 1.45;
      meridian1.rotation.z += dt * 0.14;
      meridian1.rotation.y += dt * 0.07;
      meridian2.rotation.z -= dt * 0.1;
      meridian2.rotation.x += dt * 0.05;
    }
    root.scale.setScalar(1 + breathe);
    edges.scale.setScalar(1 + breathe);
    innerShell.scale.setScalar(1 - breathe * 0.7);
    innerEdges.scale.setScalar(1 - breathe * 0.7);

    // Advance luminous branch data-packets smoothly along curved splines.
    if (!settle) {
      const flowSign = activeDirection === 'write' ? -1 : 1;
      const packetSpeed = 0.24 + rootGlow * 0.56;
      packetPhase = (packetPhase + flowSign * dt * packetSpeed + 10) % 1;
    }
    const packetTint = palette.packet[activeDirection];

    for (const entry of entries.values()) {
      const selected = entry.id === selectedId;
      const hovered = entry.id === hoveredId;
      entry.selectAmount += ((selected ? 1 : 0) - entry.selectAmount) * k;
      entry.hoverAmount += ((hovered ? 1 : 0) - entry.hoverAmount) * k;

      const grow = settle ? 1 : THREE.MathUtils.clamp((t - entry.bornAt) / GROW_DURATION, 0, 1);
      const growEase = easeOutCubic(grow);
      const indexCount = entry.filament.geometry.index?.count ?? 0;
      entry.filament.geometry.setDrawRange(0, Math.floor(indexCount * growEase));

      const bob = settle ? 0 : Math.sin(t * 0.6 + entry.phase) * 0.035;
      const hoverLift = settle ? 0 : entry.hoverAmount * 0.14;
      entry.group.position.set(entry.base.x, entry.base.y + bob + hoverLift, entry.base.z);

      const crystalGrow = THREE.MathUtils.clamp((grow - 0.55) / 0.45, 0, 1);
      const scaleMultiplier = 1 + entry.selectAmount * 0.18 + entry.hoverAmount * 0.16;
      const size = sizeForWeight(entry.weight) * easeOutCubic(crystalGrow);
      entry.crystal.scale.setScalar(Math.max(size * scaleMultiplier, 1e-4));
      entry.hitMesh.scale.setScalar(Math.max(size * 1.35, 0.18));

      if (!settle) {
        entry.crystal.rotation.y += dt * (0.24 + (entry.phase % 1) * 0.2 + entry.hoverAmount * 0.35);
        entry.crystal.rotation.x = Math.sin(t * 0.3 + entry.phase) * 0.15;
      } else {
        entry.crystal.rotation.set(0.1, entry.phase, 0);
      }

      // Ripple reaches nodes in order of distance from the root.
      const distance = entry.base.length() / 3.2;
      const localPulse = Number.isFinite(latestAge) ? pulseEnvelope(latestAge * 1.25 - distance * 0.35) : 0;
      entry.crystal.material.emissiveIntensity =
        palette.emissive + entry.selectAmount * 0.45 + entry.hoverAmount * 0.55 + localPulse * 0.5;

      const haloOpacity =
        palette.haloBase +
        (palette.haloSelected - palette.haloBase) * Math.max(entry.selectAmount, entry.hoverAmount * 0.85) +
        localPulse * 0.22;
      entry.halo.material.opacity = haloOpacity * crystalGrow;
      entry.halo.scale.setScalar(size * (5 + entry.selectAmount * 2.4 + entry.hoverAmount * 1.8));
      entry.filament.material.opacity =
        0.4 + entry.selectAmount * 0.32 + entry.hoverAmount * 0.25 + localPulse * 0.18;
      entry.filament.material.emissiveIntensity =
        0.18 + entry.selectAmount * 0.45 + entry.hoverAmount * 0.35 + localPulse * 0.3;

      const showPackets = !settle && grow > 0.78;
      for (const packet of entry.packets) {
        if (!showPackets) {
          packet.mesh.visible = false;
          continue;
        }
        packet.mesh.visible = true;
        const u = (packetPhase + packet.offset + entry.phase * 0.13) % 1;
        entry.curve.getPoint(u, tempVec3);
        packet.mesh.position.copy(tempVec3);
        const edgeFade = Math.sin(u * Math.PI);
        const packetBoost = 0.78 + localPulse * 0.65 + entry.selectAmount * 0.25 + entry.hoverAmount * 0.25;
        packet.mesh.scale.setScalar(packetBoost * (0.65 + edgeFade * 0.45));
        packet.mesh.material.color.set(packetTint);
        packet.mesh.material.opacity = edgeFade * (0.72 + localPulse * 0.28);
        packet.halo.material.color.set(packetTint);
        packet.halo.material.opacity = edgeFade * (0.45 + localPulse * 0.38);
      }
    }
  }

  function renderFrame(settle: boolean) {
    const t = now();
    const dt = lastFrame ? Math.min(0.05, t - lastFrame) : 0;
    lastFrame = t;
    update(t, dt, settle);
    renderer.render(scene, camera);
    projectHoveredCallout();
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
    viewportWidth = Math.max(1, container.clientWidth);
    viewportHeight = Math.max(1, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    renderer.setSize(viewportWidth, viewportHeight, false);
    camera.aspect = viewportWidth / viewportHeight;

    // Adapt horizontal constellation spread and camera distance gracefully across narrow & ultrawide viewports.
    const nextSpreadX =
      camera.aspect > 1.8 ? THREE.MathUtils.clamp(1 + (camera.aspect - 1.8) * 1.05, 1, 2.05) : 1;
    const nextSpreadZ = camera.aspect > 1.8 ? 0.88 : 1;
    if (Math.abs(nextSpreadX - currentSpreadX) > 0.02 || Math.abs(nextSpreadZ - currentSpreadZ) > 0.02) {
      currentSpreadX = nextSpreadX;
      currentSpreadZ = nextSpreadZ;
      for (const entry of entries.values()) {
        rebuildEntryBranch(entry);
      }
    }

    if (camera.aspect > 1.8) {
      baseCamZ = THREE.MathUtils.clamp(7.7 - (camera.aspect - 1.8) * 0.55, 6.8, 7.8);
    } else {
      baseCamZ = THREE.MathUtils.clamp(7.8 / Math.min(1, camera.aspect * 1.08), 7.8, 12.6);
    }
    baseCamY = variant === 'hero' ? 0.84 : 0.95;
    baseLookY = variant === 'hero' ? -0.06 : 0.04;

    updateCameraRig(reducedMotion, 1);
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
        entry.label = node.label;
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
    syncHoverInfo();
  }

  function raycastAtClientPoint(clientX: number, clientY: number): string | null {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }
    pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointerNdc, camera);
    const targets: THREE.Object3D[] = [];
    for (const entry of entries.values()) targets.push(entry.hitMesh);
    const hits = raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;
    return hitToNodeId.get(hits[0].object) ?? null;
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

  const onWindowPointerMove = (event: PointerEvent) => {
    if (!inView) return;
    if (!reducedMotion && finePointerQuery.matches) {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        const y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
        tiltTarget.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1));
      }
    }

    if (event.pointerType === 'mouse' || finePointerQuery.matches) {
      const nextHovered =
        event.target === canvas ? raycastAtClientPoint(event.clientX, event.clientY) : null;
      if (nextHovered !== hoveredId) {
        hoveredId = nextHovered;
        canvas.style.cursor = hoveredId ? 'pointer' : '';
        syncHoverInfo();
        projectHoveredCallout();
        if (!frame) requestRender();
      }
    }
  };

  const onDocumentPointerLeave = () => {
    tiltTarget.set(0, 0);
    if (hoveredId !== null) {
      hoveredId = null;
      canvas.style.cursor = '';
      syncHoverInfo();
      projectHoveredCallout();
      if (!frame) requestRender();
    }
  };

  let pointerDownX = 0;
  let pointerDownY = 0;
  const onCanvasPointerDown = (event: PointerEvent) => {
    pointerDownX = event.clientX;
    pointerDownY = event.clientY;
  };

  const onCanvasClick = (event: MouseEvent) => {
    if (Math.hypot(event.clientX - pointerDownX, event.clientY - pointerDownY) > 8) return;
    const hitId = raycastAtClientPoint(event.clientX, event.clientY);
    if (hitId) {
      options.onSelectNode?.(hitId);
    }
  };

  window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', onDocumentPointerLeave);
  canvas.addEventListener('pointerdown', onCanvasPointerDown, { passive: true });
  canvas.addEventListener('click', onCanvasClick);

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
    setPulseDirection(direction) {
      activeDirection = direction;
      for (const entry of entries.values()) paintEntry(entry);
      requestRender();
    },
    setVariant(nextVariant) {
      if (variant === nextVariant) return;
      variant = nextVariant;
      resize(true);
    },
    setScrollProgress(progress) {
      scrollTarget = THREE.MathUtils.clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
      if (!frame) requestRender();
    },
    pulse(direction) {
      activeDirection = direction;
      for (const entry of entries.values()) paintEntry(entry);
      if (reducedMotion || !shouldAnimate()) return;
      const t = now();
      // Trigger two staggered concentric ripples on the water horizon plane.
      const sorted = [...ripples].sort((a, b) => a.startedAt - b.startedAt);
      sorted[0].startedAt = t;
      sorted[0].direction = direction;
      sorted[0].strength = 1;
      sorted[1].startedAt = t + 0.22;
      sorted[1].direction = direction;
      sorted[1].strength = 0.62;
    },
    dispose() {
      disposed = true;
      stopLoop();
      if (staticFrame) cancelAnimationFrame(staticFrame);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reducedMotionQuery.removeEventListener('change', onReducedMotion);
      window.removeEventListener('pointermove', onWindowPointerMove);
      document.documentElement.removeEventListener('pointerleave', onDocumentPointerLeave);
      canvas.removeEventListener('pointerdown', onCanvasPointerDown);
      canvas.removeEventListener('click', onCanvasClick);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      for (const entry of entries.values()) disposeEntry(entry);
      entries.clear();
      hitToNodeId.clear();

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
      geometries.add(packetGeometry);
      geometries.add(hitGeometry);
      geometries.add(rippleGeometry);
      materials.add(hitMaterial);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      haloTexture.dispose();
      waterAlphaTexture.dispose();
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
  onSelectNode,
  theme,
  hydrationPulse,
  pulseDirection = 'hydrate',
  variant = 'playground',
  scrollProgress = 0,
  className,
  label,
}: StateTreeCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const calloutRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<SceneApi | null>(null);
  const [failed, setFailed] = useState(false);
  const [hoveredNode, setHoveredNode] = useState<HoveredNodeInfo | null>(null);
  const latestCalloutPos = useRef<CalloutPosition>({ visible: false, x: 0, y: 0, flipBelow: false });

  // Read node fields during render so observer() parents track MST mutations,
  // and so effects re-run on content changes even when the array identity is stable.
  const snapshot = nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind, weight: n.weight }));
  const signature = snapshot
    .map((n) => `${n.id}\u0001${n.label}\u0001${n.kind}\u0001${n.weight}`)
    .join('\u0002');

  const latest = useRef({
    snapshot,
    selectedId,
    theme,
    pulseDirection,
    variant,
    scrollProgress,
    onSelectNode,
  });
  latest.current = {
    snapshot,
    selectedId,
    theme,
    pulseDirection,
    variant,
    scrollProgress,
    onSelectNode,
  };

  const mountedRef = useRef(false);

  const applyCalloutPosition = (pos: CalloutPosition) => {
    latestCalloutPos.current = pos;
    const el = calloutRef.current;
    if (!el) return;
    if (!pos.visible) {
      el.style.opacity = '0';
      return;
    }
    const anchorY = pos.flipBelow ? '0%' : '-100%';
    el.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) translate(-50%, ${anchorY})`;
    el.style.opacity = '1';
  };

  useLayoutEffect(() => {
    if (hoveredNode) {
      applyCalloutPosition(latestCalloutPos.current);
    }
  }, [hoveredNode]);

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
        variant: latest.current.variant,
        pulseDirection: latest.current.pulseDirection,
        scrollProgress: latest.current.scrollProgress,
        initialNodes: latest.current.snapshot,
        initialSelectedId: latest.current.selectedId,
        onSelectNode: (id) => latest.current.onSelectNode?.(id),
        onHoverChange: (info) => {
          setHoveredNode((prev) => {
            if (
              prev?.id === info?.id &&
              prev?.label === info?.label &&
              prev?.kind === info?.kind &&
              prev?.weight === info?.weight
            ) {
              return prev;
            }
            return info;
          });
        },
        onCalloutPosition: applyCalloutPosition,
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

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setPulseDirection(pulseDirection);
  }, [pulseDirection]);

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setVariant(variant);
  }, [variant]);

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setScrollProgress(scrollProgress);
  }, [scrollProgress]);

  const lastPulse = useRef(hydrationPulse);
  useEffect(() => {
    if (hydrationPulse === lastPulse.current) return;
    lastPulse.current = hydrationPulse;
    apiRef.current?.pulse(latest.current.pulseDirection);
  }, [hydrationPulse]);

  const classes = ['state-tree-canvas', failed ? 'state-tree-canvas--fallback' : '', className ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={containerRef}
      className={classes}
      data-theme-variant={theme}
      data-variant={variant}
      role="img"
      aria-label={label ?? describe(snapshot, selectedId)}
    >
      {failed ? <div className="state-tree-canvas__fallback" aria-hidden="true" /> : null}
      {hoveredNode && !failed ? (
        <div
          ref={calloutRef}
          className="state-tree-canvas__callout"
          role="status"
          aria-live="polite"
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            pointerEvents: 'none',
            zIndex: 4,
            opacity: 0,
            padding: '0.45rem 0.7rem',
            borderRadius: 'var(--radius-sm, 0.5rem)',
            background: 'var(--surface-frosted, rgba(11, 20, 20, 0.78))',
            border: '1px solid var(--border-strong, rgba(230, 239, 239, 0.2))',
            backdropFilter: 'blur(14px)',
            WebkitBackdropFilter: 'blur(14px)',
            color: 'var(--text, #e6efef)',
            boxShadow: '0 10px 28px rgba(9, 23, 22, 0.26)',
            fontFamily: 'var(--font-sans, sans-serif)',
            fontSize: '0.8125rem',
            lineHeight: 1.35,
            whiteSpace: 'nowrap',
            transition: 'opacity 140ms ease',
            willChange: 'transform, opacity',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 600 }}>
            <span
              aria-hidden="true"
              style={{
                width: '0.5rem',
                height: '0.5rem',
                borderRadius: '999px',
                backgroundColor: PALETTES[theme].kinds[hoveredNode.kind],
                boxShadow: `0 0 8px ${PALETTES[theme].kinds[hoveredNode.kind]}`,
                flexShrink: 0,
              }}
            />
            <span>{hoveredNode.label}</span>
          </div>
          <div
            style={{
              marginTop: '0.12rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.45rem',
              fontSize: '0.75rem',
              color: 'var(--text-muted, #8ea3a3)',
              fontFamily: 'var(--font-mono, monospace)',
            }}
          >
            <span>{hoveredNode.kind}</span>
            <span aria-hidden="true">·</span>
            <span>weight {hoveredNode.weight.toFixed(1)}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default StateTreeCanvas;
