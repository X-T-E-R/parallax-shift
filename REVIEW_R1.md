# 《PARALLAX SHIFT · 移轴造景局》首版盲审打回裁决与 R2 整改规格书（REVIEW_R1）

- **赛事标准**：GitHub Game Off 2026（主题 `SHIFT` · 社区互评 6 维：Overall / Gameplay / Graphics / Audio / Innovation / Theme · 冲击全球 Overall Top 3）
- **审查结论**：**REJECT（首版打回重修，严禁以当前状态打包提交 itch.io）**
- **硬性约束提醒**：`tests/runTests.ts:87-101` 强制单文件 `<= 240` 行且全仓 `0 Emoji`。R2 新增渲染/声效能力必须横向拆分为同级窄模块（如 `src/render/sky.ts`、`src/render/architecture.ts`、`src/audio/foley.ts`），严禁把既有文件撑爆 240 行红线，且每次改完必须先跑 `npm run build` 再跑 `npm test && npm run verify`。

---

## 一、六维毒舌总评（当前水平 vs Top 3 差距）

| 评分维度 | 首版盲审估分 | 致命失分点（实机截图 + 代码铁证） | R2 冲刺目标 |
| :--- | :---: | :--- | :---: |
| **Overall** | **3.0 / 5.0** | 底层 0-1 BFS 求解器与双相耦合立意不错，但**产线脱节（`dist/` 与 `artifacts/` 停留在旧版未重编）**、全黑太空死底、惨白曝光糊片、开局自动剧透答案、终章 2 步逃课穿帮，直接从准精品跌回 Demo 半成品。 | **4.8 / 5.0** |
| **Graphics** | **2.4 / 5.0** | 7 张实机图全员 `#000000` 纯黑死底；步道是 `0.24` 厚的惨白发光多米诺薄片，毫无建筑体量；焊缝与日食光环全开了 `depthTest: false`，像廉价贴纸一样直接糊在镜像小人脸上和前景方尖碑正面上；星盘底座、拉杆转轮、哨兵红眼等 5 组模型动画名字写完根本没接线，全场僵死。 | **4.8 / 5.0** |
| **Gameplay** | **3.1 / 5.0** | 每次切关 `loadChapter()` 自动弹出 `chapter.hint` 把精确角度与操作顺序全剧透在左上角；`CH.08` 终章号称 3 次折叠，实测 2 次 `SHIFT` 直接逃课通关；`CH.01` 存在 `SW · 315°` 两步抄近道漏洞；拖拽视角无磁吸阻尼且偏离 44° 就提前切逻辑状态。 | **4.8 / 5.0** |
| **Audio** | **2.7 / 5.0** | 裸振荡器（`sine`/`triangle`/`sawtooth`）无滤波器、无主总线压缩器、无声像定位；背景音序用 `window.setInterval(..., 340)` 主线程抖动明显；`Q/E` 转星盘、对齐焊缝、点不可达格全部哑巴无反馈。 | **4.6 / 5.0** |
| **Innovation** | **3.7 / 5.0** | 「正交矩阵焊接 × 琥珀物质/青蓝光波双相折射」机制组合有辨识度，但 `CH.02–CH.04` 单线走廊状态空间不足百个（40～107 态），缺乏错视诱饵与视角取舍博弈。 | **4.8 / 5.0** |
| **Theme (`SHIFT`)** | **3.8 / 5.0** | 投影移轴 + 光谱移相切题，但直接把键盘裸 `Shift` 键印在首页与底栏主按钮上（`SPACE / RIGHT-CLICK / SHIFT`），在 Windows 下连按 5 次必弹系统粘滞键（`sethc.exe`）抢走浏览器焦点！ | **4.9 / 5.0** |

---

## 二、7 张实机截图逐张验尸报告

