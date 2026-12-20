通用公式（先锁死一致性）

> **主体与动作/状态 + 视角与构图 + 美术风格与材质 + 光照与背景 + 引擎/导出约束**

-
- **必加稳定词**：`consistent art style, clean silhouette, no text, no watermark`
-
- **抠图/背景词**：2D 道具/角色优先用 `solid white background` 或 `flat neutral background`；避免直接写 `transparent`（很多生图模型会把棋盘格画出来）。

分品类直接可用提示词

1. 角色与三视图（方便绑定/做动画）

-
- **角色设定表（Sheet）**：`2D game character sheet, [职业/外观，如 desert ranger with tattered cloak], front view, side view, back view, neutral A-pose, consistent proportions, cel-shaded anime RPG style, clean lineart, solid light gray background, no text`
-
- **动作帧（Sprite Sheet）**：`2D pixel art sprite sheet, 32x32, [角色描述], idle, run cycle, attack frames arranged in a grid, crisp pixels, no anti-aliasing, dark background` [[1](https://www.bilibili.com/video/BV1cX4y1U7M5/), [2](https://www.cnblogs.com/shuihx/articles/19853326), [3](https://mj.bandeyu.com/doc/1/), [4](https://github.com/PlevanTem/awesome-game-prompt)]
- 武器、道具与图标（背包/商店）

-
- **图标集**：`set of 9 fantasy RPG item icons, [剑/盾/药水/卷轴], centered, skeuomorphic painted style, subtle rim light, dark slate rounded frame, uniform lighting, clean edges, no text`
-
- **单件装备**：`game asset concept, ornate medieval greatsword with glowing runic core, PBR material hints, brushed steel and worn leather, studio rim lighting, isolated on neutral background` [[1](https://www.bilibili.com/video/BV1cZ4y1n7T2/), [2](https://prompts.pixpix.com/c/game), [3](https://github.com/PlevanTem/awesome-game-prompt)]
- 场景、瓦片与建筑（2D / 等距 / 3D 参考）

-
- **横版视差背景**：`2D side-scroller background layer, ancient Japanese village at dusk, layered mountains, torii gate silhouettes, drifting mist, atmospheric perspective, seamless horizontal tiling, painterly style`
-
- **等距建筑（ISO）**：`isometric 3D game building asset, cozy alchemy shop with wooden beams and potted herbs, soft global illumination, stylized low-poly PBR look, clean orthographic angle, plain background` [[1](https://github.com/PlevanTem/awesome-game-prompt), [2](https://www.cnblogs.com/shuihx/articles/19853326)]
- UI 与 HUD 组件

-
- **面板与按钮**：`game UI kit elements, fantasy inventory panel, ornate stone border, parchment inner card, glowing gold confirm button, hp/mp bar frames, clean vector-like polish, isolated on dark background` [[1](https://github.com/PlevanTem/awesome-game-prompt)]
- 3D 建模 / 代码生成素材（适合 Blender / Three.js 路线）

-
- **白模/灰模参考**：`neutral clay render reference of [建筑/载具], clear structural joints, readable silhouette, soft studio lighting, no textures`
-
- **程序化/代码向约束**：在提示词里明确**比例尺、面数/性能目标、贴图通道（Albedo/Normal/Roughness）和验收标准**，比只写“超逼真”更容易出可用结果





避坑与提效小贴士

1.
2. **先定 Style Bible（风格圣经）**：挑 1–2 张满意的定调图，后面做图标、建筑、角色都附带同一组风格词或参考图，别每轮都换形容词。
3.
4. **拆解再生成**：复杂场景先出概念图，再拆成「前景遮挡 / 中景建筑 / 远景天空 / 道具图标」，后期合成和碰撞体积会干净很多。
5.
6. **写清交付格式**：如果是给编码/建模 Agent 用，补一句「输出目录结构、缩放基准和自检方式」。
