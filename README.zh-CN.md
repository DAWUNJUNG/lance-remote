# Lance Remote

[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · 简体中文

用手边的电脑或手机查看并控制另一台电脑。通过 [Tailscale](https://tailscale.com) 连接，支持 macOS、Windows、Linux 和 Android。

本项目是基于 [TailRemote](https://github.com/LewisOrton/tailremote) 的非官方修改版，与 TailRemote 的作者无关。更详细的说明请看[英文版](README.md)。

## 安装

1. 在所有电脑和手机上安装 [Tailscale](https://tailscale.com/download)，并用同一账号登录。首次使用时，请在 [Tailscale 管理后台](https://login.tailscale.com/admin/dns)的 DNS 页面启用 MagicDNS 和 HTTPS Certificates。
2. 从 [Releases](https://github.com/DAWUNJUNG/lance-remote/releases) 下载下表中的文件并安装。**远程电脑**是要从别处控制的电脑，**此设备**是手边使用的电脑或手机。

| 系统 | 远程电脑 | 此设备 |
| --- | --- | --- |
| macOS 13+ | `LanceRemote-<version>-arm64.dmg` / `-x86_64.dmg` | `LanceRemote-Viewer-<version>-mac-arm64.dmg` / `-x64.dmg` |
| Windows 10/11 | `LanceRemote-<version>-windows-x64-setup.exe` / `-arm64-setup.exe` | `LanceRemote-Viewer-<version>-win-<arch>.exe` |
| Debian, Ubuntu | `lance-remote-host_<version>_<arch>.deb`（Ubuntu 22.04 和 Debian 12 请用 `_compat.deb`） | `LanceRemote-Viewer-<version>-linux-<arch>.deb` |
| RHEL, Rocky, Alma, Fedora | `lance-remote-host-<version>-1.<arch>.rpm` | `LanceRemote-Viewer-<version>-linux-<arch>.rpm` |
| Android | `LanceRemote-Android-PhoneControl-<version>.apk`（Android 13+） | `LanceRemote-Android-<version>.apk`（Android 9+） |
| iPhone, iPad | – | 在浏览器中打开远程电脑的地址 |

Mac 文件：Apple 芯片选 `arm64`，Intel 选 `x86_64` 或 `x64`。

安装包没有付费证书，因此首次安装时会出现警告。在 macOS 上，先打开一次应用，再到“系统设置”→“隐私与安全性”中点击“仍要打开”。在 Windows 上，点击“更多信息”→“仍要运行”。在 Android 上，系统会询问是否允许安装此来源的应用。

Android 有两个文件。名称中不带 `PhoneControl` 的文件只能连接其他设备，一般用它就够了。`PhoneControl` 还可以让其他设备控制这部手机，因此包含无障碍权限。对于不是从应用商店下载、又带有此权限的应用，Google Play 保护机制会阻止安装。原因是这项权限，而不是发现了有害内容。如果需要控制这部手机，请在原应用上直接安装 `PhoneControl`，列表会保留。如果被 Play 保护机制阻止，只有在 Play 商店中暂时关闭“使用 Play 保护机制扫描应用”才能安装。安装后请务必重新开启。

桌面应用和 Android 应用会在您不使用时自动更新。在 Android 上只需首次允许一次；Android 9–11 每次更新都需手动确认。远程电脑的自动更新默认关闭，在 Mac 和 Windows 上可在 Lance Remote 图标菜单中开启。Linux 的 `.deb` 和 `.rpm` 只会提示有新版本。

## 首次连接

1. 在远程电脑上启动 Lance Remote。如果是 Mac，请允许录屏和辅助功能。在 Linux 上，请用日常账户运行：`systemctl --user enable --now lance-remote-host.service`（详见 [linux/README.md](linux/README.md)）
2. 在此设备上启动 Lance Remote Viewer，然后选择远程电脑。在手机上，请扫描远程电脑 Lance Remote 窗口中的二维码。如果此设备是 Mac，只需允许辅助功能。

默认情况下，只有同一 Tailscale 网络中的设备才能连接到远程电脑。没有单独的密码：首次启动时已在您 Tailscale 网络中的设备可以直接连接，之后加入的设备首次连接时需要允许一次。一台电脑同一时间只能由一台设备使用，在另一台设备上可以接着使用。详见 [SECURITY.md](SECURITY.md)。

## 仅查看

只想看画面时，请按工具栏中的“仅查看”。您的操作不会传到远程电脑，可避免误操作。在您关闭之前一直有效：应用按显示器记住，浏览器按整台电脑记住。它防止的是自己的误操作，并不能阻止其他人。

## 远程控制 Android 手机

默认关闭。在手机的 Lance Remote 中打开“设置”→“远程控制此手机”，打开开关，并在 Android 的无障碍和通知设置中允许 Lance Remote。然后在另一台设备上打开显示的链接，或扫描二维码。链接中包含访问码，请勿发送给他人。

- 可以查看屏幕、点击、滑动和输入文字，包括中文和韩文。
- 按一次“允许共享屏幕”后，画面会变得流畅。在此之前，每秒约 3 帧。
- 可以远程解除 PIN 或密码锁定。解锁的人离开后，手机会再次锁定。不支持图案，请改用 PIN。
- 手机重新启动后，需要先在手机上手动解锁一次。
- 银行应用和密码页面会显示为黑色。
- 手机上必须开启 Tailscale。打开链接的设备也请保持开启。

## 快捷键

- **关闭窗口或退出应用的快捷键（⌘W、⌘Q、Alt+F4、Ctrl+W）在应用中使用时，只会发送到远程电脑。** 在浏览器中使用时可能会关闭浏览器标签页，因此请使用应用。“仅查看”时，这些按键在本机生效。
- 要暂时在手边的电脑上使用 ⌘Tab、⌘Space、Alt+Tab 和 Windows 键，请按 **Ctrl+Alt+Shift+F12**。再按一次，这些键又会发送到远程电脑。关闭窗口或退出应用的快捷键在此期间仍会发送到远程电脑。但在 Linux 上，此时按 Alt+F4 会关闭应用。
- 按 **Ctrl+Alt+Shift+M** 可转到应用的工具栏。
- 从 Mac 控制 Windows 或 Linux 时，⌘C 和 ⌘V 会作为 Ctrl+C 和 Ctrl+V 发送。在 Linux 终端中，复制用 ⇧⌘C，粘贴用 ⇧⌘V。

## 关闭与卸载

- **Mac**：在图标菜单中退出后，任何人都无法连接。卸载时，请先在窗口中关闭“远程解锁”，退出后将应用移到废纸篓。
- **Windows**：如果“远程解锁”已开启，请先在窗口中关闭，再从图标菜单退出。在“设置”→“应用”中卸载。
- **Linux**：用 `systemctl --user disable --now lance-remote-host.service` 停止，用 `apt remove` 或 `dnf remove` 卸载。

## 反馈

如有问题或建议，请提交 [Issue](https://github.com/DAWUNJUNG/lance-remote/issues)。本仓库不接受 Pull Request。

## 许可证

与 TailRemote 相同，采用 [AGPL-3.0](LICENSE)。
