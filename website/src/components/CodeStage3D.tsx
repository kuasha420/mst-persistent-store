import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type CodeStagePulseTone = 'accent' | 'derived' | 'migrated' | 'error';

export interface CodeStage3DProps {
  theme: 'dark' | 'light';
  pulse: number;
  pulseTone?: CodeStagePulseTone;
  spatial3d: boolean;
  pointerRef: RefObject<{ x: number; y: number }>;
  activeLineRatio?: number;
  className?: string;
}

interface ToneColors {
  rim: string;
  glow: string;
  ribbon: string;
}

interface StagePalette {
  glass: string;
  glassInner: string;
  glassEmissive: string;
  glassOpacity: number;
  innerOpacity: number;
  rimBase: string;
  innerRimBase: string;
  mote: string;
  ambient: number;
  key: number;
  rimLight: number;
  exposure: number;
  envIntensity: number;
  additive: THREE.Blending;
  tones: Record<CodeStagePulseTone, ToneColors>;
  fallbackBg: string;
  fallbackBorder: string;
}

const PALETTES: Record<'dark' | 'light', StagePalette> = {
  dark: {
    glass: '#142626',
    glassInner: '#1b3433',
    glassEmissive: '#0c1b1b',
    glassOpacity: 0.34,
    innerOpacity: 0.24,
    rimBase: '#68c3b7',
    innerRimBase: '#9ad9cf',
    mote: '#cfe9e5',
    ambient: 0.42,
    key: 1.45,
    rimLight: 1.05,
    exposure: 1.04,
    envIntensity: 0.62,
    additive: THREE.AdditiveBlending,
    tones: {
      accent: { rim: '#68c3b7', glow: '#9ae4da', ribbon: '#7fd6ca' },
      derived: { rim: '#7ebad8', glow: '#b6ddf0', ribbon: '#8fc5e0' },
      migrated: { rim: '#e2b77a', glow: '#f2d3a2', ribbon: '#e6c18a' },
      error: { rim: '#dc7a7a', glow: '#f0a6a6', ribbon: '#e08b8b' },
    },
    fallbackBg: 'rgba(18, 30, 30, 0.56)',
    fallbackBorder: 'rgba(104, 195, 183, 0.28)',
  },
  light: {
    glass: '#dce9e7',
    glassInner: '#eef5f4',
    glassEmissive: '#c8dedb',
    glassOpacity: 0.42,
    innerOpacity: 0.32,
    rimBase: '#1d7d72',
    innerRimBase: '#3c968b',
    mote: '#4f7f7a',
    ambient: 0.74,
    key: 1.15,
    rimLight: 0.65,
    exposure: 0.96,
    envIntensity: 0.5,
    additive: THREE.NormalBlending,
    tones: {
      accent: { rim: '#1d7d72', glow: '#369a8e', ribbon: '#298d81' },
      derived: { rim: '#357799', glow: '#5393b3', ribbon: '#4185a6' },
      migrated: { rim: '#b67832', glow: '#cf924b', ribbon: '#bf823d' },
      error: { rim: '#bd4b4b', glow: '#d46a6a', ribbon: '#c75959' },
    },
    fallbackBg: 'rgba(245, 249, 248, 0.68)',
    fallbackBorder: 'rgba(29, 125, 114, 0.26)',
  },
};

const MAX_PIXEL_RATIO = 2;
const CAMERA_FOV = 32;
const CAMERA_Z = 6.98;
const RIPPLE_COUNT = 4;
const RIPPLE_DURATION = 1.35;
const SHIMMER_DURATION = 0.95;
const MOTE_COUNT = 54;

interface RippleState {
  line: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>;
  startedAt: number;
  tone: CodeStagePulseTone;
}

interface StageSceneOptions {
  theme: 'dark' | 'light';
  pulseTone: CodeStagePulseTone;
  spatial3d: boolean;
  activeLineRatio: number;
  pointerRef: RefObject<{ x: number; y: number }>;
  onContextLost: () => void;
}

