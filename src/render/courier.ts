import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { SIGHTLINE_RAYS, type Sightline, type WeldEdge } from '../core/types';
import { AngleTween, ScalarTween, shortestAngleRad, smoothstep01 } from '../core/easing';
import type { Palette } from './materials';

export const STEP_DURATION = 0.16; // 160ms snappy, responsive puzzle tile-to-tile step
export const TURN_DURATION = 0.24; // 240ms cubicInOut character yaw interpolation

function shortestYawDelta(from: number, to: number): number {
  return shortestAngleRad(from, to);
}

/**
 * Desaturates warm bronze baseColorTexture into luminous moonlit quicksilver-celadon
 * while keeping dark Roman-numeral clock markings crisp!
 */
function createQuicksilverTexture(srcMap: THREE.Texture | null): THREE.CanvasTexture | null {
  const img = srcMap?.image as (HTMLImageElement | HTMLCanvasElement | ImageBitmap) | undefined;
  if (!img || !('width' in img) || !img.width) return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.drawImage(img as CanvasImageSource, 0, 0, 512, 512);
  const frame = g.getImageData(0, 0, 512, 512);
  const d = frame.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (lum < 48) {
      // Preserve crisp dark Roman numerals & dial hands in deep navy-slate
      d[i] = Math.round(lum * 0.55);
      d[i + 1] = Math.round(lum * 0.78);
      d[i + 2] = Math.round(lum * 0.95);
    } else {
      // Lift warm bronze into gleaming moonlit silver-cyan (sRGB 128..206 -> linear <= 0.62)
      const lifted = Math.min(204, 108 + lum * 0.52);
      d[i] = Math.round(lifted * 0.84);
      d[i + 1] = Math.round(lifted * 0.97);
      d[i + 2] = Math.round(Math.min(208, lifted * 1.03));
    }
  }
  g.putImageData(frame, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = srcMap!.flipY;
  tex.anisotropy = 8;
  return tex;
}

/** Strips any tiny isolated sub-pixel triangle fragment behind lower coat (z < -0.126, y in 0.12..0.28). */
function sanitizeCourierGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position as THREE.BufferAttribute;
  const triCount = Math.floor(pos.count / 3);
  const keep: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const ym = (pos.getY(t * 3) + pos.getY(t * 3 + 1) + pos.getY(t * 3 + 2)) / 3;
    const zm = (pos.getZ(t * 3) + pos.getZ(t * 3 + 1) + pos.getZ(t * 3 + 2)) / 3;
    if (ym > 0.12 && ym < 0.28 && zm < -0.126) continue;
    keep.push(t);
  }
  if (keep.length === triCount) return g;

  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(g.attributes)) {
    const src = g.attributes[name] as THREE.BufferAttribute;
    const itemSize = src.itemSize;
    const arr = new Float32Array(keep.length * 3 * itemSize);
    keep.forEach((t, oi) => {
      for (let k = 0; k < 3; k++) {
        for (let c = 0; c < itemSize; c++) {
          arr[(oi * 3 + k) * itemSize + c] = src.array[(t * 3 + k) * itemSize + c];
        }
      }
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
  }
  return out;
}

interface HopState {
  from: THREE.Vector3;
  to: THREE.Vector3;
  glideStart: THREE.Vector3;
  glideEnd: THREE.Vector3;
  t: number;
  welded: boolean;
  rippleFired: boolean;
  seamPos: THREE.Vector3;
  yawTween: AngleTween;
  pitchTween: ScalarTween;
}

interface SeamRipple {
  ring: THREE.Mesh;
  sparks: THREE.Points;
  sparkVel: Float32Array;
  age: number;
}

function buildFallbackPawn(p: Palette, isTwin: boolean): THREE.Group {
  const g = new THREE.Group();
  const mat = isTwin ? p.twinSilver : p.brass;
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.44, 18), mat);
  body.position.y = 0.22;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 18, 14), p.porcelain);
  head.position.y = 0.54;
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.26, 16), mat);
  hat.position.y = 0.74;
  g.add(body, head, hat);
  return g;
}

export class CourierActors {
  readonly courier = new THREE.Group();
  readonly twin = new THREE.Group();
  readonly fxGroup = new THREE.Group();
  readonly ready: Promise<void>;

  private readonly courierBody = new THREE.Group();
  private readonly twinBody = new THREE.Group();
  private readonly courierLanternGlow: THREE.Mesh;
  private readonly courierLight: THREE.PointLight;
  private readonly twinLanternGlow: THREE.Mesh;
  private readonly twinLight: THREE.PointLight;
  private readonly cHop: HopState;
  private readonly tHop: HopState;
  private ripples: SeamRipple[] = [];
  private celebrateTimer = 0;