1. **`artifacts/01-title-diorama.png`**：左侧羊皮纸标题卡排版干净，但右侧三维区完全泡在 `#000000` 死黑虚空中；`CH.01` 石板反照率过高叠加低阈值泛光糊成惨白灯箱；底部控制说明公然诱导玩家按 `SHIFT` 键触发 Windows 粘滞键。
2. **`artifacts/02-ch1-perspective-gap.png`**：左上角卡片青色小字直接把解法 `Orbit to SE · 045° (E or drag), then press SPACE...` 怼在屏幕上；透视相机 `FOCAL_DIST = 16` 等效垂直视场角仅 `~32°`（长焦准正交），透视态与正交态近大远小反差极弱；悬浮薄片下方无任何拱券立柱。
3. **`artifacts/03-ch1-ortho-welded.png`**：全场最刺眼重灾区——9 块石板糊成一条毫无砖缝层次的惨白光带，信使小人瓷白头部彻底融进白地板里；`c1_s3 (0,0,0)` 与 `c1_e0 (-1,-2,-2)` 接缝处，前景块侧立面裙边直接越界遮盖后景块路面，上面再硬贴一块 `depthTest: false` 的米黄色扁平矩形膏药，毫无“金缮发光焊缝 + 齿轮咬合”质感。
4. **`artifacts/04-ch3-eclipse-occlusion.png`**：视觉叙事完全崩坏——左上角文字说“用前景方尖碑遮挡绯红哨兵”，画面里既看不见被截断的红光束，也看不见阴影走廊，反而因为 `overlays.ts:126` 给被遮挡的后景哨兵画了一个 `depthTest: false` 的黄色圆环，导致**后景光环穿透前景白色方尖碑浮在最表面**，前后空间关系完全颠倒！
5. **`artifacts/05-ch4-prism-amber-ortho.png`**：右上角棱镜八面体像一块死白石膏，无折射色散与切面高光；青蓝轨道是静止斜纹半透明塑料片；琥珀桥像两块橘色肥皂；栅栏门 `lattice_gate` 在可通行态仅把透明度降到 `0.28` 而不降下门栓，角色直接穿模硬闯实心栏杆。
6. **`artifacts/06-ch6-mirror-twin.png`**：极其低级的渲染穿帮——右下角银色镜像信使站在 `c6_t_m1 (2,0,1)` 上，旁边的 `weldPlate` 因 `depthTest: false` 且 `renderOrder = 12`，**直接横着糊在镜像小人的脖子与胸口正前方**！
7. **`artifacts/07-ch8-grand-astrolabe-finale.png`**：名不副实——文件名叫 `ch8-grand-astrolabe-finale`，结果整张图被 `backdrop-filter: blur(4px)` 的通关结算弹窗糊满，背后只能隐约看到纯黑底上一根孤零零的白柱子，根本没有展示第 8 章大星盘本体画面！

---

## 三、分级打回整改规格书（P0 / P1 / P2）

---

### 【P0 · 一票否决级阻断缺陷（不修直接出局）】

#### P0-1：构建产物脱节 + 穹顶远裁切全黑死底 + 反照率/泛光失控（对应重点维度 1）
- **定位**：
  - 构建产物脱节：`dist/assets/index-jUuMgdbW.js` 编译于 `19:13Z`，`artifacts/*.png` 截图于 `19:15Z`，而 `src/render/{stage,overlays,materials}.ts` 修改于 `19:20Z` 后未重编未重验。`dist/` 中仍运行着 `SphereGeometry(42)` 天空球，在 `FOCAL_DIST(16) + R(42) = 58 > FAR(44)` 下被远裁剪面 100% 削成 `#000000` 纯黑底！
  - 当前 `src/` 仍存隐患：`src/render/overlays.ts:10-52` 与 `src/render/stage.ts:192-195` 把天空改成了浅米色平面（`#f4ebda` → `#dec497`），不仅与浅色羊皮纸 HUD 卡、浅色石板撞色糊成“燕麦粥”，且星盘圆环写死在 2D 屏幕 UV 上，旋转视角时背景纹丝不动；同时 `src/render/materials.ts:28-40,197` 中石板高光斑点线性反照率仍达 `0.77`、信使瓷头 `#f7efe0` 高达 `0.93`，而 `stage.ts:84` 把 Bloom 阈值拉到 `1.02` 又导致 `weldPlate`（线性最大通道 `0.91 < 1.02`）完全不发光！
