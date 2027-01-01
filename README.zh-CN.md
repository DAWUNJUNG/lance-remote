# Lance Version

[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · 简体中文

用手边的电脑或手机查看并控制另一台电脑。通过 [Tailscale](https://tailscale.com) 连接，支持 macOS、Windows、Linux 和 Android。

本项目是基于 [TailRemote](https://github.com/LewisOrton/tailremote) 的非官方修改版，与 TailRemote 的作者无关。更详细的说明请看[英文版](README.md)。

## 安装

1. 在所有电脑和手机上安装 [Tailscale](https://tailscale.com/download)，并用同一账号登录。
2. 从 [Releases](https://github.com/DAWUNJUNG/lance-version/releases) 下载下表中的文件并安装。**远程电脑**是要从别处控制的电脑，**此设备**是手边使用的电脑或手机。

| 系统 | 远程电脑 | 此设备 |
| --- | --- | --- |
| macOS 13+ | `LanceVersion-<version>-arm64.dmg` / `-x86_64.dmg` | `LanceVersion-Viewer-<version>-mac-arm64.dmg` / `-x64.dmg` |
| Windows 10/11 | `LanceVersion-<version>-windows-x64-setup.exe` / `-arm64-setup.exe` | `LanceVersion-Viewer-<version>-win-<arch>.exe` |
| Debian, Ubuntu | `lance-version-host_<version>_<arch>.deb`（Ubuntu 22.04 和 Debian 12 请用 `_compat.deb`） | `LanceVersion-Viewer-<version>-linux-<arch>.deb` |
| RHEL, Rocky, Alma, Fedora | `lance-version-host-<version>-1.<arch>.rpm` | `LanceVersion-Viewer-<version>-linux-<arch>.rpm` |
| Android | `LanceVersion-Android-<version>.apk`（Android 13+） | `LanceVersion-Android-<version>.apk`（Android 9+） |
| iPhone, iPad | – | 在浏览器中打开远程电脑的地址 |

Mac 文件：Apple 芯片选 `arm64`，Intel 选 `x86_64` 或 `x64`。

安装包没有付费证书，因此首次安装时会出现警告。在 macOS 上，先打开一次应用，再到“系统设置”→“隐私与安全性”中点击“仍要打开”。在 Windows 上，点击“更多信息”→“仍要运行”。在 Android 上，系统会询问是否允许安装此来源的应用。

## 首次连接

1. 在远程电脑上启动 Lance Version。如果是 Mac，请允许录屏和辅助功能。
2. 在此设备上启动 Lance Version Viewer，然后选择远程电脑。在手机上，请扫描远程电脑 Lance Version 窗口中的二维码。如果此设备是 Mac，只需允许辅助功能。

默认情况下，只有同一 Tailscale 网络中的设备才能连接到远程电脑。

## 远程控制 Android 手机

默认关闭。在手机的 Lance Version 中打开“设置”→“远程控制此手机”，打开开关，并在 Android 的无障碍和通知设置中允许 Lance Version。然后在另一台设备上打开显示的链接，或扫描二维码。链接中包含访问码，请勿发送给他人。

- 可以查看屏幕、点击、滑动和输入文字，包括韩文。
- 按一次“允许共享屏幕”后，画面会变得流畅。在此之前，每秒约三张画面。
- 可以远程解除 PIN 或密码锁定。解锁的人离开后，手机会再次锁定。不支持图案，请改用 PIN。
- 手机重新启动后，需要先在手机上手动解锁一次。
- 银行应用和密码页面会显示为黑色。
- 手机上必须开启 Tailscale。打开链接的设备也请保持开启。

## 快捷键

- **关闭窗口或退出应用的快捷键（⌘W、⌘Q、Alt+F4、Ctrl+W）在应用中使用时，只会发送到远程电脑。** 在浏览器中使用时可能会关闭浏览器标签页，因此请使用应用。
- 要暂时在手边的电脑上使用 ⌘Tab、⌘Space、Alt+Tab 和 Windows 键，请按 **Ctrl+Alt+Shift+F12**。再按一次，这些键又会发送到远程电脑。关闭窗口或退出应用的快捷键在此期间仍会发送到远程电脑。但在 Linux 上，此时按 Alt+F4 会关闭应用。
- 按 **Ctrl+Alt+Shift+M** 可转到应用的工具栏。
- 从 Mac 控制 Windows 或 Linux 时，⌘C 和 ⌘V 会作为 Ctrl+C 和 Ctrl+V 发送。在 Linux 终端中，复制用 ⇧⌘C，粘贴用 ⇧⌘V。

## 反馈

如有问题或建议，请提交 [Issue](https://github.com/DAWUNJUNG/lance-version/issues)。本仓库不接受 Pull Request。

## 许可证

与 TailRemote 相同，采用 [AGPL-3.0](LICENSE)。
