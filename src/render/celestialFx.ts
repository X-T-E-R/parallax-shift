import * as THREE from 'three';
import { SIGHTLINE_THETA, type Sightline, type Vec3 } from '../core/types';
import { AngleTween, ScalarTween } from '../core/easing';
import type { ArmillaryMilestones } from '../core/expeditionArc';
import type { Palette } from './materials';

const NOOP_RAYCAST = () => {};

function disablePicking(root: THREE.Object3D) {
  root.traverse((obj) => {
    obj.raycast = NOOP_RAYCAST;
  });
}

export interface MeridianHintRig {
  group: THREE.Group;
  update: (dt: number, time: number, sightline: Sightline | null) => void;
}

/**
 * Diegetic Stage-1 [H] Hint: illuminates the target sightline quadrant on the outer astrolabe plinth
 * with a glowing golden meridian sector, vertical sightline arch, and bobbing compass pointer.
 */
export function buildMeridianHintBeacon(
  palette: Palette,
  center: THREE.Vector3,
  plinthY: number,
  radius: number,
): MeridianHintRig {
  const group = new THREE.Group();
  group.position.set(center.x, plinthY, center.z);
  group.visible = false;

  const glowMat = new THREE.MeshStandardMaterial({
    color: '#ffc64c',
    emissive: '#ff9d1c',
    emissiveIntensity: 1.75,
    roughness: 0.22,
    metalness: 0.68,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  const rimSpan = Math.PI * 0.3;
  // Double horizontal vernier arcs hugging the plinth rim (never crossing upward into puzzle view!)
  const outerArc = new THREE.Mesh(
    new THREE.TorusGeometry(radius + 0.2, 0.055, 12, 44, rimSpan),
    glowMat,
  );
  outerArc.rotation.x = Math.PI / 2;
  outerArc.rotation.z = Math.PI * 0.5 - rimSpan * 0.5;
  outerArc.position.y = 0.04;

  const innerArc = new THREE.Mesh(
    new THREE.TorusGeometry(radius - 0.22, 0.032, 10, 36, rimSpan * 0.82),
    glowMat,
  );
  innerArc.rotation.x = Math.PI / 2;
  innerArc.rotation.z = Math.PI * 0.5 - rimSpan * 0.41;
  innerArc.position.y = 0.04;

  const needle = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.035, radius * 0.26), glowMat);
  needle.position.set(0, 0.04, radius * 0.86);
  group.add(outerArc, innerArc, needle);

  // Low-profile compass jewel & halo resting right above the plinth lug
  const pointer = new THREE.Group();
  pointer.position.set(0, 0.28, radius + 0.2);
  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.19, 0), glowMat);
  diamond.scale.set(0.85, 1.3, 0.85);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.022, 8, 28), glowMat);
  halo.rotation.x = Math.PI * 0.5;
  pointer.add(diamond, halo);
  group.add(pointer);

  disablePicking(group);

  const alphaTween = new ScalarTween(0, 0.9);
  const yawTween = new AngleTween(0, 1.1);

  return {
    group,
    update(dt, time, sightline) {
      alphaTween.setTarget(sightline !== null ? 1 : 0, 0.9);
      const alpha = alphaTween.update(dt);
      if (alpha < 0.01 && sightline === null) {
        group.visible = false;
        return;
      }
      group.visible = true;
      if (sightline !== null) {
        yawTween.setTarget(SIGHTLINE_THETA[sightline], 1.1);
      }
      group.rotation.y = yawTween.update(dt);

      const pulse = 0.78 + 0.22 * Math.sin(time * 1.15);
      glowMat.opacity = alpha * (0.8 + 0.16 * pulse);
      glowMat.emissiveIntensity = 1.5 + 0.45 * pulse;
      pointer.position.y = 0.28 + Math.sin(time * 1.05) * 0.04;
      diamond.rotation.y = time * 0.42;
      halo.rotation.z = time * 0.28;
    },
  };
}

