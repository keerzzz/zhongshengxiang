# 体验众生相 · Try ZhongShengXiang

在 GitHub Releases 的 Assets 中下载 `snow-lanterns.zsx.json` 和对应的程序。示例《雪巷灯影》使用三张原创插画，每镜 4 秒，共 12 秒。图片已嵌入工程。只需本地文件，演示无需模型账户。

- **Web 工作台**。将 `zsx-web-v….html` 下载到本地，用桌面版 Chromium 打开。点「导入项目」，选择示例。检查分镜与时间轴，点「4 导出」→「导出项目归档」保存副本。单文件模式下请通过页面导航切换视图，关闭前导出工程备份。
- **Linux x86-64 桌面**。在 Ubuntu 24.04 图形会话中解压 `zsx-linux-x86_64-v….tar.gz` 到新目录，在该目录运行 `./zsx-desktop`。依赖 WebKitGTK 4.1、GTK 3、`zenity`、`libsecret-tools` 和可用的 Secret Service（如已解锁的 GNOME Keyring）。通过原生文件选择器打开随包工程。桌面付费派发已关闭。
- **移动 Web**。用浏览器打开 `zsx-mobile-v….html`，点右上角导入图标，选择示例或上一步导出的副本。在「预演」点播放，依次查看「雪落古镇」「灯下相遇」「橘猫回望」。可在桌面浏览器以 390 × 844 复测。若手机的文件预览器不会运行网页，可把单个 HTML 放在自己的 HTTPS 静态站点后用浏览器打开。

移动端仅支持只读预演。已测窄屏 Chromium，未验收 iOS 和 Android 真机。本期无 APK、IPA、Windows 或 macOS 程序。内置公开基础词库，Web 单文件不含开发服务器或 AI 代理。应用版本与工程格式版本分别管理。

## English

Download `snow-lanterns.zsx.json` and one app from the GitHub release assets. The sample includes three original illustrations, four seconds each. No model account is needed.

- **Web**. Open the downloaded `zsx-web-v….html` in desktop Chromium. Import the sample from the top bar. Use the in-app navigation and export a project archive before closing the file.
- **Linux x86-64**. Extract `zsx-linux-x86_64-v….tar.gz` into a new directory and run `./zsx-desktop` in an Ubuntu 24.04 desktop session. You need WebKitGTK 4.1, GTK 3, `zenity`, `libsecret-tools` and a running Secret Service such as an unlocked GNOME Keyring. Open the bundled sample in the native picker. Paid dispatch is disabled.
- **Mobile Web**. Open `zsx-mobile-v….html` in a browser, import the sample or the exported copy, then press Play in Preview. The three shots run for 12 seconds. If the phone only displays a file preview, serve the HTML from your own HTTPS static host. You can also try a 390 × 844 desktop viewport.

Mobile preview is read-only and tested in narrow Chromium viewports. Physical Android and iOS devices remain untested. No native mobile, macOS or Windows packages are included. The HTML files use public starter data. The Web download includes no development server or AI proxy. Project format and application versions are independent.

## 来源与校验 · Source and checksums

`SOURCE.txt` 指向构建提交。完整下载所有附件后，在同一目录执行 `sha256sum -c SHA256SUMS`。示例插画由众生相项目原创，按 CC BY 4.0 提供。许可和第三方声明见 `LICENSES.txt`。

See `SOURCE.txt` for the exact source revision. Download all assets into the same directory and run `sha256sum -c SHA256SUMS`. Original illustrations by the ZhongShengXiang project are available under CC BY 4.0. See `LICENSES.txt` for licenses and third-party notices.