- **R2 执行规格**：
  1. **反照率硬封顶（Linear Albedo `<= 0.68`，即 sRGB 单通道 `<= 214 / #d6d6d6`）**：
     - `src/render/materials.ts`：`limestoneTexture()` 基底改为温润砂岩暖灰棕 `#baa382`（线性 `[0.49, 0.37, 0.23]`），亮部颗粒封顶 `rgba(212, 194, 166, 0.22)`，内描边封顶 `rgba(208, 190, 160, 0.45)`，暗部砖缝加深至 `rgba(78, 56, 32, 0.78)` 并增加清晰的十字错缝石材切线与法线/凹凸感（`bumpMap` 复用同源灰度 Canvas，`bumpScale = 0.018`）；信使瓷头 `porcelain` 压至 `#d4cab8`（sRGB `0.83` → 线性 `0.66`，`roughness = 0.42`）。
  2. **曝光、环境光与 `UnrealBloomPass` 精准标定**：
     - `src/render/stage.ts`：`toneMappingExposure = 0.94`；`environmentIntensity = 0.34`；`HemisphereLight('#fff0d4', '#3b3552', 0.62)`；`DirectionalLight('#ffdfad', 1.65)`。
     - `UnrealBloomPass` 参数锁定为 **`strength = 0.28, radius = 0.32, threshold = 0.98`**（满足 `threshold >= 0.96`）。所有非自发光材质峰值线性亮度严格控制在 `< 0.82`（零泛光污染）；所有需要发光的光学部件（金缮焊缝、棱镜核心、信使核心、青蓝波纹导轨、哨兵红眼与激光）使用 HDR 自发光（`emissiveIntensity` 使线性亮度落在 `1.35 ~ 2.20`），只让魔法能量与金缮焊缝产生克制锐利的星芒光晕。
  3. **暮色云海 × 精密星图渐变穹顶（抽离至 `src/render/sky.ts`）**：
     - 保留 `gl_Position = vec4(position.xy, 0.9999, 1.0)` 全屏裁剪空间四边形（免疫正交/透视远近裁剪），传入 `uTheta`、`uPhi`、`uOrthoBlend`、`uSpecMix`、`uTime` 五个 uniform。
     - 色彩层次（彻底告别死黑与惨白燕麦粥）：
       - **琥珀透视态（黄昏天文台）**：天顶深暮靛蓝 `#182238` → 中景紫檀暮霭 `#3e334e` → 地平线暖金余晖 `#b87b52` → 下方深邃云海托底 `#231d30`，使暖砂岩石板（`#baa382`）与浅色羊皮纸 HUD 均拥有极佳明度反差。
       - **青蓝正交态（星盘蓝图）**：随 `uSpecMix` 与 `uOrthoBlend` 平滑过渡为天顶深海星夜 `#0f2236` → 中景青金石 `#1c425c` → 地平线冷青微光 `#4c8fa6`。
     - 动态视差细节：用相机方向重构球面视线向量，绘制随 `uTheta/uPhi` 真实视差旋转的黄道经纬刻度环、星宿连线微光星点，以及地平线下方缓慢流动的双层程序化暮色云海（FBM 柔和层云）；`uOrthoBlend -> 1` 时浮现精密测绘十字游标分度线。

#### P0-2：消除 `depthTest: false` 贴纸穿帮，重做建筑立体拱券与金缮齿轮焊缝（对应重点维度 1）
- **定位**：
  - `src/render/materials.ts:176-196`：`weldPlate`、`weldRim`、`hintLine` 全部开启 `depthTest: false`！导致 `06-ch6-mirror-twin.png` 中焊缝直接画在镜像信使胸口/脸上，`04-ch3-eclipse-occlusion.png` 中后景哨兵光环穿透前景方尖碑画在表面！
  - `src/render/meshes.ts:5-8, 66-105`：所有普通地块仅 `0.24` 薄片 + `0.14` 底座，毫无建筑立柱与拱券雕塑感；且在 `03-ch1-ortho-welded.png` 中前景块侧壁越界遮挡后景块顶面。
  - `src/render/overlays.ts:123-146`：哨兵被遮挡时直接 `continue` 删光激光，玩家完全看不出“方尖碑挡住了激光”。
