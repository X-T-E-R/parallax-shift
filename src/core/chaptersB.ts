import type { ChapterDef, TileDef, TileKind } from './types';
import { CHAPTER_0, CHAPTER_1, CHAPTER_2, CHAPTER_3, CHAPTER_4 } from './chaptersA';

export { CHAPTER_0 };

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

export const CHAPTER_5: ChapterDef = {
  index: 5,
  code: '第五章',
  title: '发条星盘',
  subtitle: '摇动双联擒纵转轮，令悬空石臂转向接通天阶。',
  hint: '点击或按 [F] 摇动两处黄铜齿轮转柄，将石臂旋向高处断口。',
  initialSightline: 0,
  parShifts: [2, 3],
  turntables: [
    { id: 0, pivot: [0, 0], y: 0, radius: 1.55 },
    { id: 1, pivot: [5, -3], y: 2, radius: 1.55 },
  ],
  tiles: [
    t('c5_s0', -4, 0, 0, 'start'),
    t('c5_s1', -3, 0, 0),
    t('c5_lev0', -2, 0, 0, 'lever', { leverTarget: 0 }),
    t('c5_tt0_c', 0, 0, 0, 'stone', { turntableId: 0 }),
    t('c5_tt0_a', 0, 0, 1, 'stone', { turntableId: 0 }),
    t('c5_tt0_b', 1, 0, 0, 'stone', { turntableId: 0 }),
    t('c5_m0', 2, 2, -4, 'cyan_rail'),
    t('c5_m1', 3, 2, -4),
    t('c5_lev1', 3, 2, -3, 'lever', { leverTarget: 1 }),
    t('c5_tt1_c', 5, 2, -3, 'stone', { turntableId: 1 }),
    t('c5_tt1_a', 6, 2, -3, 'stone', { turntableId: 1 }),
    t('c5_tt1_b', 5, 2, -4, 'stone', { turntableId: 1 }),
    t('c5_u0', 7, 4, 1, 'cyan_rail'),
    t('c5_goal', 8, 4, 1, 'goal'),
  ],
};

export const CHAPTER_6: ChapterDef = {
  index: 6,
  code: '第六章',
  title: '镜偶双生',
  subtitle: '透视态单步校准身位，正交态与镜中银偶同频踏印。',
  hint: '先在透视视角向左退一步校准差位，再压平视差双人同时踏亮银印。',
  initialSightline: 0,
  parShifts: [2, 3],
  twinStartPos: [3, 0, 2],
  tiles: [
    t('c6_p_start', -2, 0, 2, 'start'),
    t('c6_p_w2', -3, 0, 2),
    t('c6_p_w1', -3, 0, 1),
    t('c6_p_m1', -2, 0, 1),
    t('c6_p_plate', -2, 0, 0, 'twin_plate'),
    t('c6_seal', -2, 0, -1, 'seal_gate', { facing: 'z' }),
    t('c6_goal', -4, 2, -4, 'goal'),
    t('c6_t_start', 3, 0, 2),
    t('c6_t_m2', 2, 0, 2),
    t('c6_t_m1', 2, 0, 1),
    t('c6_t_plate', 0, -2, -2, 'twin_plate'),
    t('c6_t_end', 0, -2, -3),
  ],
};

export const CHAPTER_7: ChapterDef = {
  index: 7,
  code: '第七章',
  title: '莫比乌斯塔',
  subtitle: '环绕中轴星柱三重折转，盘旋攀上云顶钟楼。',
  hint: '先踏青波光轨登高折射棱镜，再借琥珀实桥环绕石柱盘旋登顶。',
  initialSightline: 3,
  parShifts: [3, 4],
  tiles: [
    t('c7_core0', 0, 1, 0, 'pillar'),
    t('c7_core1', 0, 3, 0, 'pillar'),
    t('c7_s0', -2, 0, 2, 'start'),
    t('c7_s1', -1, 0, 2),
    t('c7_s2', 0, 0, 2),
    t('c7_s3', 1, 0, 2),
    t('c7_decoy0', 2, -2, -1, 'amber_bridge'),
    t('c7_decoy1', 3, -2, -1),
    t('c7_t1_0', 4, 2, 4, 'cyan_rail'),
    t('c7_t1_1', 4, 2, 3),
    t('c7_prism', 4, 2, 2, 'prism'),
    t('c7_t2_0', 6, 4, -1, 'amber_bridge'),
    t('c7_t2_1', 5, 4, -1),
    t('c7_t2_2', 4, 4, -1),
    t('c7_t3_0', 1, 6, -3, 'amber_bridge'),
    t('c7_t3_1', 0, 6, -3),
    t('c7_goal', 0, 6, -2, 'goal'),
  ],
};

export const CHAPTER_8: ChapterDef = {
  index: 8,
  code: '第八章',
  title: '天顶浑天仪',
  subtitle: '融汇日食掩星、擒纵转轮与棱镜折射，点亮三重天环。',
  hint: '先掩住赤瞳摇动转轮，穿栅门折射棱镜后，在琥珀正交态焊合圣坛。',
  initialSightline: 3,
  parShifts: [3, 5],
  turntables: [{ id: 0, pivot: [2, 2], y: 0, radius: 1.55 }],
  emitters: [
    {
      id: 'c8_eye',
      pos: [-1, 1, 0],
      beamTiles: [[-1, 0, 2]],
    },
  ],
  tiles: [
    t('c8_s0', -3, 0, 2, 'start'),
    t('c8_s1', -2, 0, 2),
    t('c8_s2', -1, 0, 2),
    t('c8_lev', 0, 0, 2, 'lever', { leverTarget: 0 }),
    t('c8_pil_base', -3, 2, 2, 'pillar'),
    t('c8_pil', -3, 3, 2, 'pillar'),
    t('c8_tt_c', 2, 0, 2, 'stone', { turntableId: 0 }),
    t('c8_tt_a', 2, 0, 3, 'stone', { turntableId: 0 }),
    t('c8_tt_b', 3, 0, 2, 'stone', { turntableId: 0 }),
    t('c8_m0', 5, 2, 5, 'cyan_rail'),
    t('c8_m1', 6, 2, 5, 'lattice_gate', { facing: 'x' }),
    t('c8_prism', 7, 2, 5, 'prism'),
    t('c8_u0', 5, 4, 2, 'amber_bridge'),
    t('c8_u1', 4, 4, 2, 'amber_bridge'),
    t('c8_u2', 3, 4, 2, 'amber_bridge'),
    t('c8_goal', 2, 4, 2, 'goal'),
  ],
};

export const CHAPTERS: readonly ChapterDef[] = [
  CHAPTER_1,
  CHAPTER_2,
  CHAPTER_3,
  CHAPTER_4,
  CHAPTER_5,
  CHAPTER_6,
  CHAPTER_7,
  CHAPTER_8,
];
