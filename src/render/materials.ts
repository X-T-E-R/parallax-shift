import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function seededRand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function toTex(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * Warm Monument Valley sandstone texture with strict linear albedo <= 0.62 (sRGB <= 204).
 * Deep mortar joints and ashlar cross-cuts keep welded tiles 100% legible without bloom washout.
 */
export function limestoneTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const [c, g] = makeCanvas(256, 256);
  const [bc, bg] = makeCanvas(256, 256);
  const r = seededRand(42);

  g.fillStyle = '#b29978';
  g.fillRect(0, 0, 256, 256);
  bg.fillStyle = '#9a9a9a';
  bg.fillRect(0, 0, 256, 256);

  const tints = ['#b79f7e', '#ac9372', '#afa686', '#b59b79'];
  for (let qy = 0; qy < 2; qy++) {
    for (let qx = 0; qx < 2; qx++) {
      g.fillStyle = tints[qy * 2 + qx];
      g.fillRect(14 + qx * 114, 14 + qy * 114, 114, 114);
    }
  }

  for (let i = 0; i < 1800; i++) {
    const light = r() > 0.52;
    const x = r() * 256;
    const y = r() * 256;
    const w = 1 + r() * 3;
    const h = 1 + r() * 3;
    g.fillStyle = light ? `rgba(198,182,154,${r() * 0.22})` : `rgba(74,54,32,${r() * 0.22})`;
    g.fillRect(x, y, w, h);
    bg.fillStyle = light ? `rgba(210,210,210,${r() * 0.25})` : `rgba(80,80,80,${r() * 0.25})`;
    bg.fillRect(x, y, w, h);
  }

  g.strokeStyle = 'rgba(72,50,28,0.42)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(128, 16); g.lineTo(128, 240);
  g.moveTo(16, 128); g.lineTo(240, 128);
  g.stroke();

  bg.strokeStyle = 'rgb(45,45,45)';
  bg.lineWidth = 3;
  bg.beginPath();
  bg.moveTo(128, 16); bg.lineTo(128, 240);
  bg.moveTo(16, 128); g.lineTo(240, 128);
  bg.stroke();

  g.strokeStyle = 'rgba(64,44,24,0.84)';
  g.lineWidth = 12;
  g.strokeRect(6, 6, 244, 244);

  g.strokeStyle = 'rgba(198,180,150,0.44)';
  g.lineWidth = 3;
  g.strokeRect(16, 16, 224, 224);

  g.strokeStyle = 'rgba(92,66,38,0.34)';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(128, 128, 44, 0, Math.PI * 2);
  g.stroke();

  bg.strokeStyle = 'rgb(24,24,24)';
  bg.lineWidth = 14;
  bg.strokeRect(6, 6, 244, 244);
  bg.strokeStyle = 'rgb(228,228,228)';
  bg.lineWidth = 4;
  bg.strokeRect(16, 16, 224, 224);

  return { map: toTex(c, true), bump: toTex(bc, false) };
}

export function brassTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256, 256);
  const grad = g.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#c49238');
  grad.addColorStop(0.5, '#9e6f1e');
  grad.addColorStop(1, '#ba862e');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(204,182,136,0.22)';
  g.lineWidth = 1.2;
  for (let rad = 16; rad < 178; rad += 8) {
    g.beginPath();
    g.arc(128, 128, rad, 0, Math.PI * 2);
    g.stroke();
  }
  return toTex(c);
}

