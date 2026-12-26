# 代码和素材来源

该项目从 [Maoer 的 AstrBot Steam 状态监控插件](https://github.com/Maoer233/astrbot_plugin_steam_status_monitor) 4.15.0 迁移。保留上游 Copyright (c) 2025 Maoer 和随附 MIT 许可。这里的 TypeScript 实现面向 Koishi 与 ChatLuna，增加独立宿主适配、授权、持久队列、迁移和管理界面。接口对照与合成兼容性夹具基于该版本。

## rc.15 分发范围

- 开局短句 `lib/assets/abilities.txt` 由本项目重新编写，按根 MIT 许可分发。头像、无封面背景、状态标记和装饰由本项目的 SVG 绘制代码生成，同样适用 MIT。包内无旧词表、原版图像、截图和商标图档。
- `lib/assets/NotoSansHans-Regular.otf` 来自 [@embedpdf/fonts-sc 1.0.0](https://www.npmjs.com/package/@embedpdf/fonts-sc/v/1.0.0)，保留原始字体文件。Copyright 2014–2021 Adobe 和 Google Inc.，适用 SIL Open Font License 1.1，完整声明和许可随包附于 `lib/assets/OFL.txt`。
- `lib/assets/resvg.cjs` 和 `lib/assets/resvg.wasm` 是 [@resvg/resvg-wasm 2.6.2](https://www.npmjs.com/package/@resvg/resvg-wasm/v/2.6.2) 的未修改文件，分别来自 `index.js` 和 `index_bg.wasm`。适用 [MPL 2.0](https://www.mozilla.org/MPL/2.0/)，对应源码可从 [resvg-js v2.6.2](https://github.com/yisibl/resvg-js/tree/9ca058462ac529120c8cc84ddcd6fef644cc5406) 获取。以上第三方文件分别沿用其许可。
- `lib/assets/manifest.json` 是上游 4.15.0 的字体校验元数据，列有上游地址、文件名、长度和校验值，保留用于已有受管文件校验。字体权利仍由各自权利人持有。首次渲染缺少受管字体时默认自动下载。部署前请核实来源和各字体的使用条件。可将 `font_download_enabled` 设为 `false` 禁止下载，使用有许可的系统字体。
- 服务在运行时可能按配置读取 Steam、SteamGridDB、IsThereAnyDeal、Frankfurter、QQ 等服务的资料、头像和封面。此类内容不随源码或安装包分发，本项目未授予第三方内容的再分发权。部署前请获得用户授权，并遵循所接入服务的使用条件。
- 外部依赖各自适用其许可证。商标名称只用于说明接口和兼容性。
