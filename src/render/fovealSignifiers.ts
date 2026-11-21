import * as THREE from 'three';
import {
  SIGHTLINE_RAYS,
  SIGHTLINE_THETA,
  type ChapterDef,
  type GameState,
  type ResolvedTile,
  type Sightline,
  type TileDef,
  type Vec3,
} from '../core/types';
import { computeWeldsForSightline, findEclipsingPillar } from '../core/topology';
import { nearestSightlineFromTheta, shortestAngleDelta } from './camera';
import type { Palette } from './materials';

const APPROACH_RAD = 0.68; // ~39 deg foveal approach cone around each orthographic sightline
const NOOP_RAYCAST = () => {};

const RUNE_DIAMOND_GEO = new THREE.OctahedronGeometry(0.085, 0);
const HALF_HALO_GEO = new THREE.TorusGeometry(0.24, 0.02, 8, 20, Math.PI * 0.85);
const LOCK_OCT_GEO = new THREE.TorusGeometry(0.32, 0.024, 8, 8);
const LOCK_TICK_GEO = new THREE.BoxGeometry(0.03, 0.022, 0.11);
const RIVET_GEO = new THREE.OctahedronGeometry(0.052, 0);
const PROP_RING_GEO = new THREE.TorusGeometry(0.41, 0.018, 8, 32);

function disableVisualRaycast(root: THREE.Object3D) {
  root.traverse((obj) => {
    obj.raycast = NOOP_RAYCAST;
  });
}

function foregroundSeamPoint(fromPos: Vec3, toPos: Vec3, dir: readonly [number, number], ray: Vec3) {
  const dFrom = fromPos[0] * ray[0] + fromPos[1] * ray[1] + fromPos[2] * ray[2];
  const dTo = toPos[0] * ray[0] + toPos[1] * ray[1] + toPos[2] * ray[2];
  if (dFrom >= dTo) {
    return new THREE.Vector3(fromPos[0] + dir[0] * 0.495, fromPos[1] + 0.03, fromPos[2] + dir[1] * 0.495);
  }
  return new THREE.Vector3(toPos[0] - dir[0] * 0.495, toPos[1] + 0.03, toPos[2] - dir[1] * 0.495);
}

export interface FovealTelemetry {
  hasValidSeam: boolean;
  seamCount: number;
  approach: number;
  lockStrength: number;
  locked: boolean;
  primarySeamWorld: [number, number, number] | null;
}

export interface FovealSignifierRig {
  readonly visualGroup: THREE.Group;
  readonly seamHitGroup: THREE.Group;
  readonly interactHitGroup: THREE.Group;
  clearProps: () => void;
  attachInteractSignifier: (tile: TileDef, tileGroup: THREE.Group) => void;
  update: (
    dt: number,
    time: number,
    chapter: ChapterDef,
    state: GameState,
    resolved: readonly ResolvedTile[],
    theta: number,
    alignStrength: number,
    hoveredTileId: string | null,
    introFlashBoost?: number,
  ) => FovealTelemetry;
}

/**
 * 3D Foveal Sightline Signifier & Direct Prop Affordance System:
 * 1. Projects sightline capture directly onto 3D severed gaps / eclipse seams inside the 2-5 deg foveal cone
 *    (converging golden astrolabe runes + seam halos that snap crisp gold at capture lock).
 * 2. Mounts invisible 3D raycast capsules across aligned severed gaps (for CH.00 & direct gap-click SHIFT)
 *    and glowing 3D rivet/ring signifiers + generous hit volumes on Prisms & Clockwork Levers.
 */
