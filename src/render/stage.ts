import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { activeSpectrum, type ActionOutcome, type ChapterDef, type GameState, type Sightline } from '../core/types';
import { chapterAltitude, computeArmillaryMilestones } from '../core/expeditionArc';
import { eclipsedEmitterIds, resolveTiles } from '../core/topology';
import { createPalette, type Palette } from './materials';
import {
  ProjectionCameraRig,
  TAN_HALF_FOV,
  computeChapterFraming,
  type CameraRigCallbacks,
} from './camera';
import { buildAstrolabePlinth, buildEmitterMesh, buildTileMesh, buildTurntableGear } from './meshes';
import { buildChapterArchitecture } from './architecture';
import { createCelestialSky, type CelestialSky } from './sky';
import {
  buildGrandArmillaryRings,
  buildMeridianHintBeacon,
  type GrandArmillaryRig,
  type MeridianHintRig,
} from './celestialFx';
import { CourierActors } from './courier';
import { rebuildStageOverlays } from './overlays';
import {
  createFovealSignifierRig,
  type FovealSignifierRig,
  type FovealTelemetry,
} from './fovealSignifiers';

export type PickedWorldTarget =
  | { kind: 'interact'; tileId: string }
  | { kind: 'seam' }
  | { kind: 'tile'; tileId: string }
  | null;

const PRISM_CYAN_COL = new THREE.Color('#bfeef7');
const PRISM_CYAN_EMI = new THREE.Color('#1d8fa8');
const PRISM_CORE_CYAN = new THREE.Color('#6df0ff');
const PRISM_CORE_CYAN_EMI = new THREE.Color('#29d4f5');

const PRISM_AMBER_COL = new THREE.Color('#ffe4ad');
const PRISM_AMBER_EMI = new THREE.Color('#c97210');
const PRISM_CORE_AMBER = new THREE.Color('#ffd266');
const PRISM_CORE_AMBER_EMI = new THREE.Color('#ff9614');

