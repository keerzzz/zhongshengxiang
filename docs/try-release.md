# 安装众生相 · Install ZhongShengXiang

打开 [GitHub Releases](https://github.com/keerzzz/zhongshengxiang/releases)，按系统下载一个安装包。安装程序已包含前端、词库、来源和许可证。无需下载源码或示例。

| 系统 | 选择文件 | 安装方式 |
|---|---|---|
| Windows 10/11 x64 | `Windows-x64-Setup.exe` | 双击运行安装向导。需要 WebView2，缺少时安装器需联网获取。可在系统应用列表卸载。 |
| macOS，Apple Silicon 或 Intel | `macOS-Universal.dmg` | 打开磁盘映像，把 ZhongShengXiang 拖到「应用程序」，再从那里启动。 |
| Ubuntu 24.04 x86-64 | `Linux-x64.deb` | 在下载目录执行 `sudo apt install ./ZhongShengXiang-*-Linux-x64.deb`，然后从应用菜单启动。系统钥匙串需要可用的 Secret Service。 |
| Android 11 及以上 | `Android.apk` | 在手机上打开 APK，按系统提示安装。使用近期版本的 Android 系统 WebView。在右上角导入工程，切换到「预演」播放。 |

Windows 包未做 Authenticode 签名。macOS 应用使用临时签名，未获 Apple 公证。系统可能提示未知发布者或阻止打开。Android Beta 使用独立包名和签名，支持同签名的后续更新。本次无 iOS 安装包。

如需核对下载内容，在 Windows PowerShell 中运行 `Get-FileHash <文件名> -Algorithm SHA256`，在 macOS 中运行 `shasum -a 256 <文件名>`，在 Linux 中运行 `sha256sum <文件名>`，对照发布正文中的 SHA-256。

**可选体验**　从仓库下载[《雪巷灯影》工程](../examples/snow-lanterns.zsx.json)，在桌面端导入、导出副本，再用 Android 打开。三镜共 12 秒。移动端只读，桌面端付费派发关闭。

## English

Choose one installer from [GitHub Releases](https://github.com/keerzzz/zhongshengxiang/releases). The app includes its workbench or preview, starter lexicon, source reference and licenses.

- **Windows 10/11 x64** — Run `Windows-x64-Setup.exe`. The installer may need internet access to install WebView2. No Authenticode signature.
- **macOS, Apple Silicon and Intel** — Open `macOS-Universal.dmg` and drag the app into Applications. The app has an ad hoc signature and no Apple notarization. Your OS may block it.
- **Ubuntu 24.04 x86-64** — From Downloads, run `sudo apt install ./ZhongShengXiang-*-Linux-x64.deb` and launch from the app menu. Key storage requires a running Secret Service.
- **Android 11 or later** — Open `Android.apk` and follow the system installer. Use an up-to-date Android System WebView. The Beta uses a dedicated application ID and signing key. No iOS build is included.

Compare the file's SHA-256 with the release notes. Optionally import the [sample project](../examples/snow-lanterns.zsx.json) on desktop, export it, and open it on Android to preview three shots over 12 seconds. Mobile is read-only. Paid desktop dispatch is disabled.
