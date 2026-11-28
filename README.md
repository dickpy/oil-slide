[![License: MIT](https://img.shields.io/badge/license-MIT-60675f?style=flat-square)](LICENSE) ![Version](https://img.shields.io/badge/version-0.10.0-3A83EF?style=flat-square) [![Oil Slide](https://img.shields.io/badge/Oil%20Slide-slide.oiloil.org-292e2b?style=flat-square)](https://slide.oiloil.org/?utm_source=github&utm_medium=readme)

**Oil Slide** 是给 AI Agent 用的演示文稿 Skill。它先像设计师一样画出整套 16:9 设计稿，你确认方向后，再把每一页还原成能直接改字的网页幻灯片，需要时导出原生 `.pptx`。

```bash
npx skills add oil-oil/oil-slide
```

**适用于：** Claude Code、Codex、Cursor、Antigravity、OpenCode、DeepSeek Harness（[dsh 插件](dsh-plugin/README.md)），以及任何支持 `SKILL.md` 的 Agent。

<p align="center">
  <img src="./docs/assets/hero.webp" width="100%" alt="Oil Slide：先画好整套设计稿，再变成能改字的幻灯片。右侧是三套示例的封面：Oil Studio 发布会、Oil UI 开发者分享、Oil Book 课程介绍">
</p>

<p align="center">
  <img src="./docs/assets/showcase.webp" width="100%" alt="三套示例：Oil Studio 新版本发布会（银盐黑白里的陶土小人），Oil Book 直播课程介绍（小黄书小人走完课程），Oil UI 开发者大会分享（画廊纸面上的贝雷帽小人与莫奈睡莲）">
</p>

上面每一页都是还原后的网页幻灯片截图，文字都能直接改。

<p align="center">
  <img src="./docs/assets/showcase-deepseek-anime.webp" width="100%" alt="DeepSeek 开源推理模型解读（8 页全套）：原创日系赛璐璐吉祥物角色 + 清爽冷白信息版面，品牌蓝作为唯一强调色，每页角色换不同动作与体量">
</p>

DeepSeek 开源推理模型解读（8 页）：原创日系赛璐璐角色配清爽浅色信息版，品牌蓝作唯一强调色，角色在每页换不同动作与大小。

## 安装

在终端运行：

```bash
npx skills add oil-oil/oil-slide
```

或者把这句话发给能安装 Skill 的 Agent：

```text
帮我安装这个 Skill：运行 npx skills add oil-oil/oil-slide
```

**DeepSeek Harness 插件**

安装后重启 Harness，就能在右侧的 Oil Slide 面板查看设计稿、预览幻灯片和导出 PPTX。如果你用的是其他 profile，把 `web` 换成对应名称。

```bash
dsh plugin --profile web add "github:oil-oil/oil-slide#path:/dsh-plugin"
```

Oil Slide 网页工作台将在后续上线。

## 怎么用

告诉 Agent 主题、场合和大概页数就行。需求比较宽泛时，它会先问两三个问题，给你看大纲和三个画风方向，你挑一个再开始：

- 「下周给全公司讲新上线的家庭共享相册，做 6 页内部发布会 PPT。」
- 「帮我做一份《人类简史》读书分享，午休讲 20 分钟，8 页。」
- 「初二物理《浮力》课件，10 页，要有实验示意，学生看得懂就行。」
- 「这是我们的 logo 和官网截图，帮我做新品发布会 PPT，风格要贴着品牌。」

有品牌资料、真实照片或旧 PPT，直接一起发过去。默认做成静态幻灯片；想要转场和入场动画时直接说。

## 它怎样设计

1. **先认清主题再画。** 讲到有名字的人、品牌或产品时，先查资料、找真实图片和 logo；有品牌时，画风迁就品牌色，logo 用真实文件，不重画。
2. **画风是一个有名字的流派，不是「扁平插画」。** 每套从 UPA 现代主义卡通、颗粒剪影插画、编辑插画式夸张肖像、蓝晒、银盐黑白、双色调网点摄影等流派里选一个，写清它的标志特征和一种真实质感，压掉 AI 味的光滑渐变。
3. **每页画一个正在发生的场景。** 主角在做一件和这一页有关的事：剪掉一段时间线、沿着桌面走完四个学习阶段、对着一幅莫奈学画。只有一个符号或一排图标的页面会被重画。
4. **整套从同一张母图派生。** 封面定稿后就是母图，后面每页都以它为参考，保留同一个世界、同一个角色和画法，只换镜头：全景、细节特写、俯视、角色的一个动作、夜景。
5. **还原成真正能改的幻灯片。** 按设计稿量出配色和坐标，标题、正文、数字、图表都变成真文字；角色和物件用图生图重画成干净的透明素材，不从设计稿上裁。

<p align="center">
  <img src="./docs/assets/pipeline.webp" width="100%" alt="同一页的三个阶段：生图模型画出的设计稿、每个字都能改的网页幻灯片、在 Keynote 里继续编辑的原生 PPTX">
</p>

完整规则见 [`oil-slide/SKILL.md`](oil-slide/SKILL.md)，画风怎么选见 [`references/art-directions.md`](oil-slide/references/art-directions.md)。

## 生图与积分

Agent 自带生图工具时直接用它，不需要登录。没有的话，用随附的生图工具（需要 Node.js 22+），登录 Oil Slide 账号：

```bash
node oil-slide/scripts/oiloil-image.mjs login     # 登录
node oil-slide/scripts/oiloil-image.mjs balance   # 查看余额
```

生图消耗 Oil Slide 积分，新账号送 100 积分。[查看余额或充值](https://slide.oiloil.org/credits?utm_source=github&utm_medium=readme)

## 需要什么环境

在 Agent 里出设计稿不需要额外安装。还原网页和导出 PPTX 时，本地脚本需要：

| 环境 | 用途 |
| --- | --- |
| Python 3.10+、`Pillow`、`python-pptx` | 图片处理、量测坐标、生成 `.pptx` |
| `Playwright` + Chromium | 渲染网页幻灯片做核对，把网页编译成 PPTX |
| Node.js 22+ | 只在使用随附生图工具时需要 |
| LibreOffice 或 macOS Keynote + `pdftoppm` | 只在需要逐页核对 PPTX 效果时需要 |

```bash
pip install python-pptx pillow playwright
playwright install chromium
```

## 仓库结构

| 目录 | 说明 |
| --- | --- |
| [`oil-slide/`](oil-slide/README.md) | Skill 本体：`SKILL.md`、`references/` 和本地脚本 |
| [`dsh-plugin/`](dsh-plugin/README.md) | DeepSeek Harness 插件 `dsh-oil-slide`，直接复用 `oil-slide/` |
| `tests/` | Skill 脚本的自动化测试 |
| `docs/assets/` | README 用图 |

## 开发与校验

```bash
python3 -m unittest discover -s tests -p "test_*.py"
pnpm --dir dsh-plugin run sync:assets && pnpm --dir dsh-plugin run check
```

## License

[MIT](LICENSE)
