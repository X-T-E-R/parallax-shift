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
  subtitle: '切换平面视角，把两截断桥连成一条路。',
  hint: '点下方切换视角按钮或直接点发光断桥，就能把路连上。',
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
  subtitle: '转动画面把两截断桥对成一线，再切换视角走过去。',
  hint: '朝着发光金圈转动画面，让两截断桥首尾接上，再点切换视角。',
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
  subtitle: '分两次从不同方向连上石桥，一步步走上塔顶。',
  hint: '避开尖塔挡住的高台；先连上下层石阶，再转个方向连上塔顶。',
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
  subtitle: '转动画面让高石碑挡住红光，安全走过去。',
  hint: '转动画面让高石碑正好挡在红光球前面，就能安全通过。',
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
  subtitle: '点击棱镜切换光色，让黄光铜桥在平面视角也能踩实。',
  hint: '先在蓝光通道穿过降下的铁门去点棱镜变色，再回来走黄光实桥。',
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