- **R2 执行规格**：
  1. **严禁对场景三维几何使用 `depthTest: false`**：
     - `weldPlate`、`weldRim`、`hintLine` 全部改为 **`depthTest: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2`**。
     - 焊缝空间锚点修正（`src/render/overlays.ts`）：对每条焊接边 `(fromPos, toPos)`，沿当前视线向量 `ray = SIGHTLINE_RAYS[sightline]` 点积比较 `dot(fromPos, ray)` 与 `dot(toPos, ray)`，将金缮焊缝生成在**更靠近镜头的前景块接缝侧**（高度 `y + 0.008`），这样既不会被后景块遮挡，又会被站在上面的信使/镜像双子按真实 Z 深度自然遮挡，同时自然掩盖前景边缘倒角过渡。
  2. **金缮（Kintsugi）发光焊缝 + 微型黄铜咬合棘爪**：
     - 焊接激活态（`isOrtho = true`）：不再画单调色块，改为三层结构——底层暗青铜燕尾槽底座（`darkBronze`）+ 中央不规则折线金缮流光裂纹（`MeshStandardMaterial`，`emissive: '#ffaa2b', emissiveIntensity: 1.85`，受 `uTime` 呼吸脉动，锁定瞬间由 `2.8` 衰减至 `1.7`）+ 接缝两侧对称咬合的微型黄铜齿轮卡扣（切换 `SHIFT` 时由张开旋转 `45°` 咔哒锁死到位）。
  3. **哨兵日食遮挡光路可视化（`src/render/overlays.ts:123-146`）**：
     - 当 `eclipsed.has(em.id)` 为真时，**保留从 `em.pos` 射向遮挡方尖碑背面的半截激光束**（在方尖碑受光面生成炽热红光撞击点光斑，且全部开启正常 `depthTest: true`），并在原 `beamTiles` 地面绘制幽蓝安全的“本影庇护投影纹”，让玩家一眼看懂“红眼激光被前景石碑截断，投下安全阴影走廊”！
  4. **建筑立柱、拱券与倒角雕塑化（抽离至 `src/render/architecture.ts`）**：
     - 普通石板顶面加微倒角阶梯压顶，四侧立面雕刻内凹拱券壁龛（Recessed Arch Spandrel）与黄铜铆钉角花，厚度由单薄 `0.38` 增至阶梯收分拱托 `0.62`；
     - **拓扑安全立柱生成规则**（防止立柱误挡后景焊接视线）：在 `loadChapter` 构建网格时，对 `start`、`goal`、`lever`、`prism`、`pillar` 及悬空端点地块，向下延伸八角石质承重柱/飞扶壁底座至托盘平面，但自动跳过任何会穿过 4 个星盘方向有效焊接后景块视线通道 `(pos - m * ray)` 的格子，兼顾《纪念碑谷》建筑雕塑厚重感与正交拼合零遮挡。

#### P0-3：根除 Windows 5× `Shift` 粘滞键弹窗陷阱（对应重点维度 3）
- **定位**：
  - `src/ui/input.ts:38-41` 监听了 `e.key === 'Shift'`，且 `index.html:31, 75` 大字引导玩家按 `SHIFT`！在 Windows 系统下，网页端 `e.preventDefault()` **无法拦截操作系统内核统计连续 5 次 `Shift` 敲击**，玩家玩到第 2～3 关必弹系统级“是否启用粘滞键”弹窗并伴随刺耳蜂鸣、丢失全屏焦点！
