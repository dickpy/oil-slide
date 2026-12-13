# Changelog

## DeepSeek Harness 插件 0.3.3

- 适配 DeepSeek Harness `0.3.0-rc.1`：更新 Cordis 4.2、React 19 与 Node.js 24.22.3 要求。
- 修复 React 19 类型下的侧栏对象编辑器与大纲编辑器引用初始化。
- 重新构建插件产物，并补齐 Windows 下测试的跨平台路径与超时设置。

## DeepSeek Harness 插件 0.3.2

- 优化大纲、设计稿、成稿和可编辑版四步操作，支持同页设计稿并排比较。
- 大纲新增整套 PPT 设置：可从素材库多选或上传参考图，可分别启用固定页眉及右上角企业 Logo；两个开关默认关闭。
- 保留纯图 PPTX 独立下载；可按需生成和编辑原生 PPTX，Logo 保留为可单独编辑的图片。

## 首次公开发布 · Skill 0.10.0 / DeepSeek Harness 插件 0.2.0

- Oil Slide Skill 先生成整套 16:9 设计稿，再把确认后的设计还原成可编辑的 HTML 幻灯片。需要时可以导出原生 PPTX。
- DeepSeek Harness 插件在右侧面板提供设计稿浏览、幻灯片预览和 PPTX 导出。
- 随附的生图 CLI 支持浏览器设备授权、余额查询和积分生图。可以在 Oil Slide 网站查看余额并充值。