export function amberBridgeTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256, 256);
  const grad = g.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, '#c68a2c');
  grad.addColorStop(0.5, '#9e6514');
  grad.addColorStop(1, '#bd8124');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);

  // Horological deck inlay: recessed border, gear dial & corner rivets
  g.strokeStyle = 'rgba(58,34,10,0.72)';
  g.lineWidth = 10;
  g.strokeRect(7, 7, 242, 242);
  g.strokeStyle = 'rgba(218,178,102,0.52)';
  g.lineWidth = 2.5;
  g.strokeRect(18, 18, 220, 220);

  g.strokeStyle = 'rgba(222,182,108,0.42)';
  g.lineWidth = 2;
  for (const r of [34, 62, 88]) {
    g.beginPath();
    g.arc(128, 128, r, 0, Math.PI * 2);
    g.stroke();
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    g.beginPath();
    g.moveTo(128 + Math.cos(a) * 34, 128 + Math.sin(a) * 34);
    g.lineTo(128 + Math.cos(a) * 88, 128 + Math.sin(a) * 88);
    g.stroke();
  }
  g.fillStyle = 'rgba(224,186,114,0.65)';
  for (const [rx, ry] of [[30, 30], [226, 30], [30, 226], [226, 226]]) {
    g.beginPath();
    g.arc(rx, ry, 5, 0, Math.PI * 2);
    g.fill();
  }
  return toTex(c);
}

export function cyanWaveTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256, 256);
  g.fillStyle = '#0e6f85';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(130,242,255,0.78)';
  g.lineWidth = 3.5;
  for (let i = -256; i < 512; i += 32) {
    g.beginPath();
    g.moveTo(i, 0);
    g.bezierCurveTo(i + 64, 96, i + 192, 160, i + 256, 256);
    g.stroke();
  }
  g.strokeStyle = 'rgba(180,250,255,0.65)';
  g.lineWidth = 4;
  g.strokeRect(8, 8, 240, 240);
  const tex = toTex(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function haloTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(64, 64);
  const grad = g.createRadialGradient(32, 32, 1, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.38, 'rgba(255,238,198,0.58)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return toTex(c, false);
}

export function nebulaCloudTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128, 128);
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,255,0.42)');
  grad.addColorStop(0.45, 'rgba(220,210,245,0.18)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return toTex(c, false);
}

export interface Palette {
  stone: THREE.MeshStandardMaterial;
  stoneArch: THREE.MeshStandardMaterial;
  stoneTrim: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  darkBronze: THREE.MeshStandardMaterial;
  walnut: THREE.MeshStandardMaterial;
  amberBridge: THREE.MeshPhysicalMaterial;
  cyanRail: THREE.MeshPhysicalMaterial;
  cyanTex: THREE.CanvasTexture;
  latticeBar: THREE.MeshPhysicalMaterial;
  prism: THREE.MeshPhysicalMaterial;
  prismCore: THREE.MeshStandardMaterial;
  ruby: THREE.MeshStandardMaterial;
  laserCore: THREE.MeshStandardMaterial;
  laserSheath: THREE.MeshBasicMaterial;
  eclipseCorona: THREE.MeshStandardMaterial;
  umbraFloor: THREE.MeshBasicMaterial;
  kintsugiGold: THREE.MeshStandardMaterial;
  weldChannel: THREE.MeshStandardMaterial;
  ghostBridge: THREE.MeshBasicMaterial;
  porcelain: THREE.MeshStandardMaterial;
  twinSilver: THREE.MeshStandardMaterial;
  courierCore: THREE.MeshStandardMaterial;
  haloTex: THREE.CanvasTexture;
  cloudTex: THREE.CanvasTexture;
}