- **R2 执行规格**：
  1. **UI 文案全面去裸 `Shift` 键引导**：`index.html:31, 75` 改为 `SPACE / RIGHT-CLICK`（或 `SPACE / RIGHT-CLICK / X`），严禁在任何按钮、提示文案上诱导玩家敲击物理 `Shift` 键。
  2. **输入层防粘滞键保护（`src/ui/input.ts`）**：主快捷键绑定 `Space`、`KeyX` 与画布右键 `contextmenu`。若检测到玩家主动按下 `e.key === 'Shift'`：第一次仍兼容响应但立即弹出非剧透操作提示 `"Tip: Use SPACE or Right-Click to Shift smoothly (avoids Windows Sticky Keys)."`，并从连续第 3 次裸 `Shift` 起不再累积诱导连按（引导切回 `Space`/右键），100% 免疫 Windows 5× `Shift` 坑。

#### P0-4：砍掉开局自动全剧透 Toast，修复 `CH.08` 两步逃课与 `CH.01` 抄近道漏洞（对应重点维度 2）
- **定位**：
  - **自动剧透**：`src/main.ts:51, 77` 在每次进入关卡时直接调用 `hud.toast(chapter.hint)`，把 `chaptersA.ts` / `chaptersB.ts` 里的完整通关攻略（含精确角度与操作顺序）直接印在左上角！
  - **`CH.08` 终章严重逃课（`src/core/chaptersB.ts:97-135`）**：预设 `parShifts: [3, 5]` 且文案写明需折叠 `SW · 315°`、`SE · 045°`、`NE · 135°` 三个视界，但实测 0-1 BFS 最优解 **`minShifts = 2`**：玩家摇动拉杆 2 次后走到 `(2,0,2)`，在 `NE · 135°` 单次 `SHIFT` 即可跨到 `c8_m_pad (4,2,1)`（直接跳过 `SE · 045°` 与 `c8_m0`），踩棱镜翻转极性后**无需解除正交锁**直接沿同一 `NE · 135°` 跨上 `c8_u1 (8,4,-1)` 通关！此外 `c8_m1 (5,2,2)` 的 `lattice_gate` 走廊沿 X 轴延伸，而 `meshes.ts:156` 栅栏门写死沿 X 轴排布，导致 `CH.08` 的栅栏门顺着路中线侧立，方向装反了 `90°`！
  - **`CH.01` 抄近道漏洞（`src/core/chaptersA.ts:31`）**：装饰翼块 `c1_wing (2, -2, -3)` 与 `c1_s3 (0, 0, 0)` 在 `SW · 315°` 下恰好共线焊接，玩家无需对齐主断桥（`SE · 045°`）即可两步直达终点。
  - **测试门禁漏检（`tests/runTests.ts:35-38`）**：只断言了 `sol.minShifts <= ch.parShifts[0]`，没断言相等，放过了 `2 < 3` 的逃课解！
- **R2 执行规格**：
  1. **移除自动剧透，改为按需分级提示**：删除 `main.ts:51, 77` 的自动 `hud.toast(chapter.hint)`（仅 `CH.01` 首次进入保留一句无剧透操作引导 `"Drag or press Q / E to align the severed causeway, then press SPACE."`）；在右上角 `.tool-row` 增加 `HINT [H]` 按钮，玩家主动点击或按 `H` 才显示当前章方向线索。
  2. **封堵 `CH.01` 旁路**：将 `c1_wing` 移至 `(2, -2, -1)` 或移除，确保 `CH.01` 唯一解锁定在 `SE · 045°` 主断桥对齐（`minShifts === 1`）。
  3. **重构 `CH.08` 终章拓扑与栅栏朝向**：调整 `c8_m_pad` / 中层平台与上层 `c8_u0..c8_goal` 坐标，使「转盘→青蓝中层」必须走 `SE · 045°`，而「棱镜折射后→琥珀终章祭坛」必须释放回透视再切 `NE · 135°`（消除同一 `NE · 135°` 视角一锅端逃课）；为 `TileDef` 增加可选 `facing?: 'x' | 'z'`（或按相邻地块自动推断走廊轴向），修正 `CH.08` `c8_m1` 栅栏门旋转 `90°` 横跨通道。
  4. **收紧 `tests/runTests.ts` 门禁**：将第 36 行升级为严格断言 **`assert.equal(sol.minShifts, ch.parShifts[0])`**，保证全部 8 章最优 Shift 数与 S 级标准杆 100% 严丝合缝，不存在任何意外逃课捷径！

