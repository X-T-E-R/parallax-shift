import type { ChapterDef, TileDef, TileKind } from './types';

function t(
  id: string,
  x: number,
  y: number,
  z: number,
  kind: TileKind = 'stone',
  extra?: Partial<Pick<TileDef, 'turntableId' | 'leverTarget' | 'facing'>>,
): TileDef {
  return { id, pos: [x, y, z], kind, ...extra };
}

export const CHAPTER_0: ChapterDef = {
  index: 0,
  code: '开场',
  title: '初试移轴',
  subtitle: '切换平面视角，连通两截断桥。',
  hint: '切到平面视角，看看缺口能否合拢。',
  initialSightline: 0,
  parShifts: [1, 1],
  tiles: [
    t('c0_s0', -2, 0, 0, 'start'),
    t('c0_s1', -1, 0, 0),
    t('c0_s2', 0, 0, 0),
    t('c0_e0', 3, 2, 2),
    t('c0_goal', 4, 2, 2, 'goal'),
  ],
};

export const CHAPTER_1: ChapterDef = {
  index: 1,
  code: '第 1 关',
  title: '断桥',
  subtitle: '转动画面，让断桥在视线中相接。',
  hint: '朝金圈方向转动，断桥会在平面接通。',
  initialSightline: 1,
  parShifts: [1, 2],
  tiles: [
    t('c1_tower0', -3, 1, -2, 'pillar'),
    t('c1_tower1', -3, 2, -2, 'pillar'),
    t('c1_s0', -3, 0, 0, 'start'),
    t('c1_s1', -2, 0, 0),
    t('c1_s2', -1, 0, 0),
    t('c1_s3', 0, 0, 0),
    t('c1_e0', -1, -2, -2),
    t('c1_e1', 0, -2, -2),
    t('c1_e2', 1, -2, -2),
    t('c1_goal', 2, -2, -2, 'goal'),
  ],
};

export const CHAPTER_2: ChapterDef = {
  index: 2,
  code: '第 2 关',
  title: '错位高塔',
  subtitle: '换个方向借景，逐层登上高塔。',
  hint: '留意尖塔遮挡，高台需分两次借景。',
  initialSightline: 0,
  parShifts: [2, 3],
  tiles: [
    t('c2_a0', 0, 0, 2, 'start'),
    t('c2_a1', 0, 0, 1),
    t('c2_a2', 0, 0, 0),
    t('c2_decoy0', -1, 0, 2),
    t('c2_decoy1', -2, 0, 2),
    t('c2_false_hi', 0, 2, 5),
    t('c2_spire', 1, 3, 6, 'pillar'),
    t('c2_b0', 3, 2, -2),
    t('c2_b1', 3, 2, -1),
    t('c2_b2', 3, 2, 0),
    t('c2_b3', 2, 2, 0),
    t('c2_c0', -1, 4, -2),
    t('c2_c1', -1, 4, -1),
    t('c2_goal', -1, 4, 0, 'goal'),
  ],
};

export const CHAPTER_3: ChapterDef = {
  index: 3,
  code: '第 3 关',
  title: '石碑挡光',
  subtitle: '借高石碑遮挡红光，开辟安全通路。',
  hint: '换个角度看，石碑能否挡在红光前？',
  initialSightline: 0,
  parShifts: [2, 3],
  tiles: [
    t('c3_s0', -2, 0, 2, 'start'),
    t('c3_w0', -3, 0, 2),
    t('c3_w1', -3, 0, 3),
    t('c3_ruin0', -5, 2, 0),
    t('c3_ruin1', -5, 2, -1),
    t('c3_s1', -1, 0, 2),
    t('c3_s2', 0, 0, 2),
    t('c3_s3', 1, 0, 2),
    t('c3_s4', 2, 0, 2),
    t('c3_s5', 2, 0, 1),
    t('c3_s6', 2, 0, 0),
    t('c3_obelisk_plinth', -2, 2, 1, 'pillar'),
    t('c3_obelisk', -2, 3, 1, 'pillar'),
    t('c3_u0', 4, 2, 1),
    t('c3_u1', 4, 2, 0),
    t('c3_goal', 4, 2, -1, 'goal'),
  ],
  emitters: [
    {
      id: 'c3_eye',
      pos: [0, 1, -1],
      beamTiles: [[0, 0, 2]],
    },
  ],
};

export const CHAPTER_4: ChapterDef = {
  index: 4,
  code: '第 4 关',
  title: '变色棱镜',
  subtitle: '借棱镜变换光色，让虚实之桥互换。',
  hint: '两种光色各有通路，先触碰远处棱镜。',
  initialSightline: 0,
  parShifts: [2, 3],
  tiles: [
    t('c4_start', 0, 0, 1, 'start'),
    t('c4_hub', 0, 0, 0),
    t('c4_n1', 0, 0, -1),
    t('c4_gate', 0, 0, -2, 'lattice_gate', { facing: 'z' }),
    t('c4_rail', 0, 0, -3, 'cyan_rail'),
    t('c4_prism', 0, 0, -4, 'prism'),
    t('c4_e1', 1, 0, 0),
    t('c4_ab0', 2, 0, 0, 'amber_bridge'),
    t('c4_ab1', 5, 2, 2, 'amber_bridge'),
    t('c4_u0', 6, 2, 2),
    t('c4_goal', 6, 2, 1, 'goal'),
  ],
};
