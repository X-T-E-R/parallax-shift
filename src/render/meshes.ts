import * as THREE from 'three';
import type { TileDef } from '../core/types';
import type { Palette } from './materials';

const SLAB_GEO = new THREE.BoxGeometry(0.95, 0.18, 0.95);
const CORNICE_GEO = new THREE.BoxGeometry(0.98, 0.045, 0.98);
const SPANDREL_GEO = new THREE.BoxGeometry(0.88, 0.12, 0.88);
const PILLAR_MID_GEO = new THREE.BoxGeometry(0.82, 0.96, 0.82);
const PILLAR_LOW_GEO = new THREE.BoxGeometry(0.82, 0.82, 0.82);
const TOOTH_GEO = new THREE.BoxGeometry(0.18, 0.1, 0.26);

export function buildAstrolabePlinth(
  p: Palette,
  center: THREE.Vector3,
  plinthY: number,
  radius: number,
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(center.x, plinthY, center.z);

  const outerRing = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.095, 14, 84), p.brass);
  outerRing.rotation.x = Math.PI / 2;
  g.add(outerRing);

  const tickGeo = new THREE.BoxGeometry(0.045, 0.05, 0.22);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const tick = new THREE.Mesh(tickGeo, i % 3 === 0 ? p.brass : p.darkBronze);
    tick.position.set(Math.sin(a) * (radius - 0.14), 0.04, Math.cos(a) * (radius - 0.14));
    tick.rotation.y = a;
    g.add(tick);
  }

  const innerGroup = new THREE.Group();
  innerGroup.name = 'spinSlow';
  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.72, 0.055, 12, 72), p.stoneTrim);
  innerRing.rotation.x = Math.PI / 2;
  innerRing.position.y = -0.18;
  innerGroup.add(innerRing);
  for (let i = 0; i < 2; i++) {
    const cross = new THREE.Mesh(new THREE.BoxGeometry(radius * 1.42, 0.04, 0.08), p.darkBronze);
    cross.rotation.y = (i * Math.PI) / 2 + Math.PI / 4;
    cross.position.y = -0.18;
    innerGroup.add(cross);
  }
  g.add(innerGroup);

  const tiltedRing = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.12, 0.038, 10, 80), p.brass);
  tiltedRing.rotation.set(Math.PI * 0.44, 0.2, 0.14);
  tiltedRing.name = 'armillary';
  g.add(tiltedRing);

  for (let i = 0; i < 4; i++) {
    const a = i * (Math.PI / 2) + Math.PI / 4;
    const lug = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), p.brass);
    lug.position.set(Math.sin(a) * radius, 0.02, Math.cos(a) * radius);
    g.add(lug);
  }
  return g;
}

export function buildTurntableGear(p: Palette, radius = 1.55): THREE.Group {
  const g = new THREE.Group();
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.085, 12, 56), p.brass);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = -0.22;
  g.add(rim);

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.24, 20), p.darkBronze);
  hub.position.y = -0.24;
  g.add(hub);

  for (let i = 0; i < 4; i++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(radius * 1.92, 0.065, 0.12), p.brass);
    spoke.rotation.y = (i * Math.PI) / 4;
    spoke.position.y = -0.22;
    g.add(spoke);
  }
  const teeth = 16;
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const tooth = new THREE.Mesh(TOOTH_GEO, p.brass);
    tooth.position.set(Math.sin(a) * (radius + 0.1), -0.22, Math.cos(a) * (radius + 0.1));
    tooth.rotation.y = a;
    g.add(tooth);
  }
  return g;
}