---

### 【P1 · 核心体验与冲奖质感缺陷（决定能否进全球 Top 3）】

#### P1-1：透视 ↔ 正交希区柯克推拉变焦（Dolly Zoom）与自由拖拽磁吸预览（对应重点维度 2）
- **定位**：
  - `src/render/camera.ts:6, 30, 151-181`：`PerspectiveCamera(42)` 的 `42°` 完全是死代码，每帧被 `FOCAL_DIST = 16, halfH >= 4.6` 覆盖为 `~32°` 窄视场角，导致透视与正交视觉差异微弱；且 `camera.position` 固定在 `16` 不动，仅做指数衰减矩阵插值，缺乏物理推镜压缩感与机械卡位感。
  - `src/render/camera.ts:71-96` 与 `src/render/overlays.ts:86`：拖拽仅偏过 `45°` 中线就立刻把 `state.sightline` 切到下一象限，导致镜头还在 `80°` 歪斜位置时地面就已经亮起对齐提示；而真正靠近 `45°/135°/225°/315°` 时既无角速度阻尼磁吸，也无虚影连接预览。
- **R2 执行规格**：
  1. **真希区柯克推拉变焦（Vertigo Dolly Zoom）+ 机械棘轮锁定曲线**：
     - 透视态基准焦距拉近至 `FOCAL_DIST_PERSP = 9.6`（等效 `FOV ≈ 50°~54°`，`NEAR = 1.0, FAR = 180`），增强三维纵深近大远小张力；
     - 切换 `SHIFT` 时采用带微回弹卡位的三阶缓动曲线（时长 `360ms`，末端带 `1.5%` 机械止动回弹），同步沿视线轴推远 `camera.position`（由 `9.6` 推至远距准平行光位，同时保持焦平面 `halfH` 恒定并与正交投影矩阵在 `s -> 1` 无缝闭合），让背景星盘与材质菲涅尔高光随推拉镜头产生震撼的空间折叠感！
  2. **磁吸阻尼手感 + 光学虚影焊接预览（Ghost Alignment Preview）**：
     - 在 `camera.ts` 拖拽 `pointermove` 中，当 `|shortestAngleDelta(rawTheta, SIGHTLINE_THETA[s])| < 0.24`（约 `13.8°` 捕获区）时，施加平滑磁吸非线性映射（阻尼系数 `0.38`），跨入捕获区瞬间触发一次轻脆星盘棘轮声 `audio.orbitTick(aligned)`；松手容差扩至 `±16°` 自动吸附归位。
     - **对齐预览与容差严格跟真实镜头角 `rig.theta` 挂钩**：仅当 `|rig.theta - SIGHTLINE_THETA[s]| < 0.26`（`~15°`）时，才在三维场景中渲染渐显的**半透明金色虚影预览桥（Ghost Seam + 连接前后两断口的三维金色虚线光束，透明度随角度误差 `1 - err / 0.26` 线性增强）**，未进入 `15°` 捕获区绝不提前亮起 `align-dot.ready`，彻底消灭“差 1 度抓狂焊不上”或“歪着 35 度假亮灯”的割裂感！
     - 在 `isOrtho = true` 锁死态下拖拽超过 `18px` 时，平滑触发解锁回透视并跟随鼠标旋转（若脚下是相位桥无法解锁，则镜头产生 `±2.5°` 弹性受阻回弹震动并伴随低沉铜锁提示音）。