interface StageSceneApi {
  setTheme(theme: 'dark' | 'light'): void;
  setPulseTone(tone: CodeStagePulseTone): void;
  setSpatial3d(spatial3d: boolean): void;
  setActiveLineRatio(ratio: number): void;
  triggerPulse(tone: CodeStagePulseTone): void;
  dispose(): void;
}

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

function easeOutCubic(x: number): number {
  return 1 - Math.pow(1 - x, 3);
}

function pulseEnvelope(x: number): number {
  if (x <= 0 || x >= 1) return 0;
  return Math.sin(Math.PI * Math.pow(x, 0.58)) * (1 - x);
}

function clampRatio(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0.25;
  return Math.min(1, Math.max(0, value));
}

function supportsWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    return Boolean(probe.getContext('webgl2') ?? probe.getContext('webgl'));
  } catch {
    return false;
  }
}

function createHaloTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(245, 250, 249, 1)');
    g.addColorStop(0.28, 'rgba(245, 250, 249, 0.5)');
    g.addColorStop(0.65, 'rgba(245, 250, 249, 0.1)');
    g.addColorStop(1, 'rgba(245, 250, 249, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createScanRibbonTexture(): THREE.CanvasTexture {
  const width = 256;
  const height = 64;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const image = ctx.createImageData(width, height);
    const data = image.data;
    for (let y = 0; y < height; y++) {
      const ny = (y / (height - 1)) * 2 - 1;
      const vProfile = Math.exp(-ny * ny * 5.2);
      for (let x = 0; x < width; x++) {
        const nx = (x / (width - 1)) * 2 - 1;
        const hProfile = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(nx), 2.8)), 1.4);
        const alpha = Math.round(vProfile * hProfile * 255);
        const idx = (y * width + x) * 4;
        data[idx] = 242;
        data[idx + 1] = 249;
        data[idx + 2] = 248;
        data[idx + 3] = alpha;
      }
    }
    ctx.putImageData(image, 0, 0);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createCodeStageScene(container: HTMLElement, options: StageSceneOptions): StageSceneApi {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.outline = 'none';
  canvas.style.pointerEvents = 'none';

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'low-power',
  });
  container.appendChild(canvas);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  renderer.setClearColor(0x091716, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const roomEnvironment = new RoomEnvironment();
  const envTarget = pmrem.fromScene(roomEnvironment, 0.04);
  scene.environment = envTarget.texture;

  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 40);
  camera.position.set(0, 0, CAMERA_Z);
  camera.lookAt(0, 0, 0);

  const ambientLight = new THREE.AmbientLight(0xeef5f4, 0.45);
  const keyLight = new THREE.DirectionalLight(0xf3f9f8, 1.4);
  keyLight.position.set(2.8, 4.2, 5.2);
  const rimLight = new THREE.DirectionalLight(0x9ad9cf, 1.0);
  rimLight.position.set(-3.6, -1.8, -2.4);
  scene.add(ambientLight, keyLight, rimLight);

  const plinthPivot = new THREE.Group();
  scene.add(plinthPivot);

  const haloTexture = createHaloTexture();
  const ribbonTexture = createScanRibbonTexture();

  // Outer translucent bevelled architectural glass plinth.
  const outerBoxGeometry = new THREE.BoxGeometry(1, 1, 0.14);
  const outerGlassMaterial = new THREE.MeshPhysicalMaterial({
    roughness: 0.14,
    metalness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    ior: 1.48,
    reflectivity: 0.92,
    iridescence: 0.28,
    iridescenceIOR: 1.32,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const outerPlinth = new THREE.Mesh(outerBoxGeometry, outerGlassMaterial);
  outerPlinth.position.set(0, 0, -0.02);

  const outerEdgesGeometry = new THREE.EdgesGeometry(outerBoxGeometry);
  const outerEdgesMaterial = new THREE.LineBasicMaterial({
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const outerEdges = new THREE.LineSegments(outerEdgesGeometry, outerEdgesMaterial);
  outerEdges.position.copy(outerPlinth.position);

  // Inner stepped bevel plate for crisp double-rim architectural depth.
  const innerBoxGeometry = new THREE.BoxGeometry(1, 1, 0.06);
  const innerGlassMaterial = new THREE.MeshPhysicalMaterial({
    roughness: 0.1,
    metalness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    ior: 1.5,
    reflectivity: 0.95,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const innerPlinth = new THREE.Mesh(innerBoxGeometry, innerGlassMaterial);
  innerPlinth.position.set(0, 0, 0.06);

  const innerEdgesGeometry = new THREE.EdgesGeometry(innerBoxGeometry);
  const innerEdgesMaterial = new THREE.LineBasicMaterial({
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
  });
  const innerEdges = new THREE.LineSegments(innerEdgesGeometry, innerEdgesMaterial);
  innerEdges.position.copy(innerPlinth.position);

  // Four precision chamfer corner struts linking outer rim to inner stepped plate.
  const cornerPositions = new Float32Array(24);
  const cornerGeometry = new THREE.BufferGeometry();
  cornerGeometry.setAttribute('position', new THREE.BufferAttribute(cornerPositions, 3));
  const cornerMaterial = new THREE.LineBasicMaterial({
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const cornerStruts = new THREE.LineSegments(cornerGeometry, cornerMaterial);

  // Soft depth aura behind the glass plinth.
  const backAuraGeometry = new THREE.PlaneGeometry(1, 1);
  const backAuraMaterial = new THREE.MeshBasicMaterial({
    map: haloTexture,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
  });
  const backAura = new THREE.Mesh(backAuraGeometry, backAuraMaterial);
  backAura.position.set(0, 0, -0.35);

  // Luminous depth horizon scan-ribbon and guide filament aligned to activeLineRatio.
  const scanRibbonGeometry = new THREE.PlaneGeometry(1, 1);
  const scanRibbonMaterial = new THREE.MeshBasicMaterial({
    map: ribbonTexture,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const scanRibbon = new THREE.Mesh(scanRibbonGeometry, scanRibbonMaterial);
  scanRibbon.position.set(0, 0, 0.098);

  const scanFilamentGeometry = new THREE.PlaneGeometry(1, 1);
  const scanFilamentMaterial = new THREE.MeshBasicMaterial({
    map: ribbonTexture,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  const scanFilament = new THREE.Mesh(scanFilamentGeometry, scanFilamentMaterial);
  scanFilament.position.set(0, 0, 0.104);

  const tickGeometry = new THREE.PlaneGeometry(0.055, 0.016);
  const tickMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const leftTick = new THREE.Mesh(tickGeometry, tickMaterial);
  const rightTick = new THREE.Mesh(tickGeometry, tickMaterial);
  leftTick.position.set(0, 0, 0.106);
  rightTick.position.set(0, 0, 0.106);

  plinthPivot.add(
    backAura,
    outerPlinth,
    outerEdges,
    innerPlinth,
    innerEdges,
    cornerStruts,
    scanRibbon,
    scanFilament,
    leftTick,
    rightTick,
  );

  // Expanding rectangular architectural pulse ripples.
  const rippleBoxGeometry = new THREE.BoxGeometry(1, 1, 0.02);
  const rippleBaseEdges = new THREE.EdgesGeometry(rippleBoxGeometry);
  rippleBoxGeometry.dispose();

  const ripples: RippleState[] = [];
  for (let i = 0; i < RIPPLE_COUNT; i++) {
    const material = new THREE.LineBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const line = new THREE.LineSegments(rippleBaseEdges, material);
    line.position.set(0, 0, 0.08);
    line.visible = false;
    plinthPivot.add(line);
    ripples.push({ line, startedAt: -Infinity, tone: options.pulseTone });
  }

  // Soft drifting mineral motes distributed behind and around the plinth.
  const moteBasePositions = new Float32Array(MOTE_COUNT * 3);
  const motePositions = new Float32Array(MOTE_COUNT * 3);
  const moteSeeds = new Float32Array(MOTE_COUNT);
  for (let i = 0; i < MOTE_COUNT; i++) {
    const h = hashString(`code-stage-mote-${i}`);
    const rx = ((h & 0xfff) / 0xfff) * 2 - 1;
    const ry = (((h >>> 12) & 0xfff) / 0xfff) * 2 - 1;
    const rz = (((h >>> 24) & 0xff) / 0xff) * 1.4 - 0.95;
    moteBasePositions[i * 3] = rx;
    moteBasePositions[i * 3 + 1] = ry;
    moteBasePositions[i * 3 + 2] = rz;
    motePositions[i * 3] = rx * 3.2;
    motePositions[i * 3 + 1] = ry * 1.8;
    motePositions[i * 3 + 2] = rz;
    moteSeeds[i] = ((h >>> 6) & 0x3ff) / 1023;
  }
  const moteGeometry = new THREE.BufferGeometry();
  const motePositionAttr = new THREE.BufferAttribute(motePositions, 3);
  moteGeometry.setAttribute('position', motePositionAttr);

  const moteMaterial = new THREE.PointsMaterial({
    size: 0.055,
    map: haloTexture,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const motes = new THREE.Points(moteGeometry, moteMaterial);
  scene.add(motes);

  // Runtime state.
  let theme: 'dark' | 'light' = options.theme;
  let palette = PALETTES[theme];
  let activeTone: CodeStagePulseTone = options.pulseTone;
  let spatial3d = options.spatial3d;
  let targetLineRatio = clampRatio(options.activeLineRatio);
  let smoothLineRatio = targetLineRatio;

  let plinthWidth = 4.2;
  let plinthHeight = 3.2;
  let innerWidth = 4.02;
  let innerHeight = 3.02;
  let visibleHalfW = 2.6;
  let visibleHalfH = 2.0;

  let shimmerStartedAt = -Infinity;
  let shimmerTone: CodeStagePulseTone = activeTone;
  let frame = 0;
  let staticFrame = 0;
  let lastFrame = 0;
  let inView = true;
  let pageVisible = document.visibilityState !== 'hidden';
  let disposed = false;

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;

  const tempBaseColor = new THREE.Color();
  const tempToneColor = new THREE.Color();
  const tempGlowColor = new THREE.Color();

  const now = () => performance.now() / 1000;
  const shouldAnimate = () => !disposed && inView && pageVisible && !reducedMotion;

  function applyPalette() {
    palette = PALETTES[theme];
    const toneColors = palette.tones[activeTone];

    renderer.toneMappingExposure = palette.exposure;
    scene.environmentIntensity = palette.envIntensity;
    ambientLight.intensity = palette.ambient;
    keyLight.intensity = palette.key;
    rimLight.intensity = palette.rimLight;
    rimLight.color.set(toneColors.rim);

    outerGlassMaterial.color.set(palette.glass);
    outerGlassMaterial.emissive.set(palette.glassEmissive);
    outerGlassMaterial.emissiveIntensity = 0.2;
    outerGlassMaterial.opacity = palette.glassOpacity;

    innerGlassMaterial.color.set(palette.glassInner);
    innerGlassMaterial.emissive.set(palette.glassEmissive);
    innerGlassMaterial.emissiveIntensity = 0.14;
    innerGlassMaterial.opacity = palette.innerOpacity;

    outerEdgesMaterial.color.set(palette.rimBase);
    innerEdgesMaterial.color.set(palette.innerRimBase);
    cornerMaterial.color.set(palette.innerRimBase);

    backAuraMaterial.color.set(toneColors.glow);
    backAuraMaterial.blending = palette.additive;
    backAuraMaterial.needsUpdate = true;

    scanRibbonMaterial.color.set(toneColors.ribbon);
    scanRibbonMaterial.blending = palette.additive;
    scanRibbonMaterial.needsUpdate = true;

    scanFilamentMaterial.color.set(toneColors.glow);
    scanFilamentMaterial.blending = palette.additive;
    scanFilamentMaterial.needsUpdate = true;

    tickMaterial.color.set(toneColors.glow);

    moteMaterial.color.set(palette.mote);
    moteMaterial.blending = palette.additive;
    moteMaterial.needsUpdate = true;

    for (const ripple of ripples) {
      ripple.line.material.color.set(palette.tones[ripple.tone].glow);
    }
  }

  function updatePlinthDimensions(widthPx: number, heightPx: number) {
    const aspect = Math.max(0.2, widthPx / Math.max(1, heightPx));
    visibleHalfH = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) * CAMERA_Z;
    visibleHalfW = visibleHalfH * aspect;

    plinthWidth = Math.max(0.6, visibleHalfW * 2 * 0.84);
    plinthHeight = Math.max(0.6, visibleHalfH * 2 * 0.82);

    const bevelInset = Math.min(0.18, plinthWidth * 0.05, plinthHeight * 0.05);
    innerWidth = Math.max(0.3, plinthWidth - bevelInset);
    innerHeight = Math.max(0.3, plinthHeight - bevelInset);

    outerPlinth.scale.set(plinthWidth, plinthHeight, 1);
    outerEdges.scale.set(plinthWidth, plinthHeight, 1);
    innerPlinth.scale.set(innerWidth, innerHeight, 1);
    innerEdges.scale.set(innerWidth, innerHeight, 1);

    backAura.scale.set(plinthWidth * 1.15, plinthHeight * 1.15, 1);
    scanRibbon.scale.set(plinthWidth * 1.04, Math.max(0.24, plinthHeight * 0.13), 1);
    scanFilament.scale.set(innerWidth * 0.98, 0.016, 1);

    leftTick.position.x = -plinthWidth * 0.5;
    rightTick.position.x = plinthWidth * 0.5;

    // Update 4 diagonal chamfer struts linking outer front corners to inner front corners.
    const ox = plinthWidth * 0.5;
    const oy = plinthHeight * 0.5;
    const oz = 0.05;
    const ix = innerWidth * 0.5;
    const iy = innerHeight * 0.5;
    const iz = 0.09;
    const corners: [number, number][] = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ];
    for (let i = 0; i < corners.length; i++) {
      const [sx, sy] = corners[i];
      const base = i * 6;
      cornerPositions[base] = sx * ox;
      cornerPositions[base + 1] = sy * oy;
      cornerPositions[base + 2] = oz;
      cornerPositions[base + 3] = sx * ix;
      cornerPositions[base + 4] = sy * iy;
      cornerPositions[base + 5] = iz;
    }
    cornerGeometry.attributes.position.needsUpdate = true;
    cornerGeometry.computeBoundingSphere();
  }

  function update(t: number, dt: number, settle: boolean) {
    // 1. Plinth spatial tilt tracking pointerRef.current.
    if (spatial3d && !reducedMotion && !settle) {
      const ptr = options.pointerRef.current;
      const rawX = ptr && Number.isFinite(ptr.x) ? ptr.x : 0;
      const rawY = ptr && Number.isFinite(ptr.y) ? ptr.y : 0;
      const px = THREE.MathUtils.clamp(rawX, -1, 1);
      const py = THREE.MathUtils.clamp(rawY, -1, 1);

      const targetRotY = px * 0.14 + Math.sin(t * 0.52) * 0.008;
      const targetRotX = -py * 0.085 + Math.cos(t * 0.41) * 0.006;
      const targetPosX = px * 0.06;
      const targetPosY = -py * 0.04;

      const damp = 1 - Math.exp(-dt * 6.5);
      plinthPivot.rotation.x = THREE.MathUtils.lerp(plinthPivot.rotation.x, targetRotX, damp);
      plinthPivot.rotation.y = THREE.MathUtils.lerp(plinthPivot.rotation.y, targetRotY, damp);
      plinthPivot.position.x = THREE.MathUtils.lerp(plinthPivot.position.x, targetPosX, damp);
      plinthPivot.position.y = THREE.MathUtils.lerp(plinthPivot.position.y, targetPosY, damp);
    } else if (reducedMotion || settle) {
      plinthPivot.rotation.set(0, 0, 0);
      plinthPivot.position.set(0, 0, 0);
    } else {
      const damp = 1 - Math.exp(-dt * 7.5);
      plinthPivot.rotation.x = THREE.MathUtils.lerp(plinthPivot.rotation.x, 0, damp);
      plinthPivot.rotation.y = THREE.MathUtils.lerp(plinthPivot.rotation.y, 0, damp);
      plinthPivot.position.x = THREE.MathUtils.lerp(plinthPivot.position.x, 0, damp);
      plinthPivot.position.y = THREE.MathUtils.lerp(plinthPivot.position.y, 0, damp);
    }

    // 2. Smooth activeLineRatio horizon scan-ribbon and guide filament alignment.
    if (reducedMotion || settle) {
      smoothLineRatio = targetLineRatio;
    } else {
      const lineDamp = 1 - Math.exp(-dt * 10);
      smoothLineRatio = THREE.MathUtils.lerp(smoothLineRatio, targetLineRatio, lineDamp);
    }
    const scanHalfTravel = innerHeight * 0.42;
    const scanY = THREE.MathUtils.lerp(scanHalfTravel, -scanHalfTravel, smoothLineRatio);
    scanRibbon.position.y = scanY;
    scanFilament.position.y = scanY;
    leftTick.position.y = scanY;
    rightTick.position.y = scanY;

    // 3. Rim shimmer and pulse tone modulation.
    let shimmer = 0;
    if (!reducedMotion && !settle && Number.isFinite(shimmerStartedAt)) {
      const progress = (t - shimmerStartedAt) / SHIMMER_DURATION;
      if (progress >= 0 && progress < 1) {
        shimmer = pulseEnvelope(progress);
      }
    }

    const activeToneColors = palette.tones[activeTone];
    const shimmerToneColors = palette.tones[shimmerTone];

    tempBaseColor.set(palette.rimBase);
    tempToneColor.set(shimmer > 0.001 ? shimmerToneColors.rim : activeToneColors.rim);
    tempGlowColor.set(shimmer > 0.001 ? shimmerToneColors.glow : activeToneColors.glow);

    const toneBlend = 0.25 + shimmer * 0.75;
    outerEdgesMaterial.color.copy(tempBaseColor).lerp(tempGlowColor, toneBlend);
    outerEdgesMaterial.opacity = (theme === 'dark' ? 0.36 : 0.34) + shimmer * 0.56;

    tempBaseColor.set(palette.innerRimBase);
    innerEdgesMaterial.color.copy(tempBaseColor).lerp(tempGlowColor, toneBlend);
    innerEdgesMaterial.opacity = (theme === 'dark' ? 0.22 : 0.2) + shimmer * 0.48;

    cornerMaterial.color.copy(innerEdgesMaterial.color);
    cornerMaterial.opacity = 0.28 + shimmer * 0.52;

    outerGlassMaterial.emissive.copy(tempToneColor);
    outerGlassMaterial.emissiveIntensity = 0.14 + shimmer * 0.38;

    backAuraMaterial.color.copy(tempGlowColor);
    backAuraMaterial.opacity = (theme === 'dark' ? 0.14 : 0.1) + shimmer * 0.18;

    const breathe = reducedMotion || settle ? 0 : Math.sin(t * 1.4) * 0.03;
    scanRibbonMaterial.color.copy(tempToneColor);
    scanRibbonMaterial.opacity = (theme === 'dark' ? 0.18 : 0.14) + shimmer * 0.24 + breathe;

    scanFilamentMaterial.color.copy(tempGlowColor);
    scanFilamentMaterial.opacity = (theme === 'dark' ? 0.56 : 0.48) + shimmer * 0.4;

    tickMaterial.color.copy(tempGlowColor);
    tickMaterial.opacity = 0.65 + shimmer * 0.35;

    // 4. Expanding energy pulse ripples.
    for (const ripple of ripples) {
      const progress = (t - ripple.startedAt) / RIPPLE_DURATION;
      if (reducedMotion || settle || progress < 0 || progress >= 1) {
        ripple.line.visible = false;
        continue;
      }
      ripple.line.visible = true;
      const eased = easeOutCubic(progress);
      const expand = eased * Math.min(plinthWidth, plinthHeight) * 0.22;
      ripple.line.scale.set(plinthWidth + expand, plinthHeight + expand, 1);
      ripple.line.material.color.set(palette.tones[ripple.tone].glow);
      ripple.line.material.opacity = pulseEnvelope(progress) * (theme === 'dark' ? 0.72 : 0.58);
    }

    // 5. Soft drifting mineral motes.
    const spreadX = visibleHalfW * 1.12;
    const spreadY = visibleHalfH * 1.12;
    for (let i = 0; i < MOTE_COUNT; i++) {
      const seed = moteSeeds[i];
      const bx = moteBasePositions[i * 3] * spreadX;
      const by = moteBasePositions[i * 3 + 1] * spreadY;
      const bz = moteBasePositions[i * 3 + 2];
      if (reducedMotion || settle) {
        motePositions[i * 3] = bx;
        motePositions[i * 3 + 1] = by;
        motePositions[i * 3 + 2] = bz;
      } else {
        motePositions[i * 3] = bx + Math.sin(t * 0.26 + seed * 12.56) * 0.14;
        motePositions[i * 3 + 1] = by + Math.cos(t * 0.22 + seed * 9.42) * 0.12;
        motePositions[i * 3 + 2] = bz + Math.sin(t * 0.18 + seed * 6.28) * 0.08;
      }
    }
    motePositionAttr.needsUpdate = true;
    moteMaterial.opacity = (theme === 'dark' ? 0.36 : 0.28) + shimmer * 0.12;
  }

  function renderFrame(settle: boolean) {
    const t = now();
    const dt = lastFrame ? Math.min(0.05, t - lastFrame) : 0.016;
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
    camera.updateProjectionMatrix();
    updatePlinthDimensions(width, height);
    if (scheduleRender) requestRender();
  }

  const resizeObserver = new ResizeObserver(() => resize(true));
  resizeObserver.observe(container);

  const intersectionObserver = new IntersectionObserver(
    (records) => {
      const record = records[records.length - 1];
      inView = record ? record.isIntersecting : true;
      if (inView) {
        startLoop();
      } else {
        stopLoop();
      }
    },
    { rootMargin: '120px' },
  );
  intersectionObserver.observe(container);

  const onVisibilityChange = () => {
    pageVisible = document.visibilityState !== 'hidden';
    if (pageVisible) {
      startLoop();
    } else {
      stopLoop();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onReducedMotionChange = (event: MediaQueryListEvent) => {
    reducedMotion = event.matches;
    if (reducedMotion) {
      stopLoop();
      requestRender();
    } else {
      startLoop();
    }
  };
  reducedMotionQuery.addEventListener('change', onReducedMotionChange);

  const onContextLost = (event: Event) => {
    event.preventDefault();
    stopLoop();
    options.onContextLost();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);

  applyPalette();
  resize(false);
  // Render initial frame synchronously on mount to prevent any blank flash before rAF.
  renderFrame(reducedMotion);
  startLoop();

  return {
    setTheme(nextTheme) {
      theme = nextTheme;
      applyPalette();
      requestRender();
    },
    setPulseTone(nextTone) {
      activeTone = nextTone;
      applyPalette();
      requestRender();
    },
    setSpatial3d(nextSpatial) {
      spatial3d = nextSpatial;
      requestRender();
    },
    setActiveLineRatio(nextRatio) {
      targetLineRatio = clampRatio(nextRatio);
      requestRender();
    },
    triggerPulse(tone) {
      activeTone = tone;
      shimmerTone = tone;
      if (reducedMotion) {
        applyPalette();
        requestRender();
        return;
      }
      const t = now();
      shimmerStartedAt = t;
      const oldest = ripples.reduce((best, item) => (item.startedAt < best.startedAt ? item : best));
      oldest.startedAt = t;
      oldest.tone = tone;
      applyPalette();
      if (!frame) requestRender();
    },
    dispose() {
      disposed = true;
      stopLoop();
      if (staticFrame) cancelAnimationFrame(staticFrame);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotionQuery.removeEventListener('change', onReducedMotionChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);

      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      scene.traverse((object) => {
        const renderable = object as THREE.Object3D & {
          geometry?: THREE.BufferGeometry;
          material?: THREE.Material | THREE.Material[];
        };
        if (renderable.geometry) geometries.add(renderable.geometry);
        if (Array.isArray(renderable.material)) {
          renderable.material.forEach((m) => materials.add(m));
        } else if (renderable.material) {
          materials.add(renderable.material);
        }
      });

      geometries.add(rippleBaseEdges);
      geometries.add(tickGeometry);
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());

      haloTexture.dispose();
      ribbonTexture.dispose();
      envTarget.dispose();
      roomEnvironment.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry.dispose();
          const material = mesh.material;
          if (Array.isArray(material)) {
            material.forEach((m) => m.dispose());
          } else {
            material.dispose();
          }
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

export function CodeStage3D({
  theme,
  pulse,
  pulseTone = 'accent',
  spatial3d,
  pointerRef,
  activeLineRatio = 0.25,
  className,
}: CodeStage3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<StageSceneApi | null>(null);
  const mountedRef = useRef(false);
  const [fallback, setFallback] = useState(false);

  const latest = useRef({
    theme,
    pulseTone,
    spatial3d,
    activeLineRatio,
    pointerRef,
  });
  latest.current = {
    theme,
    pulseTone,
    spatial3d,
    activeLineRatio,
    pointerRef,
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container || fallback) return;
    if (!supportsWebGL()) {
      setFallback(true);
      return;
    }

    let api: StageSceneApi;
    try {
      api = createCodeStageScene(container, {
        theme: latest.current.theme,
        pulseTone: latest.current.pulseTone,
        spatial3d: latest.current.spatial3d,
        activeLineRatio: clampRatio(latest.current.activeLineRatio),
        pointerRef: latest.current.pointerRef,
        onContextLost: () => setFallback(true),
      });
    } catch {
      setFallback(true);
      return;
    }

    apiRef.current = api;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      apiRef.current = null;
      api.dispose();
    };
  }, [fallback]);

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setPulseTone(pulseTone);
  }, [pulseTone]);

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setSpatial3d(spatial3d);
  }, [spatial3d]);

  useEffect(() => {
    if (!mountedRef.current) return;
    apiRef.current?.setActiveLineRatio(clampRatio(activeLineRatio));
  }, [activeLineRatio]);

  const lastPulseRef = useRef(pulse);
  useEffect(() => {
    if (pulse === lastPulseRef.current) return;
    lastPulseRef.current = pulse;
    apiRef.current?.triggerPulse(latest.current.pulseTone);
  }, [pulse]);

  const palette = PALETTES[theme];
  const toneColors = palette.tones[pulseTone];
  const clampedRatio = clampRatio(activeLineRatio);

  const rootStyle: CSSProperties = {
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
  };

  const fallbackStyle: CSSProperties = {
    position: 'relative',
    width: '100%',
    height: '100%',
    borderRadius: 'inherit',
    background: `radial-gradient(110% 80% at 50% 0%, ${toneColors.glow}18 0%, transparent 62%), ${palette.fallbackBg}`,
    border: `1px solid ${palette.fallbackBorder}`,
    boxShadow: `inset 0 1px 0 ${toneColors.glow}2e, inset 0 -1px 0 ${palette.fallbackBorder}`,
    overflow: 'hidden',
  };

  const fallbackScanStyle: CSSProperties = {
    position: 'absolute',
    left: '4%',
    right: '4%',
    top: `${8 + clampedRatio * 84}%`,
    height: '2px',
    transform: 'translateY(-50%)',
    background: `linear-gradient(90deg, transparent 0%, ${toneColors.ribbon}88 20%, ${toneColors.glow}cc 50%, ${toneColors.ribbon}88 80%, transparent 100%)`,
    opacity: 0.72,
  };

  return (
    <div
      ref={containerRef}
      className={className}
      data-theme-variant={theme}
      data-spatial={spatial3d ? 'true' : 'false'}
      data-fallback={fallback ? 'true' : 'false'}
      aria-hidden="true"
      style={rootStyle}
    >
      {fallback ? (
        <div style={fallbackStyle}>
          <div style={fallbackScanStyle} />
        </div>
      ) : null}
    </div>
  );
}

export default CodeStage3D;