export class DioramaStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly rig: ProjectionCameraRig;
  readonly composer: EffectComposer;
  readonly palette: Palette;
  readonly actors: CourierActors;

  private readonly sun: THREE.DirectionalLight;
  private readonly sky: CelestialSky;
  private readonly stageAnchor = new THREE.Group();
  private readonly root = new THREE.Group();
  private readonly weldOverlay = new THREE.Group();
  private readonly ghostOverlay = new THREE.Group();
  private readonly laserGroup = new THREE.Group();
  private readonly hoverRing: THREE.Mesh;
  private readonly fovealRig: FovealSignifierRig;

  private plinthGroup: THREE.Group | null = null;
  private meridianHint: MeridianHintRig | null = null;
  private grandArmillary: GrandArmillaryRig | null = null;
  private hintSightline: Sightline | null = null;
  private hoveredTileId: string | null = null;
  private chapter!: ChapterDef;
  private state!: GameState;
  private tileGroups = new Map<string, THREE.Group>();
  private emitterGroups = new Map<string, THREE.Group>();
  private turntableGroups = new Map<number, { group: THREE.Group; targetRot: number }>();
  private lastPreviewSightline: Sightline = 0;
  private specMix = 0;
  private prismPolMix = 0;
  private altitude = 0;
  private targetAltitude = 0;
  private cloudVeil = 0;
  private weldFlash = 0;
  private claspAngle = 0;
  private hitstopRemaining = 0;
  private hitstopTotal = 0.12;
  private hitstopPhase = 0;
  private hitstopIntensity = 1;
  private time = 0;
  fovealTelemetry: FovealTelemetry = {
    hasValidSeam: false,
    seamCount: 0,
    approach: 0,
    lockStrength: 0,
    locked: false,
    primarySeamWorld: null,
  };

  constructor(canvas: HTMLCanvasElement, rigCallbacks: CameraRigCallbacks) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.34;

    this.palette = createPalette();
    this.rig = new ProjectionCameraRig(canvas, rigCallbacks);
    this.rig.setAspect(window.innerWidth / window.innerHeight);

    this.sky = createCelestialSky(this.palette.haloTex, this.palette.cloudTex);
    this.scene.add(
      this.sky.mesh,
      this.sky.mistGroup,
      this.sky.motes,
      new THREE.HemisphereLight('#fff0d4', '#3b3552', 0.64),
    );

    this.sun = new THREE.DirectionalLight('#ffdfad', 1.72);
    this.sun.position.set(8, 14, 7);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -13; sc.right = 13; sc.top = 13; sc.bottom = -13; sc.near = 1; sc.far = 40;
    this.sun.shadow.bias = -0.0005;
    this.fovealRig = createFovealSignifierRig(this.palette);
    this.stageAnchor.add(
      this.root,
      this.weldOverlay,
      this.ghostOverlay,
      this.laserGroup,
      this.fovealRig.visualGroup,
      this.fovealRig.seamHitGroup,
      this.fovealRig.interactHitGroup,
    );
    this.scene.add(this.sun, this.sun.target, this.stageAnchor);

    this.actors = new CourierActors(this.palette);
    this.hoverRing = new THREE.Mesh(
      new THREE.RingGeometry(0.29, 0.39, 28),
      new THREE.MeshBasicMaterial({
        color: '#e5a435',
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    this.hoverRing.rotation.x = -Math.PI / 2;
    this.stageAnchor.add(this.actors.courier, this.actors.twin, this.actors.fxGroup, this.hoverRing);

    const sz = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(sz.x, sz.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.rig.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(sz.x, sz.y), 0.28, 0.32, 0.98));
    this.composer.addPass(new OutputPass());
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    this.rig.setAspect(window.innerWidth / window.innerHeight);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    if (this.chapter) {
      const { center, halfHeight } = computeChapterFraming(this.chapter, this.rig.aspect);
      this.rig.baseHalfHeight = halfHeight;
      this.rig.target.copy(center);
    }
  }

  get currentAltitude(): number {
    return this.altitude;
  }

  get hitstopMs(): number {
    return Math.round(this.hitstopRemaining * 1000);
  }

  /**
   * 120ms ContactHitstop: freezes focal camera dolly & prop motion on decisive commits
   * with axis-aligned decaying horological detent micro-jitter before releasing motion.
   */
  triggerHitstop(durationSec = 0.12, intensity = 1) {
    this.hitstopTotal = Math.max(0.04, durationSec);
    this.hitstopRemaining = durationSec;
    this.hitstopPhase = 0;
    this.hitstopIntensity = intensity;
  }

  projectWorldToScreen(worldPos: readonly [number, number, number]): [number, number] {
    const v = new THREE.Vector3(
      worldPos[0] + this.stageAnchor.position.x,
      worldPos[1] + this.stageAnchor.position.y,
      worldPos[2] + this.stageAnchor.position.z,
    );
    v.applyMatrix4(this.rig.camera.matrixWorldInverse).applyMatrix4(this.rig.camera.projectionMatrix);
    return [((v.x + 1) * 0.5) * window.innerWidth, ((-v.y + 1) * 0.5) * window.innerHeight];
  }

  setMeridianHint(sightline: Sightline | null) {
    this.hintSightline = sightline;
  }

  setTransitionPose(liftY: number, cloudVeil: number, altitudeOverride?: number) {
    this.stageAnchor.position.set(0, liftY, 0);
    this.hitstopRemaining = 0;
    this.cloudVeil = cloudVeil;
    if (altitudeOverride !== undefined) {
      this.altitude = altitudeOverride;
      this.targetAltitude = altitudeOverride;
    }
  }

  loadChapter(chapter: ChapterDef, state: GameState, preserveAscent = false) {
    this.chapter = chapter;
    this.root.clear();
    this.tileGroups.clear();
    this.emitterGroups.clear();
    this.turntableGroups.clear();
    this.fovealRig.clearProps();
    this.hintSightline = null;
    this.hoveredTileId = null;
    this.grandArmillary = null;
    this.hitstopRemaining = 0;
    if (!preserveAscent) {
      this.stageAnchor.position.set(0, 0, 0);
      this.cloudVeil = 0;
    }
    this.targetAltitude = chapterAltitude(chapter.index);
    if (!preserveAscent) this.altitude = this.targetAltitude;

    const box = new THREE.Box3();
    for (const t of chapter.tiles) box.expandByPoint(new THREE.Vector3(t.pos[0], t.pos[1], t.pos[2]));
    const geoCenter = box.getCenter(new THREE.Vector3());
    const span = box.getSize(new THREE.Vector3());
    const plinthY = Math.min(-2.8, box.min.y - 1.9);
    const plinthRadius = Math.max(4.6, Math.max(span.x, span.z) * 0.66 + 1.8);

    this.plinthGroup = buildAstrolabePlinth(this.palette, geoCenter, plinthY, plinthRadius);
    this.root.add(this.plinthGroup);
    this.meridianHint = buildMeridianHintBeacon(this.palette, geoCenter, plinthY, plinthRadius);
    this.root.add(this.meridianHint.group);

    if (chapter.index === 8) {
      const goalTile = chapter.tiles.find((t) => t.kind === 'goal') ?? chapter.tiles[chapter.tiles.length - 1];
      this.grandArmillary = buildGrandArmillaryRings(this.palette, geoCenter, plinthRadius, goalTile.pos);
      this.root.add(this.grandArmillary.group);
    }

    this.root.add(buildChapterArchitecture(chapter, this.palette, plinthY));
    this.sun.target.position.copy(geoCenter);
    this.sun.position.set(geoCenter.x + 8, geoCenter.y + 14, geoCenter.z + 7);
    this.sky.mistGroup.position.set(geoCenter.x, Math.min(-0.4, box.min.y + 1.2), geoCenter.z);
    this.sky.motes.position.set(geoCenter.x, geoCenter.y, geoCenter.z);

    for (const tb of chapter.turntables ?? []) {
      const grp = new THREE.Group();
      grp.position.set(tb.pivot[0], tb.y, tb.pivot[1]);
      grp.add(buildTurntableGear(this.palette, tb.radius ?? 1.55));
      this.root.add(grp);
      this.turntableGroups.set(tb.id, { group: grp, targetRot: 0 });
    }

    for (const t of chapter.tiles) {
      const hasUpper =
        t.kind === 'pillar' &&
        chapter.tiles.some(
          (o) => o.kind === 'pillar' && o.pos[0] === t.pos[0] && o.pos[1] === t.pos[1] + 1 && o.pos[2] === t.pos[2],
        );
      const hasLower =
        t.kind === 'pillar' &&
        chapter.tiles.some(
          (o) => o.kind === 'pillar' && o.pos[0] === t.pos[0] && o.pos[1] === t.pos[1] - 1 && o.pos[2] === t.pos[2],
        );
      const mesh = buildTileMesh(t, this.palette, hasUpper, hasLower);
      if (t.turntableId !== undefined && this.turntableGroups.has(t.turntableId)) {
        const tb = chapter.turntables!.find((x) => x.id === t.turntableId)!;
        mesh.position.set(t.pos[0] - tb.pivot[0], t.pos[1] - tb.y, t.pos[2] - tb.pivot[1]);
        this.turntableGroups.get(t.turntableId)!.group.add(mesh);
      } else {
        mesh.position.set(t.pos[0], t.pos[1], t.pos[2]);
        this.root.add(mesh);
      }
      this.fovealRig.attachInteractSignifier(t, mesh);
      this.tileGroups.set(t.id, mesh);
    }

    for (const em of chapter.emitters ?? []) {
      const emMesh = buildEmitterMesh(this.palette);
      emMesh.position.set(em.pos[0], em.pos[1], em.pos[2]);
      this.root.add(emMesh);
      this.emitterGroups.set(em.id, emMesh);
    }

    const { center, halfHeight } = computeChapterFraming(chapter, this.rig.aspect);
    this.rig.frameChapter(center, halfHeight, state.sightline, true);
    this.syncState(chapter, state, true);
  }

  private actorWorldPos(tile: ReturnType<typeof resolveTiles>[number]): THREE.Vector3 {
    const lift = tile.kind === 'prism' ? 0.024 : tile.kind === 'twin_plate' ? 0.01 : 0;
    return new THREE.Vector3(tile.pos[0], tile.pos[1] + lift, tile.pos[2]);
  }

  syncState(chapter: ChapterDef, state: GameState, instant = false, stepOutcome?: ActionOutcome) {
    const enteredOrtho = !instant && this.state && !this.state.isOrtho && state.isOrtho;
    this.chapter = chapter;
    this.state = state;
    this.rig.syncState(state.sightline, state.isOrtho, instant);

    if (enteredOrtho) {
      this.weldFlash = 1;
      this.claspAngle = Math.PI * 0.25;
    }

    for (const [id, entry] of this.turntableGroups) {
      entry.targetRot = -((state.turntables[id] ?? 0) * Math.PI) / 2;
      if (instant) entry.group.rotation.y = entry.targetRot;
    }

    const resolved = resolveTiles(chapter, state);
    const pTile = resolved.find((t) => t.id === state.playerTileId)!;
    const tTile = state.twinTileId ? resolved.find((t) => t.id === state.twinTileId)! : null;
    const pPos = this.actorWorldPos(pTile);
    const tPos = tTile ? this.actorWorldPos(tTile) : null;

    if (instant) {
      this.hitstopRemaining = 0;
      this.stageAnchor.position.x = 0;
      this.stageAnchor.position.z = 0;
      this.actors.placeInstant(pPos, tPos, this.rig.theta);
      this.specMix = activeSpectrum(state) === 'cyan' ? 1 : 0;
      this.prismPolMix = state.prismInverted ? 1 : 0;
    } else {
      this.actors.beginStep(false, pPos, stepOutcome?.stepDir, stepOutcome?.weldEdge, state.sightline);
      this.actors.twin.visible = tPos !== null;
      if (tPos) {
        this.actors.beginStep(true, tPos, stepOutcome?.stepDir, stepOutcome?.twinWeldEdge, state.sightline);
      }
    }

    const align = this.rig.alignmentPreview();
    this.lastPreviewSightline = align.sightline;
    rebuildStageOverlays(
      this.weldOverlay,
      this.ghostOverlay,
      this.laserGroup,
      this.palette,
      chapter,
      state,
      resolved,
      align.sightline,
    );
    this.stageAnchor.updateMatrixWorld(true);
    this.fovealTelemetry = this.fovealRig.update(
      0,
      this.time,
      chapter,
      state,
      resolved,
      this.rig.theta,
      align.strength,
      this.hoveredTileId,
    );
  }

  pickWorldTarget(clientX: number, clientY: number): PickedWorldTarget {
    this.stageAnchor.updateMatrixWorld(true);
    const ray = this.rig.screenToRay(
      (clientX / window.innerWidth) * 2 - 1,
      -(clientY / window.innerHeight) * 2 + 1,
    );
    const rc = new THREE.Raycaster(ray.origin, ray.direction);

    // 1. Direct 3D Prism & Clockwork Lever hit spheres / tagged prop parts
    const propHits = rc.intersectObjects(this.fovealRig.interactHitGroup.children, true);
    if (propHits.length > 0 && propHits[0].object.userData.interactTileId) {
      return { kind: 'interact', tileId: propHits[0].object.userData.interactTileId as string };
    }

    const rootHits = rc.intersectObjects(this.root.children, true);
    const interactPartHit = rootHits.find((h) => h.object.userData.interactTileId);
    if (interactPartHit) {
      return { kind: 'interact', tileId: interactPartHit.object.userData.interactTileId as string };
    }
    const tileHit = rootHits.find((h) => h.object.userData.tileId);

    // 2. Direct 3D Severed Seam Halo / Gap capsule (CH.00 ActionTitleBreaker & aligned gap SHIFT)
    if (!this.state.isOrtho && this.fovealRig.seamHitGroup.visible) {
      const seamHits = rc.intersectObjects(this.fovealRig.seamHitGroup.children, true);
      const seamHit = seamHits.find((h) => h.object.userData.seamAction === 'shift');
      if (seamHit) {
        if (this.chapter.index === 0 || !tileHit || seamHit.distance <= tileHit.distance + 0.35) {
          return { kind: 'seam' };
        }
      }
      if (
        this.chapter.index === 0 &&
        tileHit &&
        (tileHit.object.userData.tileId === 'c0_s2' || tileHit.object.userData.tileId === 'c0_e0')
      ) {
        return { kind: 'seam' };
      }
    }

    if (tileHit) {
      return { kind: 'tile', tileId: tileHit.object.userData.tileId as string };
    }
    return null;
  }

  updateHoverTarget(target: PickedWorldTarget) {
    const mat = this.hoverRing.material as THREE.MeshBasicMaterial;
    const canvas = this.renderer.domElement;
    if (!target || !this.chapter || !this.state) {
      this.hoveredTileId = null;
      mat.opacity = 0;
      canvas.style.cursor = this.rig.orbitLocked ? 'default' : 'grab';
      return;
    }
    canvas.style.cursor = 'pointer';
    if (target.kind === 'seam') {
      this.hoveredTileId = null;
      mat.opacity = 0;
      return;
    }
    this.hoveredTileId = target.tileId;
    const tile = resolveTiles(this.chapter, this.state).find((t) => t.id === target.tileId);
    if (!tile) {
      mat.opacity = 0;
      return;
    }
    this.hoverRing.position.set(tile.pos[0], tile.pos[1] + 0.014, tile.pos[2]);
    mat.opacity = target.kind === 'interact' ? 0.9 : 0.72;
  }

  stepFrame(dt: number) {
    this.time += dt;
    let motionDt = dt;
    if (this.hitstopRemaining > 0) {
      this.hitstopRemaining = Math.max(0, this.hitstopRemaining - dt);
      this.hitstopPhase += dt;
      const u = this.hitstopRemaining / this.hitstopTotal;
      const jitter = Math.sin(this.hitstopPhase * 62) * 0.034 * u * u * this.hitstopIntensity;
      this.stageAnchor.position.x = Math.cos(this.rig.theta) * jitter;
      this.stageAnchor.position.z = -Math.sin(this.rig.theta) * jitter;
      if (this.hitstopRemaining === 0) {
        this.stageAnchor.position.x = 0;
        this.stageAnchor.position.z = 0;
      }
      motionDt = 0;
    }

    this.rig.update(motionDt);
    const spec = activeSpectrum(this.state);
    this.specMix += ((spec === 'cyan' ? 1 : 0) - this.specMix) * Math.min(1, dt * 6.5);
    this.prismPolMix += ((this.state.prismInverted ? 1 : 0) - this.prismPolMix) * Math.min(1, dt * 7);
    this.altitude += (this.targetAltitude - this.altitude) * Math.min(1, dt * 3.8);
    this.weldFlash = Math.max(0, this.weldFlash - dt * 2.4);
    this.claspAngle *= Math.max(0, 1 - motionDt * 12);

    const align = this.rig.alignmentPreview();
    const resolved = resolveTiles(this.chapter, this.state);
    if (!this.state.isOrtho && align.sightline !== this.lastPreviewSightline) {
      this.lastPreviewSightline = align.sightline;
      rebuildStageOverlays(
        this.weldOverlay,
        this.ghostOverlay,
        this.laserGroup,
        this.palette,
        this.chapter,
        this.state,
        resolved,
        align.sightline,
      );
    }

    this.fovealTelemetry = this.fovealRig.update(
      motionDt,
      this.time,
      this.chapter,
      this.state,
      resolved,
      this.rig.theta,
      align.strength,
      this.hoveredTileId,
    );

    this.sky.update(
      this.time,
      this.rig.theta,
      this.rig.phi,
      this.rig.orthoBlend,
      this.specMix,
      this.rig.aspect,
      TAN_HALF_FOV,
      this.altitude,
      this.cloudVeil,
    );

    this.palette.amberBridge.opacity = 1 - this.specMix * 0.78;
    this.palette.cyanRail.opacity = 0.2 + this.specMix * 0.76;
    this.palette.cyanTex.offset.set(-this.time * 0.24, this.time * 0.16);
    this.palette.kintsugiGold.emissiveIntensity =
      1.72 + Math.sin(this.time * 3.8) * 0.18 + this.weldFlash * 1.15;

    // Prism visual polarity feedback: Cyan crystal by default, radiant Imperial Amber when refracted!
    this.palette.prism.color.copy(PRISM_CYAN_COL).lerp(PRISM_AMBER_COL, this.prismPolMix);
    this.palette.prism.emissive.copy(PRISM_CYAN_EMI).lerp(PRISM_AMBER_EMI, this.prismPolMix);
    this.palette.prismCore.color.copy(PRISM_CORE_CYAN).lerp(PRISM_CORE_AMBER, this.prismPolMix);
    this.palette.prismCore.emissive.copy(PRISM_CORE_CYAN_EMI).lerp(PRISM_CORE_AMBER_EMI, this.prismPolMix);

    const ghostPulse = 0.76 + 0.24 * Math.sin(this.time * 3.6);
    const ghostAlpha = this.state.isOrtho ? 0 : align.strength;
    this.palette.ghostBridge.opacity = ghostAlpha * 0.86 * ghostPulse;

    if (this.meridianHint) {
      this.meridianHint.update(dt, this.time, this.hintSightline);
    }
    if (this.grandArmillary) {
      const milestones = computeArmillaryMilestones(this.chapter, this.state);
      this.grandArmillary.update(dt, this.time, milestones, this.state.won);
    }

    for (const grp of this.weldOverlay.children) {
      const cL = grp.getObjectByName('claspL');
      const cR = grp.getObjectByName('claspR');
      if (cL) cL.rotation.y = this.claspAngle;
      if (cR) cR.rotation.y = -this.claspAngle;
    }

    if (this.plinthGroup) {
      const slow = this.plinthGroup.getObjectByName('spinSlow');
      const arm = this.plinthGroup.getObjectByName('armillary');
      if (slow) {
        if (this.state.isOrtho) {
          const notch = Math.round(slow.rotation.y / (Math.PI / 4)) * (Math.PI / 4);
          slow.rotation.y += (notch - slow.rotation.y) * Math.min(1, motionDt * 9);
        } else {
          slow.rotation.y += motionDt * 0.24;
        }
      }
      if (arm) {
        const speed = 1 - this.rig.orthoBlend * 0.92;
        arm.rotation.z += motionDt * 0.19 * speed;
        arm.rotation.x = Math.PI * 0.44 + Math.sin(this.time * 0.7) * 0.06 * speed;
      }
    }

    for (const [, entry] of this.turntableGroups) {
      entry.group.rotation.y += (entry.targetRot - entry.group.rotation.y) * Math.min(1, motionDt * 16);
    }

    for (const [id, grp] of this.tileGroups) {
      const tileDef = this.chapter.tiles.find((t) => t.id === id);
      const sp = grp.getObjectByName('spin');
      if (sp) sp.rotation.y += dt * 1.3;
      const sp2 = grp.getObjectByName('spin2');
      if (sp2) sp2.rotation.z -= dt * 0.95;

      // Prism assembly gracefully levitates to y=1.18 overhead crown when Courier stands on it!
      const pAsm = grp.getObjectByName('prismAssembly');
      if (pAsm) {
        const occupied = this.state.playerTileId === id || this.state.twinTileId === id;
        const targetAsmY = (occupied ? 1.18 : 0.5) + Math.sin(this.time * 2.5) * 0.04;
        pAsm.position.y += (targetAsmY - pAsm.position.y) * Math.min(1, dt * 10);
      }

      const bob = grp.getObjectByName('bob') ?? grp.getObjectByName('bobSpin');
      if (bob) {
        if (!pAsm) bob.position.y = 0.56 + Math.sin(this.time * 2.5) * 0.045;
        bob.rotation.y += dt * 1.35;
      }
      const pIn = grp.getObjectByName('prismInner');
      if (pIn) {
        pIn.rotation.y -= dt * 2.6;
        pIn.rotation.x += dt * 1.4;
      }
      const wheel = grp.getObjectByName('leverWheel');
      if (wheel && tileDef?.leverTarget !== undefined) {
        const targetZ = -((this.state.turntables[tileDef.leverTarget] ?? 0) * Math.PI) / 2;
        wheel.rotation.z += (targetZ - wheel.rotation.z) * Math.min(1, dt * 11);
      }
      const bars = grp.getObjectByName('latticeBars');
      if (bars) {
        const targetY = -this.specMix * 0.73;
        bars.position.y += (targetY - bars.position.y) * Math.min(1, dt * 10);
      }
      const pad = grp.getObjectByName('platePad');
      if (pad) {
        const pressed =
          this.state.sealUnlocked ||
          this.state.playerTileId === id ||
          this.state.twinTileId === id;
        const targetPadY = pressed ? -0.01 : 0.004;
        pad.position.y += (targetPadY - pad.position.y) * Math.min(1, dt * 12);
      }
      // Twin seal doors part slightly inside tile bounds and retract cleanly into floor vault!
      const sDoors = grp.getObjectByName('sealDoors');
      const sL = grp.getObjectByName('sealLeft');
      const sR = grp.getObjectByName('sealRight');
      if (sDoors && sL && sR) {
        const gx = this.state.sealUnlocked ? 0.24 : 0.205;
        const gy = this.state.sealUnlocked ? -0.75 : 0;
        sL.position.x += (-gx - sL.position.x) * Math.min(1, dt * 8);
        sR.position.x += (gx - sR.position.x) * Math.min(1, dt * 8);
        sDoors.position.y += (gy - sDoors.position.y) * Math.min(1, dt * 8);
      }
    }

    const eclipsed = eclipsedEmitterIds(this.chapter, this.state, resolved);
    for (const [id, grp] of this.emitterGroups) {
      const isEc = eclipsed.has(id);
      const orb = grp.getObjectByName('eyeOrb');
      if (orb) {
        const pulse = isEc ? 0.84 : 1 + Math.sin(this.time * 4.2) * 0.08;
        orb.scale.setScalar(pulse);
        orb.rotation.y += motionDt * (isEc ? 0.4 : 1.6);
      }
      const g1 = grp.getObjectByName('spin');
      const g2 = grp.getObjectByName('spin2');
      if (g1) g1.rotation.z += motionDt * (isEc ? 0.35 : 1.25);
      if (g2) g2.rotation.y -= motionDt * (isEc ? 0.3 : 1.05);
    }

    this.actors.update(motionDt, this.time, this.rig.theta, this.state.stepsTaken);

    this.composer.render();
  }
}