#### P1-2：信使跨维焊接行走穿模与倒转朝向修复 + 机关动态全接线（对应重点维度 3）
- **定位**：
  - **跨桥穿模与转身BUG（`src/render/stage.ts:150-164, 221-227`）**：角色跨正交焊缝（如 `(0,0,0)` → `(-1,-2,-2)`）时直接在三维坐标线性插值，导致半截身体扎进前景石板内部穿模，且 `Math.atan2(-1, -2)` 让角色**边往前走边猛地倒转 153° 背对镜头**！同时 `twin` 传了 `rotate = false` 永远不转身，`walkTimer = 0.11` 过快像瞬移跳格。
  - **5 处机关动画死代码（`src/render/meshes.ts:21,26,149,175,184`）**：`spinSlow`、`armillary`、`leverWheel`、`platePad`、`eyeOrb` 命名后在 `stage.ts` 中从未驱动！拉拉杆轮子不转、踩双子踏板不下沉、大星盘外环僵死、栅栏门不升降！
- **R2 执行规格**：
  1. **视平面连续跨桥运动（Screen-Space Seamless Bridge Traversal）**：
     - `tryStep` 返回的 `ActionOutcome` 携带实际步进方向 `dir: [dx, dz]` 与 `weldEdge?: WeldEdge`；信使与镜像双子统一按视觉步进方向 `atan2(dx, dz)`（双子为 `atan2(-dx, dz)`）平滑插值转向，并叠加行进前倾角（`~7°`）与发条钟摆微晃。
     - 单步时长调至 `0.20s`（连走队列 `walkTimer = 0.19s`）：若为跨焊缝步（`weldedStep = true`），前半程与后半程均沿**前景等效平面轨迹**顺滑滚动推进（保持前景 Z 深度不穿模），在跨过金缮焊缝瞬间绽放一圈金色星尘涟漪并在落脚帧无感切换至目标块真实三维坐标 `toPos`！
  2. **接通全部场景钟表动态**：
     - `stage.ts` 每帧驱动星盘底座 `spinSlow` 与 `armillary` 缓慢进动，并在 `isOrtho` 时平稳锁入刻度槽；
     - 摇动拉杆时 `leverWheel` 旋转 `+90°`；双子踩上 `twin_plate` 时 `platePad` 下压 `0.035` 并点亮青银共鸣光环；哨兵 `eyeOrb` 持续凝视呼吸旋转；`lattice_gate` 在青蓝波态（`specMix -> 1`）时栅栏柱向下缩入石槽（`scale.y` / `position.y` 下沉），彻底告别穿模过栏杆！

#### P1-3：光谱折射材质升级与双声部钟表声景重铸（对应重点维度 3）
- **定位**：
  - `src/render/materials.ts:125-161`：棱镜、青蓝导轨、琥珀桥仅调 `opacity`，无折射/纹理流动/粒子爆发。
  - `src/audio/synth.ts`：`setInterval(..., 340)` 节拍抖动；裸振荡器刺耳干瘪；缺转盘棘轮声、对齐共鸣音与总线限幅保护。
- **R2 执行规格**：
  1. **光谱折射视觉表现**：
     - `prism` 材质启用 `ior: 2.1, iridescence: 0.85, iridescenceIOR: 1.4, clearcoat: 1` 并内嵌反向旋转发光晶核；`cyanWaveTexture` 在 `stepFrame` 中按 `map.offset.x/y` 持续流动能量波纹；
     - 相位切换（`Amber ↔ Cyan`）与棱镜折射瞬间，场景星尘粒子（扩充至 140 颗双色粒子）同步切换色温并产生径向漩涡脉冲。
  2. **WebAudio 高精度双总线声景 + 机械拟音（`src/audio/synth.ts`）**：
     - 主输出挂载 `DynamicsCompressorNode`（`threshold: -10dB, ratio: 4`）防爆音；
     - 将 `setInterval(340)` 升级为 `25ms` WebAudio 提前量精确调度器（`nextNoteTime += 0.34`）；
     - **双声部滤波交叉淡入**：`amberBus` 串接暖色低通滤波器（`BiquadFilterNode` `lowpass`，木琴/钢片琴温润泛音 + 轻柔擒纵器秒针 `tick-tock`），`cyanBus` 串接晶莹带通/高通泛音垫（玻璃竖琴五度和声）；切换 `SHIFT` 时不仅交叉淡入增益，更同步扫频滤波器截止频率（`680Hz ↔ 3600Hz`），让“物质凝实 ↔ 光波舒展”一耳朵抓人！
     - 补齐 3 类关键交互拟音：① `orbitTick(hasWeld)`（黄铜齿轮咔哒声 + 若对齐可焊视界则叠加清脆泛音铃）；② `weldLock(weldCount)`（金属卡扣咬合瞬态 + 和弦共鸣）；③ 点击不可达地块时的轻柔木石叩击反馈。

