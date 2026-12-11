# AirDrop Finder for Windows (`airdrop-finder-win`)

A macOS Finder-style AirDrop desktop client for Windows built with **Tauri v2 + React 19 + TypeScript**, designed for Intel Wi-Fi cards including **Intel Wi-Fi 7 BE200 (`8086:272B`)**.

> **致谢 / Credits**  
> 本项目基于开源项目 [**zheznanohana/nekodrop**](https://github.com/zheznanohana/nekodrop) 构建，作为其前端桌面客户端通过 Windows 命名管道（`\\.\pipe\nekodrop`）与 `NekoDropService` 和内置的 AirDrop 引擎交互。  
> 针对 Intel Wi-Fi 7 BE200 的底层并发驱动与射频修复已提交至上游 PR：[`zheznanohana/nekodrop#438`](https://github.com/zheznanohana/nekodrop/pull/438)（补丁副本亦附于仓库根目录 [`be200-pr438.patch`](./be200-pr438.patch)）。

## 主要特性

- **macOS Finder 风格隔空投送界面**：雷达波纹发现页、实时接收进度卡片、历史传输记录、原生文件选择与发送。
- **并发上网 / 按需模式切换**：支持 `并发上网`（Concurrent STA+AWDL）、`按需模式`（On-Demand）与 `关闭`（恢复 Windows 原生 Wi-Fi）。
- **⚡ 高速模式开关**：在 BE200 单射频跨信道场景下，可手动切换「默认（优先保证上网体验）」与「高速模式（传输期间短暂停用 STA，显著提升大文件吞吐，结束后自动恢复上网）」。
- **偏好设置**：
  - 自定义文件接收目录（默认自动识别 Windows 系统「下载」目录，修改后实时生效）；
  - 一键切换 `NekoDropService` Windows 开机自启动状态（`auto` / `demand`）；
  - 随软件自动启停 `NekoDropService`（打开软件时自动启动服务，关闭软件时自动优雅停止服务并切回 Wi-Fi）。
- **原片保真与稳定设备身份**：固定 AirDrop 服务标识避免 iPhone 出现重复设备，默认以 `original` 模式接收原画质照片/视频。

## 运行前提

本应用是 [`nekodrop`](https://github.com/zheznanohana/nekodrop) 的桌面前端，使用前需在 Windows 上安装并配置好 `NekoDropService`（默认安装路径 `C:\Program Files\nekodrop`）及 `winawdl_regproxy` / `tap-windows6` 驱动组件。

## 从源码构建

需要安装 Node.js 18+、Rust 工具链及 MSVC Build Tools：

```powershell
npm install
npm run tauri build
```

编译产物位于 `src-tauri/target/release/`（独立可执行文件及 NSIS 安装包）。

## License

基于 [zheznanohana/nekodrop](https://github.com/zheznanohana/nekodrop) 生态构建，请遵守上游项目对应的开源许可协议。