  constructor(private readonly palette: Palette) {
    this.courier.add(this.courierBody);
    this.twin.add(this.twinBody);

    const fbCourier = buildFallbackPawn(palette, false);
    const fbTwin = buildFallbackPawn(palette, true);
    this.courierBody.add(fbCourier);
    this.twinBody.add(fbTwin);

    // Always-warm candle-gold lantern on Courier (striking warm beacon even inside Cyan Star-Sea!)
    const bulbGeo = new THREE.SphereGeometry(0.033, 12, 10);
    this.courierLanternGlow = new THREE.Mesh(bulbGeo, palette.courierCore);
    this.courierLanternGlow.position.set(-0.175, 0.245, 0.012);
    this.courierLight = new THREE.PointLight('#ffb13b', 1.32, 4.4, 1.5);
    this.courierLight.position.set(-0.18, 0.26, 0.035);
    this.courierBody.add(this.courierLanternGlow, this.courierLight);

    // Moonlit icy-cyan lantern + floor PointLight on Mirror Twin
    const twinCoreMat = new THREE.MeshStandardMaterial({
      color: '#a8f6ff',
      emissive: '#2cd6f5',
      emissiveIntensity: 1.9,
      roughness: 0.16,
    });
    this.twinLanternGlow = new THREE.Mesh(bulbGeo, twinCoreMat);
    this.twinLanternGlow.position.set(-0.175, 0.245, 0.012);
    this.twinLight = new THREE.PointLight('#74ecff', 1.08, 4.0, 1.55);
    this.twinLight.position.set(-0.18, 0.26, 0.035);
    this.twinBody.add(this.twinLanternGlow, this.twinLight);

    const mkHop = (): HopState => ({
      from: new THREE.Vector3(),
      to: new THREE.Vector3(),
      glideStart: new THREE.Vector3(),
      glideEnd: new THREE.Vector3(),
      t: 1,
      welded: false,
      rippleFired: true,
      seamPos: new THREE.Vector3(),
      yawTween: new AngleTween(0, TURN_DURATION),
      pitchTween: new ScalarTween(0, 0.55),
    });
    this.cHop = mkHop();
    this.tHop = mkHop();

    this.ready = this.loadGlb(fbCourier, fbTwin);
  }