---

### 【P2 · 谜题巧思进阶与自动化视觉验收门禁】

#### P2-1：提升 `CH.02–CH.04` 空间错视欺骗性与终章仪式感（对应重点维度 2）
- **定位**：`CH.02`（63 态）、`CH.03`（56 态）均为无分岔单线走廊，靠盲按 `Q/E + Space` 试错即可过关，缺少“看似能焊实则被遮挡 / 焊了 A 却暴露给哨兵 B”的顿悟反转。
- **R2 执行规格**：
  - 在保持 8 章核心教学节奏不变的前提下，为 `CH.02`、`CH.03`、`CH.07` 各增补 1 处错视诱饵支路或视线博弈（例如 `CH.03` 增加一处“在 `SE · 045°` 能直接焊向终点，但此时方尖碑移开导致哨兵封锁必经格，迫使玩家先在 `SW · 315°` 借影渡桥再切 `SE · 045°` 登顶”的双重空间推理），并确保 `solveChapter` 严格证明 `minShifts === parShifts[0]`。

#### P2-2：升级 `scripts/verify.ts` 防退化像素级门禁与第 8 章实机大图
- **定位**：`scripts/verify.ts` 未校验画面黑底与过曝，且第 7 张图被结算弹窗糊成毛玻璃，完全看不见第 8 章关卡本体。
- **R2 执行规格**：
  1. `package.json` 中 `"verify": "npm run build && tsx scripts/verify.ts"`，根绝旧 `dist/` 混过验收！
  2. 在 `scripts/verify.ts` 中新增 **WebGL 像素采样硬断言**：在 `02`、`03`、`04` 截图前读取画面四角背景像素与石板中心像素——断言背景四角平均亮度 `L > 18 && L < 175`（严禁 `#000000` 纯黑死底或惨白背景），断言石板顶面非自发光区域 `max(R,G,B) <= 232`（严禁 `255` 惨白过曝死斑），断言截图时 `#hud-toast` 不含剧透攻略角度文本！
  3. 修正 `07-ch8-grand-astrolabe-finale.png` 拍摄时机：先在 `CH.08` 实机推进到宏大星盘核心折返点（无弹窗遮挡！）拍摄清晰完整的第 8 章大星盘实机全景，或在结算弹窗关闭后（`RETURN TO DIORAMA`）定格展示点亮后的第 8 章全景星盘（可将通关勋章总览单独存为 `08-expedition-seals-modal.png`）。

---

## 四、R2 交付验收清单（供主控最终核验）

- [ ] `npm test` 全绿：8 章 `minShifts === parShifts[0]` 严格相等（`CH.08` 必须实打实需要 3 次 `SHIFT`，`CH.01` 唯一 `SE · 045°` 解），全仓 `.ts` 单文件 `<= 240` 行，`0 Emoji`。
- [ ] `npm run verify` 全绿（自动重编 `dist/`）：像素断言确认无 `#000000` 黑底、无石板 `>232` 过曝死白、无开局剧透 Toast；7～8 张 1080p 截图经多模态肉眼复查确认暮色星图穹顶、砂岩拱券立柱、金缮齿轮焊缝、日食截断光束与第 8 章无遮挡全景全部清晰立住。
- [ ] Windows 粘滞键零风险：全界面无引导敲击裸 `Shift` 键文案，主推 `SPACE / RIGHT-CLICK`。
