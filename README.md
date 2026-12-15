# NSCB Desktop · iOS 移植版

把 [cxfcxf/nscb-desktop](https://github.com/cxfcxf/nscb-desktop)（Tauri v2 + React，桌面版 Switch 文件工具）完整移植到 **iOS 真机（arm64）**，并在 GitHub Actions 的 macOS 运行器上构建、交付**未签名 IPA**。

> 本仓库是「移植覆盖层」：不重复托管上游未修改的源码，构建时按**固定 commit**拉取上游，再叠加上 iOS 专属文件。这样 diff 只包含真正改动，且构建可复现。

## 移植要点

| 项目 | 桌面版 | iOS 版 |
| --- | --- | --- |
| 转换引擎 | 外部进程 `nscb_rust.exe` | **进程内链接** `nscb` crate（iOS 禁止 fork/exec） |
| 进度回传 | 读子进程 stdout/stderr | `dup2` 重定向 stdout/stderr 到管道，逐行重放 `nscb-stdout` 事件（前端解析逻辑零改动） |
| 取消 | `taskkill /PID` | 引擎内协作式取消标志（拷贝循环每 1 MiB 检查一次） |
| 工具目录 | 系统临时目录 | App 数据目录（iOS 会清理 tmp） |
| 输出目录 | 与源文件同目录 | App `Documents/NSCB`（「文件」App 可见） |
| 选择文件夹 | 系统目录对话框 | 应用内文件夹浏览器（Documents 范围内） |
| 界面语言 | 英文 | **中文 / English**，设置页切换，立即生效并持久化 |
| 布局 | 固定 240px 侧边栏 | 窄屏自动切换为顶部横向导航（含安全区适配） |
| 打包 | NSIS / dmg | `tauri ios build --no-sign` → 未签名 IPA |

iOS 的文档选择器在 Tauri 里以「拷贝」模式工作：用户选中的文件会被复制进应用沙盒，因此引擎可以直接按路径读写。

## 构建（自动化）

`.github/workflows/ios-ipa.yml`，运行器 `macos-14`：

```text
checkout → node20 / rust aarch64-apple-ios → xcodegen
        → npm run bootstrap      # 拉上游 + 叠加 overlay + 打 2 处 App.tsx 钩子
        → npm run vendor:nscb    # 拉引擎 + 进程内入口/取消补丁
        → npm install && tsc
        → tauri ios init --ci
        → node scripts/ios-icons.mjs
        → tauri ios build --no-sign --ci --target aarch64-apple-ios
        → 校验 Info.plist → 上传 Artifact + 发布 Release 资产
```

产物：`nscb-desktop-ios-unsigned-ipa`（Artifact）以及 `ios-unsigned-<run>` Release 里的 IPA。

## 本地构建（macOS）

```bash
brew install xcodegen cocoapods
rustup target add aarch64-apple-ios
npm run bootstrap && npm run vendor:nscb && npm install
npx tauri ios init --ci && node scripts/ios-icons.mjs
npx tauri ios build --no-sign --ci --target aarch64-apple-ios
```

IPA 输出在 `src-tauri/gen/apple/build/arm64/`。

## 安装

未签名 IPA 需要自行重签名：

1. **Sideloadly**（Windows/macOS）：拖入 IPA，填 Apple ID，安装到设备。
2. **AltStore / SideStore**：作为来源安装，签名有效期 7 天（免费账号）。
3. **iOS App Signer + Xcode**：选择 IPA 与描述文件重签后安装。

首次打开若提示「不受信任的开发者」，到 *设置 → 通用 → VPN与设备管理* 信任证书。

## 目录结构

| 路径 | 说明 |
| --- | --- |
| `overlay/ui/lib/i18n.ts` | 中英双语层（DOM 翻译 + 动态文本规则 + 设置项注入） |
| `overlay/ui/lib/api.ts` | Tauri 插件封装 + iOS 环境/文档目录/输出目录 helper |
| `overlay/ui/lib/iosFolderPicker.ts` | 应用内文件夹选择器 |
| `overlay/ui/main.tsx` | 启动前预取平台信息，加载 iOS 样式 |
| `overlay/ui/ios.css` | 窄屏布局、安全区、触控优化 |
| `overlay/src-tauri/src/lib.rs` | 命令层（iOS 分支：内置引擎、Documents、list_dir 等） |
| `overlay/src-tauri/src/ios_backend.rs` | 进程内引擎执行 + stdout 管道重放 |
| `overlay/src-tauri/Info.ios.plist` | Files App 可见性、屏幕方向 |
| `scripts/bootstrap.mjs` | 拉上游、叠加 overlay、打 App.tsx 钩子（带断言） |
| `scripts/patch-nscb.mjs` | 拉引擎并打补丁（带断言，上游变动会直接失败） |
| `scripts/ios-icons.mjs` | 用 `sips` 生成全尺寸 AppIcon |

## 许可

覆盖层沿用上游许可（MIT/ISC）；内联引擎 `nscb_rust` 版权归其作者所有。

## iOS 文件读写（真机要点）

iOS 的文档选择器返回的是 `file://` **URL**（且带百分号转义），而转换引擎按普通路径读写。应用层做了两层归一化（`ui/lib/api.ts::normalizeFilePath` + Rust `normalize_file_url`），密钥导入、游戏文件选择、引擎参数都会先转成真实路径。

如果安装后「文件」App 里看不到本应用的目录（自签名/侧载的签名方式会影响这个行为），用应用内方案即可：

- 侧边栏新增 **「文件 / Files」** 页：浏览应用沙盒、`导入文件`（系统选择器）、`新建文件夹`、`删除`、`导出`（系统保存面板，可存到「文件」App 或 iCloud）。
- 转换输出默认写到 `Documents/NSCB`，首启动会同时生成 `Documents/README.txt` 说明。

## 运行日志（真机排障）

所有关键步骤与异常都会写入应用目录：`Documents/NSCB-logs/app.log`（超过 2 MB 自动重置）。

- 记录内容：启动阶段、平台/路径解析、密钥导入（源/目标/结果）、每次引擎调用（操作名 + 参数）、取消请求、React 渲染异常、未捕获的 Promise、`console.error`、以及 Rust panic。
- 查看方式：界面左下角常驻 **「日志 / Logs」** 按钮；「文件 / Files」页底部也有同样的入口。日志窗口可刷新、可滚动。
- 某个页面崩溃时不再整屏空白：每个页面外挂了 ErrorBoundary，会显示错误信息与重试按钮。

## iOS 全屏适配

- `index.html` 的 viewport 自动补上 `viewport-fit=cover`；
- `ios.css` 显式给 `html/body/#root` 设高度与深色背景，修复 WKWebView 未铺满导致的上下白条；
- 窄屏（≤900px）布局切换为顶部横向导航，并处理安全区。