  private async loadGlb(fbCourier: THREE.Object3D, fbTwin: THREE.Object3D): Promise<void> {
    try {
      const resp = await fetch('./models/clockwork_courier.glb');
      const ab = await resp.arrayBuffer();
      const magic = new TextDecoder().decode(new Uint8Array(ab, 0, Math.min(18, ab.byteLength)));
      let heroModel: THREE.Object3D;

      if (magic.startsWith('Kaydara FBX Binary')) {
        const fbx = new FBXLoader().parse(ab, '');
        fbx.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(fbx);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const scale = 0.88 / Math.max(0.001, size.y);
        const wrapper = new THREE.Group();
        fbx.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
        fbx.scale.setScalar(scale);
        wrapper.add(fbx);
        wrapper.rotation.y = -Math.PI * 0.5;
        fbx.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.isMesh) {
            const oldMat = m.material as THREE.MeshPhongMaterial;
            if (oldMat?.map) oldMat.map.colorSpace = THREE.SRGBColorSpace;
            m.material = new THREE.MeshStandardMaterial({
              map: oldMat?.map ?? null,
              normalMap: oldMat?.normalMap ?? null,
              color: new THREE.Color('#d8cba8'),
              roughness: 0.34,
              metalness: 0.8,
            });
          }
        });
        heroModel = wrapper;
      } else {
        const gltf = await new GLTFLoader().parseAsync(ab, './models/');
        heroModel = gltf.scene;
      }

      heroModel.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh) {
          m.geometry = sanitizeCourierGeometry(m.geometry);
          m.castShadow = true;
          m.receiveShadow = true;
          const std = m.material as THREE.MeshStandardMaterial;
          if (std && std.isMeshStandardMaterial) {
            std.envMapIntensity = 0.92;
            std.needsUpdate = true;
          }
        }
      });

      // Clone for Mirror Twin with bright desaturated moonlit quicksilver-cyan PBR!
      const twinModel = heroModel.clone(true);
      twinModel.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh) {
          const orig = m.material as THREE.MeshStandardMaterial;
          const silverMap = createQuicksilverTexture(orig.map);
          m.material = new THREE.MeshStandardMaterial({
            map: silverMap ?? orig.map,
            normalMap: orig.normalMap,
            color: new THREE.Color('#d6f6ff'),
            emissive: new THREE.Color('#16607a'),
            emissiveIntensity: 0.25,
            roughness: 0.26,
            metalness: 0.82,
            envMapIntensity: 1.32,
          });
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });

      this.courierBody.remove(fbCourier);
      this.twinBody.remove(fbTwin);
      this.courierBody.add(heroModel);
      this.twinBody.add(twinModel);
    } catch (err) {
      console.warn('Courier GLB fallback retained:', err);
    }
  }

  placeInstant(courierPos: THREE.Vector3, twinPos: THREE.Vector3 | null, cameraTheta: number) {
    const greetYaw = cameraTheta - 0.26;
    this.courier.position.copy(courierPos);
    this.cHop.from.copy(courierPos);
    this.cHop.to.copy(courierPos);
    this.cHop.glideStart.copy(courierPos);
    this.cHop.glideEnd.copy(courierPos);
    this.cHop.t = 1;
    this.cHop.welded = false;
    this.cHop.yawTween.snap(greetYaw);
    this.cHop.pitchTween.snap(0);
    this.courierBody.rotation.set(0, greetYaw, 0);

    this.twin.visible = twinPos !== null;
    if (twinPos) {
      this.twin.position.copy(twinPos);
      this.tHop.from.copy(twinPos);
      this.tHop.to.copy(twinPos);
      this.tHop.glideStart.copy(twinPos);
      this.tHop.glideEnd.copy(twinPos);
      this.tHop.t = 1;
      this.tHop.welded = false;
      this.tHop.yawTween.snap(cameraTheta + 0.26);
      this.tHop.pitchTween.snap(0);
      this.twinBody.rotation.set(0, cameraTheta + 0.26, 0);
    }
  }

  beginStep(
    isTwin: boolean,
    targetPos: THREE.Vector3,
    stepDir: readonly [number, number] | undefined,
    weldEdge: WeldEdge | undefined,
    sightline: Sightline,
  ) {
    const grp = isTwin ? this.twin : this.courier;
    const hop = isTwin ? this.tHop : this.cHop;
    if (hop.to.distanceToSquared(targetPos) < 0.0004) return;

    const dx = stepDir ? (isTwin ? -stepDir[0] : stepDir[0]) : targetPos.x - hop.to.x;
    const dz = stepDir ? stepDir[1] : targetPos.z - hop.to.z;
    if (Math.hypot(dx, dz) > 0.001) {
      hop.yawTween.setTarget(Math.atan2(dx, dz), TURN_DURATION);
    }

    const startWorld = hop.t < 1 ? hop.to.clone() : grp.position.clone();
    hop.from.copy(startWorld);
    hop.to.copy(targetPos);
    hop.t = 0;

    if (weldEdge && stepDir) {
      const ray = SIGHTLINE_RAYS[sightline];
      const dotFrom = startWorld.x * ray[0] + startWorld.y * ray[1] + startWorld.z * ray[2];
      const dotTo = targetPos.x * ray[0] + targetPos.y * ray[1] + targetPos.z * ray[2];
      hop.welded = true;
      hop.rippleFired = false;

      if (dotFrom >= dotTo) {
        hop.glideStart.copy(startWorld);
        hop.glideEnd.set(startWorld.x + dx, startWorld.y, startWorld.z + dz);
        hop.seamPos.set(startWorld.x + dx * 0.5, startWorld.y + 0.02, startWorld.z + dz * 0.5);
      } else {
        hop.glideStart.set(targetPos.x - dx, targetPos.y, targetPos.z - dz);
        hop.glideEnd.copy(targetPos);
        hop.seamPos.set(targetPos.x - dx * 0.5, targetPos.y + 0.02, targetPos.z - dz * 0.5);
      }
    } else {
      hop.welded = false;
      hop.rippleFired = true;
      hop.glideStart.copy(grp.position);
      hop.glideEnd.copy(targetPos);
    }
  }

  celebrate() {
    this.celebrateTimer = 1.25;
    this.spawnSeamRipple(this.courier.position.clone().setY(this.courier.position.y + 0.03));
  }

  private spawnSeamRipple(pos: THREE.Vector3) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.8, 1.25, 0.35),
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthTest: true,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.2, 28), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(pos);

    const n = 12;
    const pArr = new Float32Array(n * 3);
    const vArr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pArr[i * 3] = pos.x + Math.cos(a) * 0.14;
      pArr[i * 3 + 1] = pos.y + 0.04;
      pArr[i * 3 + 2] = pos.z + Math.sin(a) * 0.14;
      vArr[i * 3] = Math.cos(a) * 0.85;
      vArr[i * 3 + 1] = 1.15 + (i % 3) * 0.35;
      vArr[i * 3 + 2] = Math.sin(a) * 0.85;
    }
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    const sMat = new THREE.PointsMaterial({
      size: 0.14,
      map: this.palette.haloTex,
      color: new THREE.Color(1.9, 1.35, 0.42),
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const sparks = new THREE.Points(sGeo, sMat);
    this.fxGroup.add(ring, sparks);
    this.ripples.push({ ring, sparks, sparkVel: vArr, age: 0 });
  }

  update(dt: number, time: number, cameraTheta: number, stepsTaken: number) {
    this.celebrateTimer = Math.max(0, this.celebrateTimer - dt);
    const cheerBoost = this.celebrateTimer > 0 ? Math.sin((this.celebrateTimer / 1.25) * Math.PI) : 0;
    // Calm 8s candle-gold breath (zero high-frequency flicker!)
    const flicker = 0.95 + Math.sin(time * 0.82) * 0.032 + Math.cos(time * 1.18) * 0.016 + cheerBoost * 0.38;
    this.palette.courierCore.color.set('#ffc452');
    this.palette.courierCore.emissive.set('#ff9614');
    this.palette.courierCore.emissiveIntensity = 2.0 * flicker;
    this.courierLight.color.set('#ffb13b');
    this.courierLight.intensity = 1.32 * flicker;
    this.twinLight.intensity = 1.08 * flicker;

    const stepActor = (
      grp: THREE.Group,
      body: THREE.Group,
      hop: HopState,
      phaseOff: number,
      greetBias: number,
    ) => {
      if (!grp.visible) return;

      if (hop.t >= 1) {
        if (stepsTaken === 0) {
          hop.yawTween.setTarget(cameraTheta + greetBias, TURN_DURATION);
        } else {
          const diffCam = shortestYawDelta(cameraTheta, hop.yawTween.target);
          if (Math.abs(diffCam) > 1.72) {
            hop.yawTween.setTarget(cameraTheta + (diffCam >= 0 ? 0.65 : -0.65), TURN_DURATION);
          }
        }
      }

      body.rotation.y = hop.yawTween.update(dt);

      if (hop.t < 1) {
        hop.t = Math.min(1, hop.t + dt / STEP_DURATION);
        const ease = smoothstep01(hop.t);

        if (hop.welded && !hop.rippleFired && hop.t >= 0.48) {
          hop.rippleFired = true;
          this.spawnSeamRipple(hop.seamPos);
        }

        if (hop.t >= 1) {
          grp.position.copy(hop.to);
          body.position.y = 0;
          hop.pitchTween.snap(0);
          body.rotation.x = 0;
          body.rotation.z = 0;
        } else {
          grp.position.lerpVectors(hop.glideStart, hop.glideEnd, ease);
          const footArc = Math.sin(ease * Math.PI);
          body.position.y = footArc * 0.092;
          body.rotation.x = footArc * 0.085;
          body.rotation.z = Math.sin(ease * Math.PI * 2) * 0.068;
        }
      } else {
        const cheerHop = phaseOff === 0 ? cheerBoost * 0.14 : 0;
        body.position.y = Math.sin(time * 0.92 + phaseOff) * 0.006 + cheerHop;
        hop.pitchTween.setTarget(0, 0.55);
        body.rotation.x = hop.pitchTween.update(dt);
        body.rotation.z = Math.sin(time * 0.72 + phaseOff) * 0.015 - cheerHop * 0.24;
      }
    };

    stepActor(this.courier, this.courierBody, this.cHop, 0, -0.26);
    stepActor(this.twin, this.twinBody, this.tHop, 1.7, 0.26);

    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.age += dt;
      const u = r.age / 0.95;
      if (u >= 1) {
        this.fxGroup.remove(r.ring, r.sparks);
        r.ring.geometry.dispose();
        (r.ring.material as THREE.Material).dispose();
        r.sparks.geometry.dispose();
        (r.sparks.material as THREE.Material).dispose();
        this.ripples.splice(i, 1);
        continue;
      }
      const sc = 1 + u * 2.4;
      r.ring.scale.set(sc, sc, 1);
      (r.ring.material as THREE.MeshBasicMaterial).opacity = (1 - u) * 0.9;

      const posAttr = r.sparks.geometry.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < posAttr.count; k++) {
        posAttr.setXYZ(
          k,
          posAttr.getX(k) + r.sparkVel[k * 3] * dt,
          posAttr.getY(k) + r.sparkVel[k * 3 + 1] * dt,
          posAttr.getZ(k) + r.sparkVel[k * 3 + 2] * dt,
        );
      }
      posAttr.needsUpdate = true;
      (r.sparks.material as THREE.PointsMaterial).opacity = 1 - u;
    }
  }
}
