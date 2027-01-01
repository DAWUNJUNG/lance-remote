# Lance Version

[English](README.md) · [한국어](README.ko.md) · 日本語 · [简体中文](README.zh-CN.md)

手元のパソコンやスマートフォンから、別のパソコンの画面を見て操作するためのソフトです。[Tailscale](https://tailscale.com) で接続し、macOS、Windows、Linux、Android で使えます。

[TailRemote](https://github.com/LewisOrton/tailremote) をもとにした非公式版で、TailRemote の作者とは関係ありません。詳しい説明は[英語版](README.md)にあります。

## インストール

1. すべてのパソコンとスマートフォンに [Tailscale](https://tailscale.com/download) をインストールし、同じアカウントでログインします。
2. [Releases](https://github.com/DAWUNJUNG/lance-version/releases) から下の表のファイルをダウンロードしてインストールします。**リモートのパソコン**は離れた場所から操作したいパソコン、**このデバイス**は手元で使うパソコンやスマートフォンです。

| システム | リモートのパソコン | このデバイス |
| --- | --- | --- |
| macOS 13+ | `LanceVersion-<version>-arm64.dmg` / `-x86_64.dmg` | `LanceVersion-Viewer-<version>-mac-arm64.dmg` / `-x64.dmg` |
| Windows 10/11 | `LanceVersion-<version>-windows-x64-setup.exe` / `-arm64-setup.exe` | `LanceVersion-Viewer-<version>-win-<arch>.exe` |
| Debian, Ubuntu | `lance-version-host_<version>_<arch>.deb`（Ubuntu 22.04 と Debian 12 は `_compat.deb`） | `LanceVersion-Viewer-<version>-linux-<arch>.deb` |
| RHEL, Rocky, Alma, Fedora | `lance-version-host-<version>-1.<arch>.rpm` | `LanceVersion-Viewer-<version>-linux-<arch>.rpm` |
| Android | `LanceVersion-Android-<version>.apk`（Android 13+） | `LanceVersion-Android-<version>.apk`（Android 9+） |
| iPhone, iPad | – | ブラウザでリモートのパソコンのアドレスを開きます |

Mac 用のファイルは、Apple シリコンなら `arm64`、Intel なら `x86_64` または `x64` です。

有料の証明書を使っていないため、初めてインストールするときに警告が表示されます。macOS では一度アプリを開いてから、「システム設定」→「プライバシーとセキュリティ」→「このまま開く」を選びます。Windows では「詳細情報」→「実行」を選びます。Android では、この提供元からのアプリのインストールを許可するか確認されます。

## 初めての接続

1. リモートのパソコンで Lance Version を起動します。Mac の場合は、画面収録とアクセシビリティを許可してください。
2. このデバイスで Lance Version Viewer を起動し、リモートのパソコンを選びます。スマートフォンでは、リモートのパソコンの Lance Version ウィンドウにある QR コードを読み取ります。このデバイスが Mac の場合は、アクセシビリティだけを許可してください。

初期設定では、リモートのパソコンに接続できるのは、同じ Tailscale にあるデバイスだけです。

## Android スマートフォンをリモートで操作する

初期設定ではオフです。スマートフォンの Lance Version で「設定」→「このスマートフォンの遠隔操作」を開いてスイッチをオンにし、Android のユーザー補助と通知で Lance Version を許可してください。表示されたリンクを別のデバイスで開くか、QR コードを読み取ると接続できます。リンクにはアクセスコードが含まれるため、ほかの人に送らないでください。

- 画面を見て、タップ、スワイプ、文字入力ができます。韓国語も入力できます。
- 「画面の共有を許可」を一度押すと、滑らかに表示されます。それまでは 1 秒に 3 枚ほどです。
- PIN またはパスワードのロックは離れた場所から解除できます。解除した人が接続を終えると、再びロックされます。パターンには対応していないため、PIN に変更してください。
- スマートフォンを再起動したあとは、一度手元でロックを解除する必要があります。
- 銀行アプリやパスワードの画面は黒く表示されます。
- スマートフォンで Tailscale がオンになっている必要があります。リンクを開くデバイスでもオンにしてください。

## ショートカット

- **ウィンドウを閉じる、アプリを終了するショートカット（⌘W、⌘Q、Alt+F4、Ctrl+W）は、アプリで使えばリモートのパソコンにだけ届きます。** ブラウザではブラウザのタブが閉じることがあるため、アプリを使ってください。
- ⌘Tab、⌘Space、Alt+Tab、Windows キーを一時的に手元のパソコンで使うには、**Ctrl+Alt+Shift+F12** を押します。もう一度押すと、またリモートのパソコンに届きます。ウィンドウを閉じる、アプリを終了するショートカットは、その間もリモートのパソコンに届きます。ただし Linux では、その間に Alt+F4 を押すとアプリが閉じます。
- **Ctrl+Alt+Shift+M** を押すと、アプリのツールバーに移動します。
- Mac から Windows や Linux を操作するとき、⌘C と ⌘V は Ctrl+C と Ctrl+V として届きます。Linux のターミナルでは、コピーは ⇧⌘C、貼り付けは ⇧⌘V です。

## ご意見

不具合やご要望は [Issue](https://github.com/DAWUNJUNG/lance-version/issues) でお知らせください。プルリクエストは受け付けていません。

## ライセンス

TailRemote と同じ [AGPL-3.0](LICENSE) です。
