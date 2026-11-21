import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { activeSpectrum, type ActionOutcome, type ChapterDef, type GameState, type Sightline } from '../core/types';
import { AngleTween, ScalarTween } from '../core/easing';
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

export interface IntroChoreographyParams {
  pierAY: number;
  pierBY: number;
  plinthSpinOffset: number;
  mistOpacity: number;
  cloudVeil: number;
  weldFlashBoost: number;
}

interface TileMechTweens {
  prismLift: ScalarTween;
  leverZ: ScalarTween;
  latticeY: ScalarTween;
  padY: ScalarTween;
  sealGap: ScalarTween;
  sealDrop: ScalarTween;
}

const MECH_SCURVE_SEC = 1.1; // 1,100ms cubicInOut mechanical motion for bridges, gates & prisms
const PAD_SCURVE_SEC = 0.65; // 650ms cubicInOut stone pressure pad depression
const GLACIAL_ASTROLABE_RAD_S = 0.06; // ~104s glacial background astrolabe ring period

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
  private plinthSlowAngle = 0;
  private readonly plinthNotchTween = new AngleTween(0, 1.15);
  private wasPlinthOrtho = false;
  private meridianHint: MeridianHintRig | null = null;
  private grandArmillary: GrandArmillaryRig | null = null;
  private hintSightline: Sightline | null = null;
  private hoveredTileId: string | null = null;
  private chapter!: ChapterDef;
  private state!: GameState;
  private tileGroups = new Map<string, THREE.Group>();
  private tileMechTweens = new Map<string, TileMechTweens>();
  private emitterGroups = new Map<string, THREE.Group>();
  private turntableGroups = new Map<number, { group: THREE.Group; rotTween: ScalarTween }>();
  private lastPreviewSightline: Sightline = 0;
  private readonly specMixTween = new ScalarTween(0, MECH_SCURVE_SEC);
  private readonly prismPolMixTween = new ScalarTween(0, MECH_SCURVE_SEC);
  private readonly altitudeTween = new ScalarTween(0, 1.8);
  private readonly claspAngleTween = new ScalarTween(0, 0.55);
  private specMix = 0;
  private prismPolMix = 0;
  private altitude = 0;
  private cloudVeil = 0;
  private weldFlash = 0;
  private hitstopRemaining = 0;
  private time = 0;

  // Act 0 4.2s Astral Astrolabe 3D cold-open groups & parameters
  private introPierA: THREE.Group | null = null;
  private introPierB: THREE.Group | null = null;
  private introMistGroup: THREE.Group | null = null;
  private introMistSprites: {
    sprite: THREE.Sprite;
    baseOpacity: number;
    baseY: number;
    phase: number;
  }[] = [];
  private introCourierLiftY = 0;
  private introPlinthSpinOffset = 0;
  private introFlashBoost = 0;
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
   * 90ms Golden Weld Chime Hold: crisp kintsugi seam lock pause before releasing the 1,350ms optical SHIFT morph
   * (zero screen shake or camera twitch — pure spatial concentration).
   */
  triggerHitstop(durationSec = 0.09, _intensity = 1) {
    this.hitstopRemaining = Math.max(0, durationSec);
  }

  applyIntroChoreography(params: IntroChoreographyParams | null) {
    if (!params) {
      if (this.introPierA) this.introPierA.position.y = 0;
      if (this.introPierB) this.introPierB.position.y = 0;
      if (this.plinthGroup) this.plinthGroup.rotation.y = 0;
      if (this.introMistGroup) this.introMistGroup.visible = false;
      if (this.introCourierLiftY !== 0 && this.chapter?.index === 0) {
        const startTile = this.chapter.tiles.find((t) => t.id === this.state.playerTileId);
        if (startTile) this.actors.courier.position.y = startTile.pos[1];
      }
      this.introCourierLiftY = 0;
      this.introPlinthSpinOffset = 0;
      this.introFlashBoost = 0;
      this.cloudVeil = 0;
      return;
    }

    if (this.introPierA) this.introPierA.position.y = params.pierAY;
    if (this.introPierB) this.introPierB.position.y = params.pierBY;
    this.introCourierLiftY = params.pierAY;
    this.introPlinthSpinOffset = params.plinthSpinOffset;
    this.introFlashBoost = params.weldFlashBoost;
    this.cloudVeil = params.cloudVeil;

    if (this.plinthGroup) {
      this.plinthGroup.rotation.y = this.introPlinthSpinOffset;
      const slow = this.plinthGroup.getObjectByName('spinSlow');
      const arm = this.plinthGroup.getObjectByName('armillary');
      if (slow) slow.rotation.y = this.plinthSlowAngle - this.introPlinthSpinOffset * 1.45;
      if (arm) arm.rotation.z = this.introPlinthSpinOffset * 1.25;
    }
    if (this.introMistGroup) {
      this.introMistGroup.visible = params.mistOpacity > 0.004;
      for (const m of this.introMistSprites) {
        m.sprite.position.y = m.baseY + Math.sin(this.time * 0.65 + m.phase) * 0.14;
        (m.sprite.material as THREE.SpriteMaterial).opacity = m.baseOpacity * params.mistOpacity;
      }
    }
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
      this.altitudeTween.snap(altitudeOverride);
    }
  }

  loadChapter(chapter: ChapterDef, state: GameState, preserveAscent = false) {
    this.chapter = chapter;
    this.root.clear();
    this.tileGroups.clear();
    this.tileMechTweens.clear();
    this.emitterGroups.clear();
    this.turntableGroups.clear();
    this.fovealRig.clearProps();
    this.hintSightline = null;
    this.hoveredTileId = null;
    this.grandArmillary = null;
    this.introPierA = null;
    this.introPierB = null;
    this.introMistGroup = null;
    this.introMistSprites = [];
    this.introCourierLiftY = 0;
    this.introPlinthSpinOffset = 0;
    this.introFlashBoost = 0;
    this.hitstopRemaining = 0;
    this.plinthSlowAngle = 0;
    this.plinthNotchTween.snap(0);
    this.wasPlinthOrtho = state.isOrtho;
    if (!preserveAscent) {
      this.stageAnchor.position.set(0, 0, 0);
      this.cloudVeil = 0;
    }
    const nextAlt = chapterAltitude(chapter.index);
    if (!preserveAscent) {
      this.altitude = nextAlt;
      this.altitudeTween.snap(nextAlt);
    } else {
      this.altitudeTween.setTarget(nextAlt, 1.8);
    }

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

    if (chapter.index === 0) {
      this.introPierA = new THREE.Group();
      this.introPierB = new THREE.Group();
      this.root.add(this.introPierA, this.introPierB);

      const archRoot = buildChapterArchitecture(chapter, this.palette, plinthY);
      while (archRoot.children.length > 0) {
        const child = archRoot.children[0];
        const ox = typeof child.userData.ownerX === 'number' ? child.userData.ownerX : 0;
        (ox <= 1.5 ? this.introPierA : this.introPierB).add(child);
      }

      // Lush layered sea of golden-amber dusk clouds around the rising stone piers for the 3D cold open
      this.introMistGroup = new THREE.Group();
      this.introMistGroup.visible = false;
      const mistAnchors: readonly [number, number, number, number, number][] = [
        [-2.2, -1.9, -0.3, 8.6, 0.62],
        [-0.8, -1.55, 0.35, 9.2, 0.68],
        [0.4, -2.25, -0.65, 9.8, 0.56],
        [0.9, -1.75, 1.05, 8.2, 0.58],
        [1.8, -2.35, 0.85, 10.4, 0.54],
        [2.85, -1.15, 1.95, 8.8, 0.66],
        [4.15, -1.45, 2.25, 8.6, 0.62],
        [3.45, -2.25, 1.45, 9.6, 0.56],
        [3.65, -1.85, 2.75, 8.0, 0.54],
        [-1.4, -2.55, 1.25, 9.4, 0.48],
        [2.2, -2.65, -0.45, 9.2, 0.46],
        [4.6, -2.4, 0.9, 8.4, 0.48],
      ];
      const mistColors = ['#ffd98e', '#f4b65e', '#e29547'] as const;
      mistAnchors.forEach(([mx, my, mz, sc, op], idx) => {
        const mat = new THREE.SpriteMaterial({
          map: this.palette.cloudTex,
          color: mistColors[idx % mistColors.length],
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const sp = new THREE.Sprite(mat);
        sp.raycast = () => {};
        sp.position.set(mx, my, mz);
        sp.scale.set(sc, sc * 0.38, 1);
        this.introMistGroup!.add(sp);
        this.introMistSprites.push({
          sprite: sp,
          baseOpacity: op,
          baseY: my,
          phase: idx * 0.85,
        });
      });
      this.root.add(this.introMistGroup);
    } else {
      this.root.add(buildChapterArchitecture(chapter, this.palette, plinthY));
    }

    this.sun.target.position.copy(geoCenter);
    this.sun.position.set(geoCenter.x + 8, geoCenter.y + 14, geoCenter.z + 7);
    this.sky.mistGroup.position.set(geoCenter.x, Math.min(-0.4, box.min.y + 1.2), geoCenter.z);
    this.sky.motes.position.set(geoCenter.x, geoCenter.y, geoCenter.z);

    for (const tb of chapter.turntables ?? []) {
      const grp = new THREE.Group();
      grp.position.set(tb.pivot[0], tb.y, tb.pivot[1]);
      grp.add(buildTurntableGear(this.palette, tb.radius ?? 1.55));
      this.root.add(grp);
      this.turntableGroups.set(tb.id, { group: grp, rotTween: new ScalarTween(0, MECH_SCURVE_SEC) });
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
        if (chapter.index === 0 && this.introPierA && this.introPierB) {
          (t.pos[0] <= 1.5 ? this.introPierA : this.introPierB).add(mesh);
        } else {
          this.root.add(mesh);
        }
      }
      this.fovealRig.attachInteractSignifier(t, mesh);
      this.tileGroups.set(t.id, mesh);
      this.tileMechTweens.set(t.id, {
        prismLift: new ScalarTween(0.5, MECH_SCURVE_SEC),
        leverZ: new ScalarTween(0, MECH_SCURVE_SEC),
        latticeY: new ScalarTween(0, MECH_SCURVE_SEC),
        padY: new ScalarTween(0.004, PAD_SCURVE_SEC),
        sealGap: new ScalarTween(0.205, MECH_SCURVE_SEC),
        sealDrop: new ScalarTween(0, MECH_SCURVE_SEC),
      });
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
      this.claspAngleTween.snap(Math.PI * 0.25);
      this.claspAngleTween.setTarget(0, 0.55);
    }

    for (const [id, entry] of this.turntableGroups) {
      const targetRot = -((state.turntables[id] ?? 0) * Math.PI) / 2;
      if (instant) {
        entry.rotTween.snap(targetRot);
        entry.group.rotation.y = targetRot;
      } else {
        entry.rotTween.setTarget(targetRot, MECH_SCURVE_SEC);
      }
    }

    const resolved = resolveTiles(chapter, state);
    const pTile = resolved.find((t) => t.id === state.playerTileId)!;
    const tTile = state.twinTileId ? resolved.find((t) => t.id === state.twinTileId)! : null;
    const pPos = this.actorWorldPos(pTile);
    const tPos = tTile ? this.actorWorldPos(tTile) : null;

    const specVal = activeSpectrum(state) === 'cyan' ? 1 : 0;
    const polVal = state.prismInverted ? 1 : 0;

    if (instant) {
      this.hitstopRemaining = 0;
      this.stageAnchor.position.x = 0;
      this.stageAnchor.position.z = 0;
      this.actors.placeInstant(pPos, tPos, this.rig.theta);
      this.specMixTween.snap(specVal);
      this.prismPolMixTween.snap(polVal);
      this.specMix = specVal;
      this.prismPolMix = polVal;
      for (const [id, tw] of this.tileMechTweens) {
        const tileDef = chapter.tiles.find((t) => t.id === id);
        const occupied = state.playerTileId === id || state.twinTileId === id;
        tw.prismLift.snap(occupied ? 1.18 : 0.5);
        if (tileDef?.leverTarget !== undefined) {
          tw.leverZ.snap(-((state.turntables[tileDef.leverTarget] ?? 0) * Math.PI) / 2);
        }
        tw.latticeY.snap(-specVal * 0.73);
        const pressed = state.sealUnlocked || occupied;
        tw.padY.snap(pressed ? -0.01 : 0.004);
        tw.sealGap.snap(state.sealUnlocked ? 0.24 : 0.205);
        tw.sealDrop.snap(state.sealUnlocked ? -0.75 : 0);
      }
    } else {
      this.specMixTween.setTarget(specVal, MECH_SCURVE_SEC);
      this.prismPolMixTween.setTarget(polVal, MECH_SCURVE_SEC);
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
    rc.camera = this.rig.camera;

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
      motionDt = 0;
    }

    this.rig.update(motionDt);
    const specTarget = activeSpectrum(this.state) === 'cyan' ? 1 : 0;
    this.specMixTween.setTarget(specTarget, MECH_SCURVE_SEC);
    this.prismPolMixTween.setTarget(this.state.prismInverted ? 1 : 0, MECH_SCURVE_SEC);

    this.specMix = this.specMixTween.update(dt);
    this.prismPolMix = this.prismPolMixTween.update(dt);
    this.altitude = this.altitudeTween.update(dt);
    this.weldFlash = Math.max(0, this.weldFlash - dt * 0.95);
    const claspAngle = this.claspAngleTween.update(motionDt);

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

    this.stageAnchor.updateMatrixWorld(true);
    this.fovealTelemetry = this.fovealRig.update(
      motionDt,
      this.time,
      this.chapter,
      this.state,
      resolved,
      this.rig.theta,
      align.strength,
      this.hoveredTileId,
      this.introFlashBoost,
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
    this.palette.cyanTex.offset.set(-this.time * 0.08, this.time * 0.055);
    const effectiveFlash = Math.max(this.weldFlash, this.introFlashBoost);
    this.palette.kintsugiGold.emissiveIntensity =
      1.72 + Math.sin(this.time * 1.15) * 0.16 + effectiveFlash * 1.18;

    // Prism visual polarity feedback: Cyan crystal by default, radiant Imperial Amber when refracted!
    this.palette.prism.color.copy(PRISM_CYAN_COL).lerp(PRISM_AMBER_COL, this.prismPolMix);
    this.palette.prism.emissive.copy(PRISM_CYAN_EMI).lerp(PRISM_AMBER_EMI, this.prismPolMix);
    this.palette.prismCore.color.copy(PRISM_CORE_CYAN).lerp(PRISM_CORE_AMBER, this.prismPolMix);
    this.palette.prismCore.emissive.copy(PRISM_CORE_CYAN_EMI).lerp(PRISM_CORE_AMBER_EMI, this.prismPolMix);

    const ghostPulse = 0.8 + 0.2 * Math.sin(this.time * 1.1);
    const ghostAlpha = this.state.isOrtho ? 0 : Math.max(align.strength, this.introFlashBoost * 0.92);
    this.palette.ghostBridge.opacity = ghostAlpha * 0.88 * ghostPulse;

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
      if (cL) cL.rotation.y = claspAngle;
      if (cR) cR.rotation.y = -claspAngle;
    }

    if (this.plinthGroup) {
      this.plinthGroup.rotation.y = this.introPlinthSpinOffset;
      const slow = this.plinthGroup.getObjectByName('spinSlow');
      const arm = this.plinthGroup.getObjectByName('armillary');
      if (slow) {
        if (this.state.isOrtho) {
          if (!this.wasPlinthOrtho) {
            this.wasPlinthOrtho = true;
            const notch = Math.round(this.plinthSlowAngle / (Math.PI / 4)) * (Math.PI / 4);
            this.plinthNotchTween.snap(this.plinthSlowAngle);
            this.plinthNotchTween.setTarget(notch, 1.15);
          }
          this.plinthSlowAngle = this.plinthNotchTween.update(motionDt);
        } else {
          this.wasPlinthOrtho = false;
          this.plinthSlowAngle += motionDt * GLACIAL_ASTROLABE_RAD_S;
          this.plinthNotchTween.snap(this.plinthSlowAngle);
        }
        slow.rotation.y = this.plinthSlowAngle - this.introPlinthSpinOffset * 1.45;
      }
      if (arm) {
        const speed = 1 - this.rig.orthoBlend * 0.92;
        arm.rotation.z += motionDt * GLACIAL_ASTROLABE_RAD_S * speed;
        arm.rotation.x =
          Math.PI * 0.44 +
          this.introPlinthSpinOffset * 0.28 +
          Math.sin(this.time * 0.34) * 0.045 * speed;
      }
    }

    for (const [, entry] of this.turntableGroups) {
      entry.group.rotation.y = entry.rotTween.update(motionDt);
    }

    for (const [id, grp] of this.tileGroups) {
      const tileDef = this.chapter.tiles.find((t) => t.id === id);
      const tw = this.tileMechTweens.get(id);
      const sp = grp.getObjectByName('spin');
      if (sp) sp.rotation.y += dt * 0.22;
      const sp2 = grp.getObjectByName('spin2');
      if (sp2) sp2.rotation.z -= dt * 0.17;

      // Prism assembly gracefully levitates along a 1,100ms cubicInOut S-curve when Courier stands on it!
      const pAsm = grp.getObjectByName('prismAssembly');
      if (pAsm && tw) {
        const occupied = this.state.playerTileId === id || this.state.twinTileId === id;
        tw.prismLift.setTarget(occupied ? 1.18 : 0.5, MECH_SCURVE_SEC);
        pAsm.position.y = tw.prismLift.update(dt) + Math.sin(this.time * 0.78) * 0.035;
      }

      const bob = grp.getObjectByName('bob') ?? grp.getObjectByName('bobSpin');
      if (bob) {
        if (!pAsm) bob.position.y = 0.56 + Math.sin(this.time * 0.82) * 0.038;
        bob.rotation.y += dt * 0.24;
      }
      const pIn = grp.getObjectByName('prismInner');
      if (pIn) {
        pIn.rotation.y -= dt * 0.32;
        pIn.rotation.x += dt * 0.2;
      }
      const wheel = grp.getObjectByName('leverWheel');
      if (wheel && tw && tileDef?.leverTarget !== undefined) {
        const targetZ = -((this.state.turntables[tileDef.leverTarget] ?? 0) * Math.PI) / 2;
        tw.leverZ.setTarget(targetZ, MECH_SCURVE_SEC);
        wheel.rotation.z = tw.leverZ.update(dt);
      }
      const bars = grp.getObjectByName('latticeBars');
      if (bars && tw) {
        tw.latticeY.setTarget(-specTarget * 0.73, MECH_SCURVE_SEC);
        bars.position.y = tw.latticeY.update(dt);
      }
      const pad = grp.getObjectByName('platePad');
      if (pad && tw) {
        const pressed =
          this.state.sealUnlocked ||
          this.state.playerTileId === id ||
          this.state.twinTileId === id;
        tw.padY.setTarget(pressed ? -0.01 : 0.004, PAD_SCURVE_SEC);
        pad.position.y = tw.padY.update(dt);
      }
      // Twin seal doors part & retract along a serene 1,100ms cubicInOut S-curve!
      const sDoors = grp.getObjectByName('sealDoors');
      const sL = grp.getObjectByName('sealLeft');
      const sR = grp.getObjectByName('sealRight');
      if (sDoors && sL && sR && tw) {
        tw.sealGap.setTarget(this.state.sealUnlocked ? 0.24 : 0.205, MECH_SCURVE_SEC);
        tw.sealDrop.setTarget(this.state.sealUnlocked ? -0.75 : 0, MECH_SCURVE_SEC);
        const gx = tw.sealGap.update(dt);
        sL.position.x = -gx;
        sR.position.x = gx;
        sDoors.position.y = tw.sealDrop.update(dt);
      }
    }

    const eclipsed = eclipsedEmitterIds(this.chapter, this.state, resolved);
    for (const [id, grp] of this.emitterGroups) {
      const isEc = eclipsed.has(id);
      const orb = grp.getObjectByName('eyeOrb');
      if (orb) {
        const pulse = isEc ? 0.86 : 1 + Math.sin(this.time * 1.15) * 0.06;
        orb.scale.setScalar(pulse);
        orb.rotation.y += motionDt * (isEc ? 0.1 : 0.28);
      }
      const g1 = grp.getObjectByName('spin');
      const g2 = grp.getObjectByName('spin2');
      if (g1) g1.rotation.z += motionDt * (isEc ? 0.08 : 0.24);
      if (g2) g2.rotation.y -= motionDt * (isEc ? 0.07 : 0.2);
    }

    this.actors.update(motionDt, this.time, this.rig.theta, this.state.stepsTaken);
    if (this.introCourierLiftY !== 0 && this.chapter.index === 0) {
      const pTile = resolved.find((t) => t.id === this.state.playerTileId);
      if (pTile) this.actors.courier.position.y = pTile.pos[1] + this.introCourierLiftY;
    }

    this.composer.render();
  }
}