export interface GrandArmillaryRig {
  group: THREE.Group;
  update: (dt: number, time: number, milestones: ArmillaryMilestones, won: boolean) => void;
}

/**
 * CH.08 Grand Astrolabe Finale: 3 giant concentric tilted brass armillary rings around the sanctuary
 * that snap into locked golden resonance as the player completes (1) Eclipse Gear, (2) Prism, (3) Summit Weld,
 * followed by 3-ring counter-harmonic rotation and a celestial starlight column upon reaching the summit!
 */
export function buildGrandArmillaryRings(
  palette: Palette,
  center: THREE.Vector3,
  baseRadius: number,
  goalPos: Vec3,
): GrandArmillaryRig {
  const group = new THREE.Group();

  const ringsPivot = new THREE.Group();
  ringsPivot.position.set(center.x, center.y + 0.2, center.z);
  group.add(ringsPivot);

  const configs = [
    {
      radius: baseRadius * 0.94,
      tube: 0.042,
      lockRot: new THREE.Euler(1.12, 0.32, -0.34),
      spinVel: [0.048, 0.064, -0.032] as const,
      jewelHex: '#ffb938',
    },
    {
      radius: baseRadius * 1.04,
      tube: 0.048,
      lockRot: new THREE.Euler(0.96, -0.48, 0.38),
      spinVel: [-0.042, -0.058, 0.036] as const,
      jewelHex: '#4fe4ff',
    },
    {
      radius: baseRadius * 1.14,
      tube: 0.055,
      lockRot: new THREE.Euler(1.24, 0.78, 0.26),
      spinVel: [0.034, 0.052, -0.044] as const,
      jewelHex: '#ffd25a',
    },
  ];

  const ringEntries = configs.map((cfg, idx) => {
    const holder = new THREE.Group();
    holder.rotation.copy(cfg.lockRot);
    holder.rotation.y += (idx + 1) * 0.9;

    const rimMat = palette.brass.clone();
    rimMat.emissive = new THREE.Color('#8a560c');
    rimMat.emissiveIntensity = 0.05;

    const torus = new THREE.Mesh(new THREE.TorusGeometry(cfg.radius, cfg.tube, 14, 96), rimMat);
    holder.add(torus);

    const tickGeo = new THREE.BoxGeometry(0.036, 0.16, 0.05);
    const ticks = 16 + idx * 4;
    for (let i = 0; i < ticks; i++) {
      const a = (i / ticks) * Math.PI * 2;
      const tick = new THREE.Mesh(tickGeo, i % 4 === 0 ? rimMat : palette.darkBronze);
      tick.position.set(Math.cos(a) * (cfg.radius - 0.11), Math.sin(a) * (cfg.radius - 0.11), 0);
      tick.rotation.z = a + Math.PI / 2;
      holder.add(tick);
    }

    const jewelMat = new THREE.MeshStandardMaterial({
      color: cfg.jewelHex,
      emissive: cfg.jewelHex,
      emissiveIntensity: 0.25,
      roughness: 0.2,
      metalness: 0.55,
    });
    const jewels: THREE.Mesh[] = [];
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      const j = new THREE.Mesh(new THREE.OctahedronGeometry(0.18 + idx * 0.02, 0), jewelMat);
      j.position.set(Math.cos(a) * cfg.radius, Math.sin(a) * cfg.radius, 0);
      holder.add(j);
      jewels.push(j);
    }

    ringsPivot.add(holder);
    return {
      holder,
      rimMat,
      jewelMat,
      jewels,
      cfg,
      flash: 0,
      wasLocked: false,
      rotX: new AngleTween(holder.rotation.x, 1.15),
      rotY: new AngleTween(holder.rotation.y, 1.15),
      rotZ: new AngleTween(holder.rotation.z, 1.15),
      emiTween: new ScalarTween(0.05, 1.1),
      jewelTween: new ScalarTween(0.25, 1.1),
    };
  });

  // Summit celestial ignition spire (rises through c8_goal upon won === true)
  const beamGroup = new THREE.Group();
  beamGroup.position.set(goalPos[0], goalPos[1], goalPos[2]);
  beamGroup.visible = false;

  const coreBeamMat = new THREE.MeshBasicMaterial({
    color: '#ffda78',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const outerBeamMat = new THREE.MeshBasicMaterial({
    color: '#5ce6ff',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const coreCol = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.16, 14, 20, 1, true), coreBeamMat);
  coreCol.position.y = 6.8;
  const outerCol = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 14, 24, 1, true), outerBeamMat);
  outerCol.position.y = 6.8;
  const crownHalo = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.032, 10, 40), coreBeamMat);
  crownHalo.rotation.x = Math.PI / 2;
  crownHalo.position.y = 1.2;
  beamGroup.add(coreCol, outerCol, crownHalo);
  group.add(beamGroup);

  disablePicking(group);

  const beamTween = new ScalarTween(0, 1.25);

  return {
    group,
    update(dt, time, milestones, won) {
      ringEntries.forEach((entry, idx) => {
        const locked = milestones[idx];
        if (locked && !entry.wasLocked) {
          entry.flash = 1;
          entry.rotX.snap(entry.holder.rotation.x);
          entry.rotY.snap(entry.holder.rotation.y);
          entry.rotZ.snap(entry.holder.rotation.z);
          entry.rotX.setTarget(entry.cfg.lockRot.x, 1.2);
          entry.rotY.setTarget(entry.cfg.lockRot.y, 1.2);
          entry.rotZ.setTarget(entry.cfg.lockRot.z, 1.2);
        }
        entry.wasLocked = locked;
        entry.flash = Math.max(0, entry.flash - dt * 0.9);

        if (won) {
          const dir = idx % 2 === 0 ? 1 : -1;
          entry.holder.rotation.z += dt * (0.24 + idx * 0.07) * dir;
          entry.holder.rotation.y += dt * 0.12 * dir;
        } else if (locked) {
          entry.holder.rotation.x = entry.rotX.update(dt);
          entry.holder.rotation.y = entry.rotY.update(dt);
          entry.holder.rotation.z = entry.rotZ.update(dt);
        } else {
          entry.holder.rotation.x += dt * entry.cfg.spinVel[0];
          entry.holder.rotation.y += dt * entry.cfg.spinVel[1];
          entry.holder.rotation.z += dt * entry.cfg.spinVel[2];
        }

        entry.emiTween.setTarget(locked ? 0.36 + (won ? 0.22 : 0) : 0.04, 1.1);
        entry.rimMat.emissiveIntensity = entry.emiTween.update(dt) + entry.flash * 0.72;
        entry.jewelTween.setTarget(locked ? 1.55 : 0.22, 1.1);
        entry.jewelMat.emissiveIntensity =
          entry.jewelTween.update(dt) + entry.flash * 0.9 + (locked ? Math.sin(time * 1.1 + idx) * 0.14 : 0);

        for (const j of entry.jewels) {
          j.rotation.z = time * (locked ? 0.55 : 0.2);
        }
      });

      beamTween.setTarget(won ? 1 : 0, 1.25);
      const beamAlpha = beamTween.update(dt);
      beamGroup.visible = beamAlpha > 0.01;
      if (beamGroup.visible) {
        coreBeamMat.opacity = beamAlpha * (0.38 + 0.06 * Math.sin(time * 1.2));
        outerBeamMat.opacity = beamAlpha * 0.18;
        crownHalo.position.y = 0.6 + ((time * 0.85) % 4.5);
        const sc = 1 + ((time * 0.85) % 4.5) * 0.22;
        crownHalo.scale.set(sc, sc, 1);
      }
    },
  };
}
