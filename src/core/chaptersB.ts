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
  code: '第 5 关',
  title: '旋转石桥',
  subtitle: '扳动齿轮手柄，重排悬空石桥朝向。',
  hint: '每处齿轮都能改道，留意桥端对齐。',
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
  code: '第 6 关',
  title: '镜像踏板',
  subtitle: '巧借镜像错位，隔岸同踩双圆盘。',
  hint: '立体视角可调间距，试着对齐双圆盘。',
  initialSightline: 1,
  parShifts: [2, 3],
  twinStartPos: [3, 0, 2],
  tiles: [
    t('c6_p_start', -2, 0, 2, 'start'),
    t('c6_p_w2', -3, 0, 2),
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
  code: '第 7 关',
  title: '借影挡光',
  subtitle: '借镜像伙伴挡光，并隔岸触动棱镜。',
  hint: '伙伴既能挡红光，也能隔岸点棱镜。',
  initialSightline: 2,
  parShifts: [2, 3],
  twinStartPos: [3, 2, 2],
  emitters: [
    {
      id: 'c7_eye',
      pos: [0, 1, -2],
      beamTiles: [[0, 0, 2]],
    },
  ],
  tiles: [
    t('c7_s0', -2, 0, 2, 'start'),
    t('c7_s1', -1, 0, 2),
    t('c7_s2', 0, 0, 2),
    t('c7_s3', 1, 0, 2),
    t('c7_e1', 1, 0, 1),
    t('c7_ab0', 2, 0, 1, 'amber_bridge'),
    t('c7_ab1', 5, 2, -1, 'amber_bridge'),
    t('c7_goal', 6, 2, -1, 'goal'),
    t('c7_t_hi', 3, 2, 2),
    t('c7_t_shield', 0, 0, 0),
    t('c7_prism', 0, 0, -1, 'prism'),
    t('c7_t_w1', -1, 0, -1),
    t('c7_t_w2', -2, 0, -1),
    t('c7_t_w3', -3, 0, -1),
  ],
};

export const CHAPTER_8: ChapterDef = {
  index: 8,
  code: '第 8 关',
  title: '双子星盘',
  subtitle: '与镜像伙伴协同，点亮三道星环。',
  hint: '借伙伴挡光控机关，再换景逐层登顶。',
  initialSightline: 1,
  parShifts: [3, 4],
  twinStartPos: [0, 0, 0],
  turntables: [{ id: 0, pivot: [2, 2], y: 0, radius: 1.55 }],
  emitters: [
    {
      id: 'c8_eye',
      pos: [-1, 1, -1],
      beamTiles: [[-1, 0, 2]],
    },
  ],
  tiles: [
    t('c8_s_west', -3, 0, 2),
    t('c8_s0', -2, 0, 2, 'start'),
    t('c8_s1', -1, 0, 2),
    t('c8_s2', 0, 0, 2),
    t('c8_tt_c', 2, 0, 2, 'stone', { turntableId: 0 }),
    t('c8_tt_a', 2, 0, 3, 'stone', { turntableId: 0 }),
    t('c8_tt_b', 3, 0, 2, 'stone', { turntableId: 0 }),
    t('c8_m0', 5, 2, 5, 'cyan_rail'),
    t('c8_m1', 5, 2, 4, 'lattice_gate', { facing: 'z' }),
    t('c8_prism', 5, 2, 3, 'prism'),
    t('c8_u0', 3, 4, 0, 'amber_bridge'),
    t('c8_u1', 2, 4, 0, 'amber_bridge'),
    t('c8_goal', 1, 4, 0, 'goal'),
    t('c8_t0', 0, 0, 0),
    t('c8_lev', -1, 0, 0, 'lever', { leverTarget: 0 }),
    t('c8_t_w1', -2, 0, 0),
    t('c8_t_n1', -2, 0, -1),
    t('c8_t_n2', -2, 0, -2),
    t('c8_t_n3', -2, 0, -3),
    t('c8_t_e1', -1, 0, -3),
    t('c8_t_e2', 0, 0, -3),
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
