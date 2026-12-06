<p align="center">
  <img src="docs/assets/hero.webp" width="100%" alt="Oil Slide 封面，展示 Oil Studio 发布会、Oil UI 开发者分享和 Oil Book 课程三套作品">
</p>

**Oil Slide 是给 AI Agent 用的演示文稿 Skill。** 先看大纲，再从同一页的 1–3 张设计稿里选定风格。整套完成后可以直接下载纯图 PPTX，需要改字、调版式时再生成可编辑版。

[安装](#安装) · [怎么用](#怎么用) · [接入自己的生图渠道](#接入自己的生图渠道) · [MIT 许可证](LICENSE)

<p align="center">
  <img src="docs/assets/showcase.webp" width="100%" alt="Oil Slide 横版案例，包含银盐黑白发布会、黄色课程插画和纸面画廊风格的开发者分享">
</p>

*来自上游 Oil Slide 的三套作品。银盐黑白的产品发布会、用小黄书角色串起的直播课程，以及画廊纸面风格的开发者分享。*

## 怎么用

把主题、受众和大概页数发给 Agent。有品牌资料、真实照片或旧 PPT，也可以一起给它。

> 做一份 8 页的制造业 AI 项目汇报，给公司管理层看。先列大纲，重点讲哪些场景已上线、收益怎么衡量。大纲定下来后，用一页有图有字的内容出两套设计，让我挑一个再继续。

1. **先定讲什么。** 在「大纲」左栏选页，右边直接编辑标题、核心结论和内容要点。可以增删、拖动排序，再指定样稿页和设计稿数量。在「PPT 素材库」上传企业 Logo，选定角落、大小，以及用于全部页、封面或内页。产品图、场景图和参考 PPTX 可以一起保存，下次汇报直接选用。纯图版按设定位置合成 Logo，可编辑版保留独立 Logo 图片。确认后，再用指定的一页试 1–3 套风格。
2. **从实际设计图里选。** 同一页最多出三张。点「并排对比」查看差异。可以采用喜欢的设计，或点「修改这稿」反复提意见、对比历史稿，也可以换一组。选中的图会原样放进对应页，其余页拿它作图片参考。
3. **先看整套图片成稿。** 在「成稿」直接翻页或放大预览，点击「修改整页」可反复调整整页。只想改一个标题或一处配图时，点「圈选修改」，拖框、写意见，对比原版后再决定是否采用。改样稿页时可选择是否同步整套风格，历史成稿仍可下载。满意后直接下载纯图版 `deck-images.pptx`。
4. **需要继续编辑时，再转一次。** 生成独立的 `deck-editable.pptx`，可继续修改原生文字、基础图形和适合的表格。在「可编辑版」拖动分隔线，对照原图和可编辑渲染。点「编辑本页」进入对象画布，双击改字、修改表格单元格、拖动或缩放对象，也能替换图片和企业 Logo。点「保存修改」直接写回项目的可编辑 PPTX，随后可在侧栏对照渲染并下载。再次改稿后，选择「只更新这一页」或「更新全部变更页」，沿用工作区可编辑文件中其他页的原生对象。照片和复杂插画可保留为独立图片。[分阶段工作流](oil-slide/references/staged-pptx.md)

## 安装

**Codex、Claude Code、Cursor 或其他支持 `SKILL.md` 的 Agent**

```bash
npx skills add dickpy/oil-slide --skill oil-slide
```

**DeepSeek Harness 插件**

从 `0.2.7` 开始，DSH 插件通过 npm 分发。桌面端在 **插件 → 安装插件** 输入包名 `@dickpy/dsh-oil-slide`。安装后，在「插件 → 已安装」里查看和更新版本。打开一个会话，展开右侧栏，从「＋」菜单选择 **Oil Slide**。也可以添加 [Oil Slide 版本索引](https://raw.githubusercontent.com/dickpy/oil-slide/main/dsh-market.json)，从「发现」安装和更新。

Web / CLI 安装或更新：

```bash
dsh plugin --profile web add @dickpy/dsh-oil-slide
```

**从旧 Git 版迁移**：确认 npm 包可以安装后，在原来的 DSH profile 中关闭旧的 `dsh-oil-slide`、安装 `@dickpy/dsh-oil-slide`，再卸载旧包。生图渠道和品牌资料保存在本机，幻灯片和导出文件保存在项目工作区，迁移后可继续使用。桌面端按提示重新启动。Web / CLI 用户把命令中的 `web` 换成当前 profile。

在首个 npm 版本发布前，可继续安装 [Git 版 0.2.6](dsh-plugin/README.md#legacy-git-installation)。

生图和纯图 PPTX 需要 Python 3.10+、Pillow、requests 和 python-pptx。可编辑版另外使用仓库附带的 `editppt`。[依赖与安装步骤](oil-slide/README.md)

## 接入自己的生图渠道

在 DSH 右侧打开 **Oil Slide → 生图设置 → 添加渠道**。填 API 根地址和可选的 Key，点击「检测模型」，挑出要用的模型。网关用了自定义部署别名，也可以手动添加。

「调用顺序」可以指定默认模型和备用模型，支持同一渠道里的不同模型，也支持跨渠道。连接失败、限流或模型不可用时，按你排的顺序尝试备用模型，并带上相同的提示词和参考图。样稿、成稿和可编辑版补图都走自有 API，费用由渠道结算，无需 Oil 积分。

<p align="center">
  <img src="docs/assets/image-settings.png" width="460" alt="生图设置示例，两个 API 渠道共配置一个默认模型和两个备用模型">
</p>

单独使用 Skill 时，可通过 `OPENAI_BASE_URL`、`CODEX_PPT_IMAGE_MODEL` 和可选的 `OPENAI_API_KEY` 配置。本机保存的渠道优先。完整流程需要 API 支持 `POST /images/generations` 和可上传参考图的 `POST /images/edits`。检测会合并 `GET /models` 和 `GET /models?kind=image` 返回的目录，优先显示生图候选。自定义别名可在「全部模型」中搜索；能否生成和编辑图片以渠道实际支持为准。

## 更多作品

<p align="center">
  <img src="docs/assets/showcase-deepseek-anime.webp" width="100%" alt="DeepSeek 开源推理模型解读的八页横版演示，采用清爽浅色背景与蓝色日系插画角色">
</p>

*DeepSeek 开源推理模型解读。八页都用冷白底和品牌蓝，同一个角色随着内容换动作和画面位置。*

<p align="center">
  <img src="docs/assets/showcase-xhs-3x4.webp" width="100%" alt="同一主题的三套 3:4 竖版图文，分别用双色网点、钴蓝版画和哑光手办风格">
</p>

*同一个主题的三套竖版图文。双色网点、钴蓝版画和哑光手办，每套五页。两组案例均来自上游。*

除了横版 PPT，也可以做 3:4 竖版图文、9:16 竖屏、1:1 方形设计，或使用 HTML 演示路线。[Skill 使用说明](oil-slide/README.md) · [HTML 还原与导出](oil-slide/references/restore-and-pptx.md)

## 上游与致谢

本仓库基于 [oil-oil/oil-slide](https://github.com/oil-oil/oil-slide)。封面、案例和 HTML 演示基础来自上游。分阶段 PPTX 流程结合了 [codex-ppt-skill](https://github.com/ningzimu/codex-ppt-skill) 的风格参考和纯图组装，以及 [image-to-editable-ppt-skill](https://github.com/ningzimu/image-to-editable-ppt-skill) 的逐页重建和校验。[集成记录](oil-slide/vendor/README.md)

<details>
<summary>工作区连接和开发命令</summary>

上游的托管版有独立的账号和计费。将当前工作区连接到托管版，或作为本地 MCP 服务启动，可使用以下命令。[Oil Slide Studio](https://slide.oiloil.org/)

```bash
npx -y github:dickpy/oil-slide connect .
npx -y github:dickpy/oil-slide connect /path/to/my-workspace --mcp-stdio
```

修改 Skill 或插件代码后，重新同步资产并构建插件。

```bash
python3 -m unittest discover -s tests -p "test_*.py"
pnpm --dir dsh-plugin run release:build
pnpm --dir dsh-plugin run check
```

</details>