export function createPalette(): Palette {
  const { map: stoneTex, bump: stoneBump } = limestoneTextures();
  const brassTex = brassTexture();
  const amberTex = amberBridgeTexture();
  const cyanTex = cyanWaveTexture();

  const polyOffset = {
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  };

  return {
    stone: new THREE.MeshStandardMaterial({
      map: stoneTex,
      bumpMap: stoneBump,
      bumpScale: 0.022,
      roughness: 0.6,
      metalness: 0.05,
    }),
    stoneArch: new THREE.MeshStandardMaterial({
      color: '#9e8466',
      bumpMap: stoneBump,
      bumpScale: 0.016,
      roughness: 0.72,
      metalness: 0.06,
    }),
    stoneTrim: new THREE.MeshStandardMaterial({ color: '#876840', roughness: 0.52, metalness: 0.34 }),
    brass: new THREE.MeshStandardMaterial({ map: brassTex, roughness: 0.3, metalness: 0.84 }),
    darkBronze: new THREE.MeshStandardMaterial({ color: '#422f1c', roughness: 0.44, metalness: 0.74 }),
    walnut: new THREE.MeshStandardMaterial({ color: '#52361f', roughness: 0.66, metalness: 0.08 }),
    amberBridge: new THREE.MeshPhysicalMaterial({
      map: amberTex,
      bumpMap: amberTex,
      bumpScale: 0.012,
      color: '#d49a34',
      emissive: '#6e3d06',
      emissiveIntensity: 0.22,
      roughness: 0.26,
      metalness: 0.76,
      clearcoat: 0.4,
      transparent: true,
      opacity: 1,
    }),
    cyanRail: new THREE.MeshPhysicalMaterial({
      map: cyanTex,
      color: '#22bed8',
      emissive: '#149bb8',
      emissiveIntensity: 1.45,
      roughness: 0.16,
      metalness: 0.15,
      clearcoat: 0.6,
      transparent: true,
      opacity: 0.92,
    }),
    cyanTex,
    latticeBar: new THREE.MeshPhysicalMaterial({
      color: '#b8842c',
      emissive: '#0e4c5e',
      emissiveIntensity: 0.12,
      roughness: 0.3,
      metalness: 0.8,
      transparent: true,
      opacity: 0.98,
    }),
    prism: new THREE.MeshPhysicalMaterial({
      color: '#bfeef7',
      emissive: '#1d8fa8',
      emissiveIntensity: 0.45,
      roughness: 0.06,
      metalness: 0.08,
      transmission: 0.52,
      thickness: 0.6,
      ior: 2.1,
      iridescence: 0.88,
      iridescenceIOR: 1.42,
      clearcoat: 1,
    }),
    prismCore: new THREE.MeshStandardMaterial({
      color: '#6df0ff',
      emissive: '#29d4f5',
      emissiveIntensity: 1.95,
      roughness: 0.15,
    }),
    ruby: new THREE.MeshStandardMaterial({
      color: '#d91624',
      emissive: '#ff2414',
      emissiveIntensity: 1.7,
      roughness: 0.2,
      metalness: 0.32,
    }),
    // High-contrast deep vermilion-gold core + dark-crimson sheath (zero pink sky washout!)
    laserCore: new THREE.MeshStandardMaterial({
      color: '#e01b22',
      emissive: '#ff3212',
      emissiveIntensity: 1.58,
      roughness: 0.2,
      ...polyOffset,
    }),
    laserSheath: new THREE.MeshBasicMaterial({
      color: '#8c0a14',
      transparent: true,
      opacity: 0.46,
      depthTest: true,
      depthWrite: false,
    }),
    eclipseCorona: new THREE.MeshStandardMaterial({
      color: '#ffad33',
      emissive: '#ff4b14',
      emissiveIntensity: 1.72,
      roughness: 0.24,
      side: THREE.DoubleSide,
      ...polyOffset,
    }),
    umbraFloor: new THREE.MeshBasicMaterial({
      color: '#1b3f5c',
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      ...polyOffset,
    }),
    kintsugiGold: new THREE.MeshStandardMaterial({
      color: '#ffc247',
      emissive: '#ff9c1a',
      emissiveIntensity: 1.85,
      roughness: 0.22,
      metalness: 0.65,
      ...polyOffset,
    }),
    weldChannel: new THREE.MeshStandardMaterial({
      color: '#3a2714',
      roughness: 0.48,
      metalness: 0.76,
      ...polyOffset,
    }),
    ghostBridge: new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.4, 0.96, 0.3),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
      ...polyOffset,
    }),
    porcelain: new THREE.MeshStandardMaterial({ color: '#cbc0ad', roughness: 0.44, metalness: 0.04 }),
    twinSilver: new THREE.MeshStandardMaterial({
      color: '#b8effa',
      emissive: '#186a82',
      emissiveIntensity: 0.24,
      roughness: 0.26,
      metalness: 0.84,
    }),
    courierCore: new THREE.MeshStandardMaterial({
      color: '#ffc24d',
      emissive: '#ff9614',
      emissiveIntensity: 2.0,
      roughness: 0.18,
    }),
    haloTex: haloTexture(),
    cloudTex: nebulaCloudTexture(),
  };
}
