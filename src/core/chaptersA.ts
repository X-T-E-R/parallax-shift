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
  code: '序幕',
  title: '断桥初鸣',
  subtitle: '压平景深视差，将天际断桥焊为通途。',
  hint: '按下空格或直接点击发光断桥，即可压平视差通行。',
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
  code: '第一章',
  title: '断桥残栈',
  subtitle: '旋转视角对齐两截断桥，再压平视差跨过深渊。',
  hint: '朝金色星拱方向旋转画面，让两截断桥首尾相接后按空格。',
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
  code: '第二章',
  title: '悖论钟楼',
  subtitle: '两度折合相对天际，拾级登上错位高塔。',
  hint: '绕开尖碑挡住的假露台；先焊合中层石阶，再反向折合塔顶。',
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
  code: '第三章',
  title: '日食掩星',
  subtitle: '借前景石碑遮蔽赤瞳射线，踏过星蚀本影。',
  hint: '转动视角令高耸方尖碑正对赤瞳哨卫，即可踏入本影通行。',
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
  code: '第四章',
  title: '分光棱镜',
  subtitle: '折射光谱极性，令琥珀铜桥在正交态凝为实体。',
  hint: '先在青波正交态穿过降下的栅门点击棱镜折射，再焊合琥珀铜桥。',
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
