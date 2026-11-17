import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { SIGHTLINE_RAYS, type Sightline, type Spectrum, type WeldEdge } from '../core/types';
import type { Palette } from './materials';

const STEP_DURATION = 0.2;

function shortestYawDelta(from: number, to: number): number {
  let d = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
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
  targetYaw: number;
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
  private readonly cHop: HopState;
  private readonly tHop: HopState;
  private ripples: SeamRipple[] = [];

  constructor(private readonly palette: Palette) {
    this.courier.add(this.courierBody);
    this.twin.add(this.twinBody);

    // Fallback silhouette while clockwork_courier.glb streams in
    const fbCourier = buildFallbackPawn(palette, false);
    const fbTwin = buildFallbackPawn(palette, true);
    this.courierBody.add(fbCourier);
    this.twinBody.add(fbTwin);

    // Warm horological lantern core + real dynamic point light aligned to Tripo lantern bulb (-0.175, 0.245, 0.01)
    const bulbGeo = new THREE.SphereGeometry(0.032, 12, 10);
    this.courierLanternGlow = new THREE.Mesh(bulbGeo, palette.courierCore);
    this.courierLanternGlow.position.set(-0.175, 0.245, 0.012);
    this.courierLight = new THREE.PointLight('#ffb649', 0.72, 3.4, 1.8);
    this.courierLight.position.set(-0.18, 0.26, 0.03);
    this.courierBody.add(this.courierLanternGlow, this.courierLight);

    const twinCoreMat = new THREE.MeshStandardMaterial({
      color: '#7ef3ff',
      emissive: '#1ec8e8',
      emissiveIntensity: 1.85,
      roughness: 0.18,
    });
    this.twinLanternGlow = new THREE.Mesh(bulbGeo, twinCoreMat);
    this.twinLanternGlow.position.set(-0.175, 0.245, 0.012);
    this.twinBody.add(this.twinLanternGlow);

    const mkHop = (): HopState => ({
      from: new THREE.Vector3(),
      to: new THREE.Vector3(),
      glideStart: new THREE.Vector3(),
      glideEnd: new THREE.Vector3(),
      t: 1,
      welded: false,
      rippleFired: true,
      seamPos: new THREE.Vector3(),
      targetYaw: 0,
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
        // Auto-normalize raw Tripo --quad FBX-in-GLB into unit-height +Z-facing PBR MeshStandardMaterial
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
              roughness: 0.36,
              metalness: 0.78,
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
          m.castShadow = true;
          m.receiveShadow = true;
          const std = m.material as THREE.MeshStandardMaterial;
          if (std && std.isMeshStandardMaterial) {
            std.envMapIntensity = 0.85;
            std.needsUpdate = true;
          }
        }
      });

      // Clone for Mirror Twin with celestial quicksilver-cyan PBR preserving Tripo normal & roughness relief!
      const twinModel = heroModel.clone(true);
      twinModel.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh) {
          const orig = m.material as THREE.MeshStandardMaterial;
          m.material = new THREE.MeshStandardMaterial({
            map: orig.map,
            normalMap: orig.normalMap,
            roughnessMap: orig.roughnessMap,
            metalnessMap: orig.metalnessMap,
            color: new THREE.Color('#7cd8eb'),
            emissive: new THREE.Color('#0f566b'),
            emissiveIntensity: 0.34,
            roughness: 0.92,
            metalness: 0.9,
            envMapIntensity: 0.95,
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

  placeInstant(courierPos: THREE.Vector3, twinPos: THREE.Vector3 | null, sightline: Sightline) {
    // Default friendly facing toward camera/corridor
    const defaultYaw = ((sightline * Math.PI) / 2 + Math.PI * 0.25) % (Math.PI * 2);
    this.courier.position.copy(courierPos);
    this.cHop.from.copy(courierPos);
    this.cHop.to.copy(courierPos);
    this.cHop.glideStart.copy(courierPos);
    this.cHop.glideEnd.copy(courierPos);
    this.cHop.t = 1;
    this.cHop.welded = false;
    this.cHop.targetYaw = defaultYaw;
    this.courierBody.rotation.set(0, defaultYaw, 0);

    this.twin.visible = twinPos !== null;
    if (twinPos) {
      this.twin.position.copy(twinPos);
      this.tHop.from.copy(twinPos);
      this.tHop.to.copy(twinPos);
      this.tHop.glideStart.copy(twinPos);
      this.tHop.glideEnd.copy(twinPos);
      this.tHop.t = 1;
      this.tHop.welded = false;
      this.tHop.targetYaw = defaultYaw;
      this.twinBody.rotation.set(0, defaultYaw, 0);
    }
  }

  /**
   * Triggers a 0.20s step; when crossing an orthographic weld, glides continuously in the foreground
   * depth plane so the character NEVER clips into foreground stone walls or spins 153 deg backward!
   */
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
      hop.targetYaw = Math.atan2(dx, dz);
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
        // Stepping from foreground slab onto background slab: glide on foreground plane, snap at t=1!
        hop.glideStart.copy(startWorld);
        hop.glideEnd.set(startWorld.x + dx, startWorld.y, startWorld.z + dz);
        hop.seamPos.set(startWorld.x + dx * 0.5, startWorld.y + 0.02, startWorld.z + dz * 0.5);
      } else {
        // Stepping from background slab onto foreground slab: enter foreground plane immediately (screen-identical in Ortho)!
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

  update(dt: number, time: number, spec: Spectrum) {
    // Spectrum-coupled lantern tint + gentle candle flicker
    const flicker = 0.92 + Math.sin(time * 9.3) * 0.05 + Math.cos(time * 15.7) * 0.03;
    if (spec === 'cyan') {
      this.palette.courierCore.color.set('#66f0ff');
      this.palette.courierCore.emissive.set('#18b8d9');
      this.courierLight.color.set('#4de4ff');
    } else {
      this.palette.courierCore.color.set('#ffbf47');
      this.palette.courierCore.emissive.set('#ff9412');
      this.courierLight.color.set('#ffb84d');
    }
    this.palette.courierCore.emissiveIntensity = 1.9 * flicker;
    this.courierLight.intensity = 0.68 * flicker;

    const stepActor = (grp: THREE.Group, body: THREE.Group, hop: HopState, phaseOff: number) => {
      if (!grp.visible) return;
      body.rotation.y += shortestYawDelta(body.rotation.y, hop.targetYaw) * Math.min(1, dt * 16);

      if (hop.t < 1) {
        hop.t = Math.min(1, hop.t + dt / STEP_DURATION);
        const ease = hop.t < 0.5 ? 2 * hop.t * hop.t : 1 - Math.pow(-2 * hop.t + 2, 2) / 2;

        if (hop.welded && !hop.rippleFired && hop.t >= 0.46) {
          hop.rippleFired = true;
          this.spawnSeamRipple(hop.seamPos);
        }

        if (hop.t >= 1) {
          grp.position.copy(hop.to);
          body.position.y = 0;
          body.rotation.x = 0;
          body.rotation.z = 0;
        } else {
          grp.position.lerpVectors(hop.glideStart, hop.glideEnd, ease);
          body.position.y = Math.sin(hop.t * Math.PI) * 0.11;
          body.rotation.x = Math.sin(hop.t * Math.PI) * 0.12; // ~7 deg brisk forward lean
          body.rotation.z = Math.sin(hop.t * Math.PI * 2) * 0.11; // cheerful clockwork waddle
        }
      } else {
        body.position.y = Math.sin(time * 2.4 + phaseOff) * 0.008;
        body.rotation.x *= Math.max(0, 1 - dt * 10);
        body.rotation.z = Math.sin(time * 1.8 + phaseOff) * 0.022;
      }
    };

    stepActor(this.courier, this.courierBody, this.cHop, 0);
    stepActor(this.twin, this.twinBody, this.tHop, 1.7);

    // Animate golden stardust seam ripples
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.age += dt;
      const u = r.age / 0.52;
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
