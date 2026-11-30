# oil-slide

Oil Slide 开源仓库：包含通用 Agent Skill（`oil-slide/`）与 DeepSeek Harness 插件（`dsh-plugin/`）。

## 目录与按任务规范路由

| 路径 | 职责 | 改动前先读 |
| --- | --- | --- |
| `oil-slide/SKILL.md` | Skill 主入口（保持精简、无平台私有工具名） | `oil-slide/README.md` |
| `oil-slide/references/` | 品牌与画布、6 段提示词编译、HTML 还原与 PPTX 交付细则 | 对应专题 `.md` |
| `oil-slide/scripts/` | 确定性本地脚本（品牌卡、色卡、裁切、透底素材表、量测、壳组装、PPTX 编校、工作区桥接、可选出图） | `tests/test_oil_slide_skill.py` |
| `dsh-plugin/` | DeepSeek Harness 插件（`src/host/`、`src/client/`、`assets/`） | `dsh-plugin/README.md` |
| `tests/` | 独立 Skill 自动化回归测试与最小夹具 `tests/fixtures/` | `tests/test_oil_slide_skill.py` |

## 全局协作红线

1. **单源维护**：`dsh-plugin` 在开发态直接读取 `../oil-slide/`，由 `pnpm --dir dsh-plugin run release:build` 同步并构建进 `dsh-plugin/bundled-assets/` 与 `dsh-plugin/lib/`，这两个目录随仓库提交（用户从 GitHub 直接安装插件时原样使用，不在安装时构建）；改了 Skill 或插件源码后必须重新运行并一起提交，CI 会核对。严禁手改这两个目录或在插件里复制第二份 Skill 规则。
2. **零私有泄漏**：本仓为纯开源仓库，禁止引入 `studio-app/`、`agent-core/` 或任何私有平台接口、积分体系与宿主专有工具名。
3. **脚本克制与零过拟合**：确定性脚本只做客观机械活（几何、量测、组装、编译、结构检查），审美判断交由多模态模型；不写针对单个品牌或主题的硬编码规则。
4. **控频验证**：改单个脚本只跑对应 `-k` 局部快测；整批收尾或发版前跑一次完整门禁。

## 常用入口命令

- Skill 局部快测：`python3 -m unittest tests/test_oil_slide_skill.py -k <用例名> -v`
- Skill 全量测试：`python3 -m unittest tests/test_oil_slide_skill.py -v`
- 插件资产同步与全检：`pnpm --dir dsh-plugin run sync:assets && pnpm --dir dsh-plugin run check`

## 开发约定（oil-dev）

- 快测：`python3 -m unittest tests/test_oil_slide_skill.py -k {target}`、`pnpm --dir dsh-plugin test`
- 门禁：`python3 -m unittest tests/test_oil_slide_skill.py -v && pnpm --dir dsh-plugin run sync:assets && pnpm --dir dsh-plugin run check`
- 高风险：`oil-slide/scripts/html_to_pptx.py`、`oil-slide/scripts/deck_shell.py`、`oil-slide/scripts/prepare_plate.py`、`dsh-plugin/src/host/**`
- 禁止手改：`dsh-plugin/bundled-assets/`、`dsh-plugin/lib/`（只能由 `release:build` 生成）
