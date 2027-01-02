# Lance Remote

[English](README.md) · [한국어](README.ko.md) · 日本語 · [简体中文](README.zh-CN.md)

手元のパソコンやスマートフォンから、別のパソコンの画面を見て操作するためのソフトです。[Tailscale](https://tailscale.com) で接続し、macOS、Windows、Linux、Android で使えます。

[TailRemote](https://github.com/LewisOrton/tailremote) をもとにした非公式版で、TailRemote の作者とは関係ありません。詳しい説明は[英語版](README.md)にあります。

## インストール

1. すべてのパソコンとスマートフォンに [Tailscale](https://tailscale.com/download) をインストールし、同じアカウントでログインします。最初に一度だけ、[Tailscale 管理画面](https://login.tailscale.com/admin/dns)の DNS ページで MagicDNS と HTTPS Certificates を有効にしてください。
2. [Releases](https://github.com/DAWUNJUNG/lance-remote/releases) から下の表のファイルをダウンロードしてインストールします。**リモートのパソコン**は離れた場所から操作したいパソコン、**このデバイス**は手元で使うパソコンやスマートフォンです。

| システム | リモートのパソコン | このデバイス |
| --- | --- | --- |
| macOS 13+ | `LanceRemote-<version>-arm64.dmg` / `-x86_64.dmg` | `LanceRemote-Viewer-<version>-mac-arm64.dmg` / `-x64.dmg` |
| Windows 10/11 | `LanceRemote-<version>-windows-x64-setup.exe` / `-arm64-setup.exe` | `LanceRemote-Viewer-<version>-win-<arch>.exe` |
| Debian, Ubuntu | `lance-remote-host_<version>_<arch>.deb`（Ubuntu 22.04 と Debian 12 は `_compat.deb`） | `LanceRemote-Viewer-<version>-linux-<arch>.deb` |
| RHEL, Rocky, Alma, Fedora | `lance-remote-host-<version>-1.<arch>.rpm` | `LanceRemote-Viewer-<version>-linux-<arch>.rpm` |
| Android | `LanceRemote-Android-PhoneControl-<version>.apk`（Android 13+） | `LanceRemote-Android-<version>.apk`（Android 9+） |
| iPhone, iPad | – | ブラウザでリモートのパソコンのアドレスを開きます |

`<version>` は Releases にある最新の番号です。Windows と Linux のパソコンは、ほとんどが `x64`（`amd64`、`x86_64`）です。Mac 用のファイルは、Apple シリコンなら `arm64`、Intel なら `x86_64` または `x64` です。

有料の証明書を使っていないため、初めてインストールするときに警告が表示されます。macOS では一度アプリを開いてから、「システム設定」→「プライバシーとセキュリティ」→「このまま開く」を選びます。Windows では「詳細情報」→「実行」を選びます。Android では、この提供元からのアプリのインストールを許可するか確認されます。

Android 用のファイルは 2 つあります。名前に `PhoneControl` が付いていないものは、ほかのデバイスに接続するだけのアプリです。通常はこちらで十分です。`PhoneControl` はそのスマートフォンを別のデバイスから操作できるアプリで、そのためにユーザー補助の権限を含みます。Google Play プロテクトは、ストア以外から入手したアプリにこの権限があるとインストールを止めます。有害なものが見つかったからではなく、権限が理由です。このスマートフォンを操作したい場合は、`PhoneControl` を上書きでインストールしてください。一覧はそのまま残ります。Play プロテクトに止められたときは、Play ストアの「Play プロテクトによるアプリのスキャン」を一時的にオフにしないとインストールできません。終わったら必ずオンに戻してください。

デスクトップアプリと Android アプリは、使っていないときに自動で更新されます。Android では最初に一度だけ許可します。Android 9〜11 では更新のたびに確認が必要です。リモートのパソコンの自動更新は初期設定でオフです。Mac と Windows では Lance Remote のアイコンのメニューでオンにできます。Linux 用の `.deb` と `.rpm` は、新しいバージョンがあることだけを知らせます。

## 初めての接続

1. リモートのパソコンで Lance Remote を起動します。Mac の場合は、画面収録とアクセシビリティを許可してください。Linux では普段のユーザーで実行します：`systemctl --user enable --now lance-remote-host.service`（詳しくは [linux/README.md](linux/README.md)）
2. このデバイスで Lance Remote Viewer を起動し、リモートのパソコンを選びます。スマートフォンでは、リモートのパソコンの Lance Remote ウィンドウにある QR コードを読み取ります。このデバイスが Mac の場合は、アクセシビリティだけを許可してください。

初期設定では、リモートのパソコンに接続できるのは、同じ Tailscale にあるデバイスだけです。パスワードはありません。初回起動時に同じ Tailscale にあるデバイスはそのまま接続でき、あとから加わったデバイスは最初に一度だけ許可が必要です。1 台のパソコンを同時に使えるのは 1 台のデバイスだけで、別のデバイスからは引き継いで使えます。詳しくは [SECURITY.md](SECURITY.md) をご覧ください。

## 見るだけにする

画面を見るだけのときは、ツールバーの「見るだけ」を押します。クリックやキー入力はリモートのパソコンに届かないため、うっかり操作してしまうことがありません。オフにするまで続きます。アプリではディスプレイごと、ブラウザではパソコン全体で記憶されます。自分の操作ミスを防ぐ機能で、ほかの人の操作を防ぐものではありません。

## Android スマートフォンをリモートで操作する

初期設定ではオフです。スマートフォンの Lance Remote で「設定」→「このスマートフォンの遠隔操作」を開いてスイッチをオンにし、Android のユーザー補助と通知で Lance Remote を許可してください。表示されたリンクを別のデバイスで開くか、QR コードを読み取ると接続できます。リンクにはアクセスコードが含まれるため、ほかの人に送らないでください。

- 画面を見て、タップ、スワイプ、文字入力ができます。日本語や韓国語の文字も送れます。
- 「画面の共有を許可」を一度押すと、滑らかに表示されます。それまでは 1 秒に 3 枚ほどです。
- PIN またはパスワードのロックは離れた場所から解除できます。解除した人が接続を終えると、再びロックされます。パターンには対応していないため、PIN に変更してください。
- スマートフォンを再起動したあとは、一度手元でロックを解除する必要があります。
- 銀行アプリやパスワードの画面は黒く表示されます。
- スマートフォンで Tailscale がオンになっている必要があります。リンクを開くデバイスでもオンにしてください。

## ショートカット

- **ウィンドウを閉じる、アプリを終了するショートカット（⌘W、⌘Q、Alt+F4、Ctrl+W）は、アプリで使えばリモートのパソコンにだけ届きます。** ブラウザではブラウザのタブが閉じることがあるため、アプリを使ってください。「見るだけ」のときは手元のパソコンで働きます。
- ⌘Tab、⌘Space、Alt+Tab、Windows キーを一時的に手元のパソコンで使うには、**Ctrl+Alt+Shift+F12** を押します。もう一度押すと、またリモートのパソコンに届きます。ウィンドウを閉じる、アプリを終了するショートカットは、その間もリモートのパソコンに届きます。ただし Linux では、その間に Alt+F4 を押すとアプリが閉じます。
- **Ctrl+Alt+Shift+M** を押すと、アプリのツールバーに移動します。
- Mac から Windows や Linux を操作するとき、⌘C と ⌘V は Ctrl+C と Ctrl+V として届きます。Linux のターミナルでは、コピーは ⇧⌘C、貼り付けは ⇧⌘V です。

## 終了と削除

- **Mac**：アイコンのメニューから終了すると、だれも接続できなくなります。削除するときは、ウィンドウで「リモートロック解除」をオフにして終了し、アプリをゴミ箱に入れます。
- **Windows**：「リモートロック解除」がオンの場合は、先にウィンドウでオフにしてから、アイコンのメニューで終了します。削除は「設定」→「アプリ」から行います。
- **Linux**：`systemctl --user disable --now lance-remote-host.service` で停止し、`apt remove` または `dnf remove` で削除します。

## ご意見

不具合やご要望は [Issue](https://github.com/DAWUNJUNG/lance-remote/issues) でお知らせください。プルリクエストは受け付けていません。

## ライセンス

TailRemote と同じ [AGPL-3.0](LICENSE) です。