export function buildTileMesh(
  tile: TileDef,
  p: Palette,
  hasUpperBlock = false,
  hasLowerBlock = false,
): THREE.Group {
  const g = new THREE.Group();
  if (tile.kind === 'pillar') {
    // Lowest block gets a sculpted inverted-pyramid brass & stone soffit strictly within [-1.0, 0]
    const col = new THREE.Mesh(hasLowerBlock ? PILLAR_MID_GEO : PILLAR_LOW_GEO, p.stone);
    col.position.y = hasLowerBlock ? -0.48 : -0.41;
    col.castShadow = true;
    col.receiveShadow = true;
    g.add(col);

    const band = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.065, 0.88), p.stoneTrim);
    band.position.y = -0.03;
    g.add(band);

    if (!hasLowerBlock) {
      const baseRim = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.06, 0.88), p.brass);
      baseRim.position.y = -0.84;
      const step1 = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.13, 0.74), p.stoneArch);
      step1.position.y = -0.93;
      const step2 = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.15, 0.56), p.stoneTrim);
      step2.position.y = -1.07;
      const step3 = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.34, 4), p.brass);
      step3.rotation.x = Math.PI;
      step3.rotation.y = Math.PI / 4;
      step3.position.y = -1.31;
      g.add(baseRim, step1, step2, step3);
    }

    if (!hasUpperBlock) {
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.1, 0.72), p.stoneArch);
      plinth.position.y = 0.05;
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.22, 8), p.stone);
      drum.position.y = 0.21;
      drum.castShadow = true;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.31, 0.52, 8), p.brass);
      spire.position.y = 0.58;
      spire.castShadow = true;
      const finial = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), p.brass);
      finial.position.y = 0.86;
      g.add(plinth, drum, spire, finial);
    }
    return g;
  }

  const slabMat =
    tile.kind === 'amber_bridge'
      ? p.amberBridge
      : tile.kind === 'cyan_rail'
        ? p.cyanRail
        : p.stone;

  const slab = new THREE.Mesh(SLAB_GEO, slabMat);
  slab.position.y = -0.09;
  slab.castShadow = true;
  slab.receiveShadow = true;
  slab.userData.tileId = tile.id;
  g.add(slab);

  if (tile.kind !== 'amber_bridge' && tile.kind !== 'cyan_rail') {
    const cornice = new THREE.Mesh(CORNICE_GEO, p.stoneTrim);
    cornice.position.y = -0.18;
    cornice.userData.tileId = tile.id;
    const spandrel = new THREE.Mesh(SPANDREL_GEO, p.walnut);
    spandrel.position.y = -0.25;
    spandrel.castShadow = true;
    spandrel.receiveShadow = true;
    g.add(cornice, spandrel);
  }

  if (tile.kind === 'amber_bridge') {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.05, 0.98), p.darkBronze);
    frame.position.y = -0.17;
    const cog = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.09, 12), p.brass);
    cog.position.y = -0.23;
    cog.name = 'spin';
    g.add(frame, cog);
  } else if (tile.kind === 'cyan_rail') {
    const guideL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 0.94), p.brass);
    guideL.position.set(-0.44, -0.02, 0);
    const guideR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 0.94), p.brass);
    guideR.position.set(0.44, -0.02, 0);
    g.add(guideL, guideR);
  } else if (tile.kind === 'start') {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.35, 28), p.brass);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.006;
    g.add(ring);
  } else if (tile.kind === 'goal') {
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.44, 0.1, 24), p.brass);
    dais.position.y = 0.05;
    g.add(dais);
    const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.034, 10, 36), p.brass);
    r1.position.y = 0.56;
    r1.name = 'spin';
    g.add(r1);
    const r2 = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.026, 10, 30), p.brass);
    r2.position.y = 0.56;
    r2.rotation.x = Math.PI / 3;
    r2.name = 'spin2';
    g.add(r2);
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.15, 0), p.prismCore);
    gem.position.y = 0.56;
    gem.name = 'bob';
    g.add(gem);
  } else if (tile.kind === 'prism') {
    // Low flush hexagonal brass dais so Courier stands cleanly on top while crystal levitates overhead!
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.41, 0.024, 6), p.brass);
    base.position.y = 0.012;
    base.userData.tileId = tile.id;
    base.userData.interactTileId = tile.id;
    g.add(base);

    const prismAssembly = new THREE.Group();
    prismAssembly.name = 'prismAssembly';
    prismAssembly.position.y = 0.5;
    const cradle = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.022, 8, 24), p.brass);
    cradle.name = 'spin';
    cradle.userData.tileId = tile.id;
    cradle.userData.interactTileId = tile.id;
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), p.prism);
    crystal.scale.set(0.86, 1.35, 0.86);
    crystal.name = 'bobSpin';
    crystal.userData.tileId = tile.id;
    crystal.userData.interactTileId = tile.id;
    const inner = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), p.prismCore);
    inner.name = 'prismInner';
    inner.userData.tileId = tile.id;
    inner.userData.interactTileId = tile.id;
    prismAssembly.add(cradle, crystal, inner);
    g.add(prismAssembly);
  } else if (tile.kind === 'lever') {
    // Side-mounted cantilevered crank pedestal so Courier stands beside the wheel with 0 overlap!
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 0.24), p.stoneTrim);
    shelf.position.set(0, -0.04, -0.44);
    shelf.userData.tileId = tile.id;
    shelf.userData.interactTileId = tile.id;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.1, 0.4, 12), p.darkBronze);
    post.position.set(0, 0.2, -0.39);
    post.userData.tileId = tile.id;
    post.userData.interactTileId = tile.id;
    const wheelGrp = new THREE.Group();
    wheelGrp.position.set(0, 0.42, -0.37);
    wheelGrp.name = 'leverWheel';
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.035, 8, 24), p.brass);
    const spokeA = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.028, 0.028), p.brass);
    const spokeB = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.4, 0.028), p.brass);
    const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 8), p.kintsugiGold);
    hubCap.rotation.x = Math.PI / 2;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.14, 8), p.porcelain);
    handle.rotation.x = Math.PI / 2;
    handle.position.set(0, 0.2, 0.065);
    for (const part of [rim, spokeA, spokeB, hubCap, handle]) {
      part.userData.tileId = tile.id;
      part.userData.interactTileId = tile.id;
    }
    wheelGrp.add(rim, spokeA, spokeB, hubCap, handle);
    g.add(shelf, post, wheelGrp);
  } else if (tile.kind === 'lattice_gate') {
    const frameGrp = new THREE.Group();
    if (tile.facing === 'x') frameGrp.rotation.y = Math.PI / 2;
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.03, 0.18), p.darkBronze);
    slot.position.y = 0.01;
    frameGrp.add(slot);

    const gate = new THREE.Group();
    gate.name = 'latticeBars';
    for (const x of [-0.28, -0.09, 0.09, 0.28]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.72, 10), p.latticeBar);
      bar.position.set(x, 0.36, 0);
      bar.castShadow = true;
      gate.add(bar);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.08, 0.13), p.brass);
    lintel.position.y = 0.72;
    gate.add(lintel);
    frameGrp.add(gate);
    g.add(frameGrp);
  } else if (tile.kind === 'seal_gate') {
    const frameGrp = new THREE.Group();
    if (tile.facing === 'x') frameGrp.rotation.y = Math.PI / 2;
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.03, 0.18), p.darkBronze);
    slot.position.y = 0.01;
    frameGrp.add(slot);

    const doors = new THREE.Group();
    doors.name = 'sealDoors';
    const left = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.74, 0.13), p.brass);
    left.position.set(-0.205, 0.37, 0);
    left.name = 'sealLeft';
    left.castShadow = true;
    const right = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.74, 0.13), p.brass);
    right.position.set(0.205, 0.37, 0);
    right.name = 'sealRight';
    right.castShadow = true;
    doors.add(left, right);
    frameGrp.add(doors);
    g.add(frameGrp);
  } else if (tile.kind === 'twin_plate') {
    // Flush recessed silver resonance disc (top surface +0.018 unpressed -> +0.004 depressed, zero ankle clipping!)
    const rim = new THREE.Mesh(new THREE.RingGeometry(0.33, 0.42, 28), p.brass);
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = 0.006;
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.33, 0.028, 24), p.twinSilver);
    pad.position.y = 0.004;
    pad.name = 'platePad';
    g.add(rim, pad);
  }
  return g;
}

export function buildEmitterMesh(p: Palette): THREE.Group {
  const g = new THREE.Group();
  const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), p.ruby);
  orb.name = 'eyeOrb';
  g.add(orb);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.035, 8, 32), p.brass);
  ring.name = 'spin';
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.024, 8, 28), p.darkBronze);
  ring2.rotation.x = Math.PI / 3;
  ring2.name = 'spin2';
  g.add(ring, ring2);
  return g;
}