export function createFovealSignifierRig(_palette: Palette): FovealSignifierRig {
  const visualGroup = new THREE.Group();
  const seamHitGroup = new THREE.Group();
  const interactHitGroup = new THREE.Group();

  // Warm saturated gold (low blue channel prevents RGB >= 246 whiteout while blooming richly!)
  const convergeMat = new THREE.MeshStandardMaterial({
    color: '#f4a828',
    emissive: '#e6840e',
    emissiveIntensity: 1.65,
    roughness: 0.24,
    metalness: 0.62,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  const lockGoldMat = new THREE.MeshStandardMaterial({
    color: '#ffbe3b',
    emissive: '#f59212',
    emissiveIntensity: 1.92,
    roughness: 0.18,
    metalness: 0.72,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5,
  });

  const hitInvisibleMat = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  interface PropSignifierEntry {
    tileId: string;
    kind: 'prism' | 'lever';
    ringGrp: THREE.Group;
    mat: THREE.MeshStandardMaterial;
    hitMesh: THREE.Mesh;
    tileGroup: THREE.Group;
  }

  const propEntries: PropSignifierEntry[] = [];
  let cachedKey = '';
  let cachedSeamNodes: {
    pA: THREE.Vector3;
    pB: THREE.Vector3;
    fg: THREE.Vector3;
    runeA: THREE.Group;
    runeB: THREE.Group;
    lockRing: THREE.Group;
  }[] = [];

  function makeRunePair(): THREE.Group {
    const g = new THREE.Group();
    const arc = new THREE.Mesh(HALF_HALO_GEO, convergeMat);
    arc.rotation.x = Math.PI / 2;
    const gem = new THREE.Mesh(RUNE_DIAMOND_GEO, convergeMat);
    gem.scale.set(0.85, 1.35, 0.85);
    gem.position.y = 0.09;
    g.add(arc, gem);
    return g;
  }

  function makeLockRing(): THREE.Group {
    const g = new THREE.Group();
    const oct = new THREE.Mesh(LOCK_OCT_GEO, lockGoldMat);
    oct.rotation.x = Math.PI / 2;
    oct.rotation.z = Math.PI / 8;
    g.add(oct);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const tick = new THREE.Mesh(LOCK_TICK_GEO, lockGoldMat);
      tick.position.set(Math.sin(a) * 0.37, 0.01, Math.cos(a) * 0.37);
      tick.rotation.y = a;
      g.add(tick);
    }
    return g;
  }

  function rebuildSeamCache(
    chapter: ChapterDef,
    state: GameState,
    resolved: readonly ResolvedTile[],
    nearS: Sightline,
  ) {
    visualGroup.clear();
    seamHitGroup.clear();
    cachedSeamNodes = [];

    if (state.isOrtho) return;

    const ray = SIGHTLINE_RAYS[nearS];
    const welds = computeWeldsForSightline(chapter, state, nearS, true);
    const seen = new Set<string>();

    for (const w of welds) {
      const pairKey = w.fromId < w.toId ? `${w.fromId}:${w.toId}` : `${w.toId}:${w.fromId}`;
      if (seen.has(pairKey)) continue;
      seen.add(pairKey);

      const rawA = new THREE.Vector3(
        w.fromPos[0] + w.dir[0] * 0.46,
        w.fromPos[1] + 0.05,
        w.fromPos[2] + w.dir[1] * 0.46,
      );
      const rawB = new THREE.Vector3(
        w.toPos[0] - w.dir[0] * 0.46,
        w.toPos[1] + 0.05,
        w.toPos[2] - w.dir[1] * 0.46,
      );
      const rayVec = new THREE.Vector3(ray[0], ray[1], ray[2]);
      const dA = rawA.dot(rayVec);
      const dB = rawB.dot(rayVec);
      const dMax = Math.max(dA, dB);
      // Bring recessed background rune partially forward along sightline ray so foreground stone never buries it,
      // while preserving genuine perspective parallax gap separation when off-axis!
      const pA = rawA.clone().addScaledVector(rayVec, Math.max(0, (dMax - dA) / 3) * 0.55);
      const pB = rawB.clone().addScaledVector(rayVec, Math.max(0, (dMax - dB) / 3) * 0.55);
      const fg = foregroundSeamPoint(w.fromPos, w.toPos, w.dir, ray);

      const runeA = makeRunePair();
      const runeB = makeRunePair();
      runeB.rotation.y = Math.PI;
      const lockRing = makeLockRing();
      lockRing.position.copy(fg);

      visualGroup.add(runeA, runeB, lockRing);
      cachedSeamNodes.push({ pA, pB, fg, runeA, runeB, lockRing });

      // Invisible 3D seam capsule spanning the screen-projected gap for direct gap-click SHIFT!
      const h0 = pA.clone().lerp(pB, 0.14);
      const h1 = pA.clone().lerp(pB, 0.86);
      const spanLen = Math.max(0.45, h0.distanceTo(h1));
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, spanLen, 10), hitInvisibleMat);
      cyl.position.copy(h0).lerp(h1, 0.5);
      cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), h1.clone().sub(h0).normalize());
      cyl.userData.seamAction = 'shift';
      seamHitGroup.add(cyl);

      const fgDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.24, 12), hitInvisibleMat);
      fgDisc.position.copy(fg);
      fgDisc.userData.seamAction = 'shift';
      seamHitGroup.add(fgDisc);
    }

    // Also project foveal alignment halo onto eclipse obelisk/sentinel sightline seams (CH.03, CH.08)
    const testOrthoState: GameState = { ...state, sightline: nearS, isOrtho: true };
    for (const em of chapter.emitters ?? []) {
      const pillar = findEclipsingPillar(testOrthoState, resolved, em.pos);
      if (!pillar) continue;
      const pA = new THREE.Vector3(em.pos[0], em.pos[1], em.pos[2]);
      const pB = new THREE.Vector3(pillar.pos[0], pillar.pos[1] - 0.35, pillar.pos[2]);
      const fg = pA.clone().lerp(pB, 0.5);
      const runeA = makeRunePair();
      const runeB = makeRunePair();
      const lockRing = makeLockRing();
      lockRing.position.copy(fg);
      visualGroup.add(runeA, runeB, lockRing);
      cachedSeamNodes.push({ pA, pB, fg, runeA, runeB, lockRing });
    }

    disableVisualRaycast(visualGroup);
  }

  return {
    visualGroup,
    seamHitGroup,
    interactHitGroup,

    clearProps() {
      propEntries.length = 0;
      interactHitGroup.clear();
      cachedKey = '';
      visualGroup.clear();
      seamHitGroup.clear();
      cachedSeamNodes = [];
    },

    attachInteractSignifier(tile, tileGroup) {
      if (tile.kind !== 'prism' && tile.kind !== 'lever') return;
      const mat = new THREE.MeshStandardMaterial({
        color: tile.kind === 'prism' ? '#6be8ff' : '#f5b238',
        emissive: tile.kind === 'prism' ? '#199cb8' : '#db7d0e',
        emissiveIntensity: 1.35,
        roughness: 0.22,
        metalness: 0.65,
        transparent: true,
        opacity: 0.85,
      });

      const ringGrp = new THREE.Group();
      ringGrp.name = 'interactSignifier';
      const ring = new THREE.Mesh(PROP_RING_GEO, mat);
      ring.rotation.x = Math.PI / 2;
      if (tile.kind === 'lever') {
        ringGrp.position.set(0, 0.42, -0.37);
        ring.rotation.x = 0;
        ring.scale.setScalar(0.72);
      } else {
        ringGrp.position.set(0, 0.025, 0);
      }
      ringGrp.add(ring);

      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        const rv = new THREE.Mesh(RIVET_GEO, mat);
        if (tile.kind === 'lever') {
          rv.position.set(Math.cos(a) * 0.31, Math.sin(a) * 0.31, 0.02);
        } else {
          rv.position.set(Math.cos(a) * 0.42, 0.02, Math.sin(a) * 0.42);
        }
        ringGrp.add(rv);
      }
      disableVisualRaycast(ringGrp);
      tileGroup.add(ringGrp);

      // Generous 3D raycast sphere wrapping the prism crystal or cantilevered lever wheel
      const hitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(tile.kind === 'prism' ? 0.48 : 0.44, 12, 10),
        hitInvisibleMat,
      );
      hitMesh.userData.interactTileId = tile.id;
      interactHitGroup.add(hitMesh);

      propEntries.push({
        tileId: tile.id,
        kind: tile.kind,
        ringGrp,
        mat,
        hitMesh,
        tileGroup,
      });
    },

    update(_dt, time, chapter, state, resolved, theta, alignStrength, hoveredTileId, introFlashBoost = 0) {
      const nearS = nearestSightlineFromTheta(theta);
      const stateSig = `${chapter.index}|${nearS}|${state.isOrtho ? 1 : 0}|${state.prismInverted ? 1 : 0}|${state.turntables.join(',')}|${state.sealUnlocked ? 1 : 0}|${state.twinTileId ?? ''}`;
      if (stateSig !== cachedKey) {
        cachedKey = stateSig;
        rebuildSeamCache(chapter, state, resolved, nearS);
      }

      // Sync world-space hit spheres & calm 5s-breathing 3D rivet/ring signifiers on Prisms & Levers
      const worldCenter = new THREE.Vector3();
      for (const entry of propEntries) {
        const armed =
          state.playerTileId === entry.tileId ||
          (state.isOrtho && state.twinTileId === entry.tileId) ||
          hoveredTileId === entry.tileId;
        const pulse = 0.84 + 0.16 * Math.sin(time * (armed ? 1.35 : 0.85));
        if (entry.kind === 'prism') {
          entry.ringGrp.rotation.y = time * (armed ? 0.36 : 0.16);
          entry.mat.color.set(state.prismInverted ? '#ffc44d' : '#6be8ff');
          entry.mat.emissive.set(state.prismInverted ? '#e07d0c' : '#199cb8');
        } else {
          entry.ringGrp.rotation.z = time * (armed ? 0.32 : 0.14);
        }
        entry.mat.emissiveIntensity = (armed ? 1.85 : 1.15) * pulse;
        entry.mat.opacity = armed ? 0.95 : 0.68;

        const targetAnchor =
          entry.kind === 'prism'
            ? (entry.tileGroup.getObjectByName('prismAssembly') ?? entry.tileGroup)
            : (entry.tileGroup.getObjectByName('leverWheel') ?? entry.tileGroup);
        targetAnchor.getWorldPosition(worldCenter);
        entry.hitMesh.position.copy(worldCenter);
        entry.hitMesh.updateMatrixWorld();
      }

      if (state.isOrtho || cachedSeamNodes.length === 0) {
        seamHitGroup.visible = false;
        return {
          hasValidSeam: false,
          seamCount: 0,
          approach: 0,
          lockStrength: 0,
          locked: false,
          primarySeamWorld: null,
        };
      }

      const absD = Math.abs(shortestAngleDelta(theta, SIGHTLINE_THETA[nearS]));
      const rawApproach = THREE.MathUtils.clamp(1 - absD / APPROACH_RAD, 0, 1);
      const approach = rawApproach * rawApproach * (3 - 2 * rawApproach);
      const locked = alignStrength >= 0.88;
      seamHitGroup.visible = alignStrength > 0.35;

      const breath = 0.86 + 0.14 * Math.sin(time * 1.1);
      convergeMat.opacity = Math.min(1, approach * (locked ? 0.52 : 0.9) * breath + introFlashBoost * 0.45);
      convergeMat.emissiveIntensity = 1.32 + approach * 0.68 + introFlashBoost * 0.85;

      const lockAlpha = THREE.MathUtils.clamp((alignStrength - 0.18) / 0.68, 0, 1);
      lockGoldMat.opacity = Math.min(1, lockAlpha * (0.88 + 0.12 * breath) + introFlashBoost * 0.35);
      lockGoldMat.emissiveIntensity = 1.68 + lockAlpha * 0.45 * breath + introFlashBoost * 1.1;

      const spread = (1 - approach) * 0.38 + (locked ? 0.04 : 0.1);
      for (const node of cachedSeamNodes) {
        node.runeA.position.copy(node.pA).lerp(node.pB, 0.5 - spread);
        node.runeB.position.copy(node.pA).lerp(node.pB, 0.5 + spread);
        node.runeA.rotation.y = time * 0.38;
        node.runeB.rotation.y = -time * 0.38 + Math.PI;
        const lockScale =
          0.88 + lockAlpha * 0.14 + introFlashBoost * 0.18 + (locked ? 0.024 * Math.sin(time * 1.2) : 0);
        node.lockRing.scale.setScalar(lockScale);
        node.lockRing.rotation.y = locked ? 0 : time * 0.25;
      }

      const mid0 = cachedSeamNodes[0].pA.clone().lerp(cachedSeamNodes[0].pB, 0.5);
      return {
        hasValidSeam: approach > 0.02,
        seamCount: cachedSeamNodes.length,
        approach: +approach.toFixed(4),
        lockStrength: +alignStrength.toFixed(4),
        locked,
        primarySeamWorld: [mid0.x, mid0.y, mid0.z],
      };
    },
  };
}
