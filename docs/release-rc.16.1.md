# ChatLuna Steam 状态监控 v0.4.0-rc.16.1

这是面向 ChatLuna v2 的正式发行版，保留版本号中的 `rc.16.1` 后缀。需要 Node.js 24 或更高版本。本次只发布 ChatLuna 插件。

## 更新内容

- 适配 ChatLuna 2.0.0-alpha.5 和 Cordis 4.0.0-rc.16，修复 WebUI 入口消失及密钥编辑不可用的问题。保留旧服务名兼容，同一实例不会因两个别名重复注册。
- 毛玻璃和经典主题统一优先使用 HarmonyOS Sans SC。移除内置 Noto 及旧 CJK 包下载，保留 WebAssembly 渲染器。npm 压缩包约 1.1 MB。
- 默认首次出图从华为下载原包。并发共用一次下载，重启复用已校验字体。原生渲染器可以使用系统中文字体，WebAssembly 需要受管字体。字体未就绪时查询可能先返回文字，自动通知遵循文字开关。

## 启用前请阅读

**图片使用 HarmonyOS Sans SC。Copyright 2021 Huawei Device Co., Ltd.** 首次出图默认下载约 52.2 MB，下载、复制或使用即表示接受[华为官方字体包](https://developer.huawei.com/consumer/cn/design/resource-V1/)中的 HarmonyOS Sans Fonts License Agreement。不同意请在启用前设置 `font_download_enabled: false` 并避免导入或使用该字体。关闭下载不会移除已有字体。

- `/steam fonts` 查看状态，`/steam fonts download` 手动下载或重试。
- 离线部署请把原始 `HarmonyOS-Sans.zip` 放到宿主工作目录下的 `data/steam-status-monitor/<instanceId>/fonts/`，再执行 `/steam fonts import`。只发图片的部署建议先完成安装。
- `/steam fonts clean` 清理受管鸿蒙字体，保留手动放入的 ZIP。旧 CJK 目录保留，旧镜像配置 `font_pack_url` 停用。

## 安装与升级

```sh
npm install --save-exact chatluna-plugin-steam-status-monitor@0.4.0-rc.16.1
```

也可下载本页的 tgz 和 SHA256SUMS，校验后安装。升级前备份配置及数据库，保留原实例 ID、数据目录与凭据引用，避免同时启用两个入口。重启后刷新 WebUI，检查「Steam 状态监控」、`/steam fonts` 和 `/steam list`。详见[使用说明](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor#readme)和[迁移指南](https://github.com/Katsukizuki/chatluna-plugin-steam-status-monitor/blob/main/MIGRATION.md)。
