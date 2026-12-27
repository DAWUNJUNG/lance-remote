(function () {
  const I18N = {
    en: {
      pageTitle: 'TailRemoteX11 v2.5.1-x11.1 — Native Browser Remote Desktop for Linux X11 & Xorg',
      navArch: 'Architecture',
      navEngine: 'X11 Engine',
      navParity: 'Upstream Parity',
      navInstall: 'Install',
      heroEyebrow: 'PURE C11 NATIVE HOST · LINUX X11 / XORG / XRDP + WAYLAND',
      heroH1a: 'Your Linux X11 desktop,',
      heroH1b: 'streamed to any browser.',
      heroLede: 'No Electron. No viewer app. No cloud relay. TailRemoteX11 brings TailRemote\'s sub-megabyte P2P WebRTC remote desktop directly to existing <strong>Xorg</strong>, <strong>Xfce</strong>, <strong>i3/Openbox</strong>, and <strong>XRDP</strong> sessions—while keeping full upstream Wayland support.',
      ctaDownload: 'Download .deb Release',
      ctaInstall: 'Quick Install',
      ctaDocs: 'X11 Docs ↗',
      m1t: 'Zero-Copy',
      m1s: 'MIT-SHM + XDAMAGE',
      m2t: 'P2P WebRTC',
      m2s: 'Tailscale WireGuard / LAN',
      m3t: 'v2.5.1 Parity',
      m3s: 'Synced with upstream',
      m4t: '~0.5 MB',
      m4s: 'Pure C11, no Electron',
      hudConnected: 'Connected',
      xfceApps: 'Applications',
      dropReady: 'XDND Target Ready · Drop files directly',
      compatLabel: 'SUPPORTED ENVIRONMENTS',
      pipeEyebrow: 'LOW-LATENCY X11 PIPELINE',
      pipeH2: 'Engineered directly against X11 extensions.',
      pipeLead: 'No X11-to-VNC bridge, no FFmpeg subprocess, no Electron shell. Every stage runs in native C11 inside a single lightweight binary.',
      p1s: '01 · CAPTURE',
      p1h: 'MIT-SHM + XDAMAGE',
      p1p: 'Zero-copy shared memory capture with damage tracking and pixel-diff dedup. Still screens consume zero encode bandwidth.',
      p2s: '02 · ENCODE',
      p2h: 'Hardware & Software',
      p2p: 'Automatic NVENC or VA-API HEVC/H.264 acceleration with seamless runtime fallback to libx264 / OpenH264 on headless VMs.',
      p3s: '03 · TRANSPORT',
      p3h: 'TailRTC P2P',
      p3p: 'Custom pure-C11 WebRTC engine with TWCC congestion control, PipeWire Opus audio, and binary input/clipboard DataChannels.',
      p4s: '04 · VIEWER',
      p4h: 'Any Modern Browser',
      p4p: 'Hardware-decoded video on macOS, Windows, Linux, iPad, and iPhone—with touch controls, local cursor, and drag-and-drop.',
      featEyebrow: 'BUILT FOR REAL X11 WORKFLOWS',
      featH2: 'Every desktop detail adapted for X11.',
      featLead: 'Beyond basic screen capture—TailRemoteX11 implements the input, cursor, clipboard, drag-and-drop, and virtual display plumbing that makes a remote Linux session feel local.',
      f1tag: 'CAPTURE',
      f1h: 'Zero-Copy MIT-SHM, XDAMAGE & True Refresh Rates',
      f1p: 'Reads RandR 1.5 monitor geometry and real CRTC refresh rates (60/120/144Hz), falls back cleanly to root window attributes on single-monitor Xvfb/XRDP setups, and skips re-encoding unchanged frames via XDAMAGE + frame diffs. Supports dynamic FPS switching on the fly.',
      f2tag: 'CURSOR',
      f2h: 'Local-Latency Cursor Shape Sync',
      f2p: 'Classifies XFixes cursors by name and bitmap hash, pushing binary <code>0x11</code> shape updates so your browser renders crisp native cursors with zero stream latency.',
      f3tag: 'INPUT',
      f3h: 'XTest, UTF-8 IME & Pinch-to-Zoom',
      f3p: 'Injects physical evdev keys, pointer motion, smooth scroll, pinch magnify (Ctrl+wheel), and full <code>BIN_TEXT</code> UTF-8 strings—temporarily mapping missing Unicode keysyms cleanly.',
      f4tag: 'CLIPBOARD',
      f4h: 'Event-Driven Text, HTML, Files & PNGs',
      f4p: 'Uses XFixes selection notifications (no polling overhead, skipped when idle) to sync copied text, files, and PNG images to viewers, plus a direct X11 selection owner for rich HTML + plain text paste. Blocks KDE password-manager secrets.',
      f5tag: 'DRAG & DROP',
      f5h: 'Native XDND File Drops',
      f5p: 'Probes viewable X11 window stacking with <code>XdndAware</code> detection and delivers native <code>text/uri-list</code> drops straight into Thunar, Nautilus, Dolphin, and desktop apps.',
      f6tag: 'ISOLATED DESKTOP',
      f6h: 'On-Demand Private Xvfb Virtual Desktop',
      f6p: 'Need a custom resolution without touching your physical monitor or XRDP session? Launch a private managed <code>Xvfb + XFWM4 + xterm</code> server on demand—protected by a per-instance random MIT-MAGIC-COOKIE, private D-Bus bus, isolated clipboard watch, and automatic process-group cleanup.',
      cmpEyebrow: 'FULL UPSTREAM PARITY',
      cmpH2: 'Everything from TailRemote v2.5.1, plus X11.',
      cmpLead: 'TailRemoteX11 tracks upstream TailRemote cleanly—retaining Wayland, Portal, PipeWire, HDR10, and CLI tools while adding first-class X11 support.',
      thCap: 'Capability',
      thUp: 'Upstream TailRemote',
      thFork: 'TailRemoteX11 Fork',
      c1n: 'Wayland (Hyprland, Sway, GNOME, KDE)',
      c1u: 'Supported',
      c1f: 'Retained in full (v2.5.1)',
      c2n: 'X11 / Xorg / Xfce / XRDP Capture',
      c2u: 'Not supported',
      c2f: 'MIT-SHM zero-copy + XDAMAGE + RandR Hz',
      c3n: 'X11 Input & Cursor',
      c3u: 'Not supported',
      c3f: 'XTest + BIN_TEXT UTF-8 + 0x11 cursor sync',
      c4n: 'X11 Clipboard & File Drops',
      c4u: 'Wayland only',
      c4f: 'XFixes watch (text/HTML/files/PNG) + XDND v5',
      c5n: 'X11 Virtual Desktop',
      c5u: 'Wayland only',
      c5f: 'Private Xvfb + XFWM4 + isolated clipboard',
      c6n: 'Hardware + Software Video Encoding',
      c6u: 'NVENC / VA-API / x264',
      c6f: 'NVENC / VA-API / x264 / OpenH264',
      c7n: 'Direct LAN (mDNS), CLI & Wake-on-LAN',
      c7u: 'Included',
      c7f: 'Included (start / stop / direct / wake)',
      cmpNote: 'Note: Physical Xorg/XRDP display-mode resizing and the native Wayland Hub panel are intentionally disabled on X11. See <a href="https://github.com/iamcheyan/tailremotex11/blob/main/docs/X11.md" target="_blank" rel="noopener">docs/X11.md</a> for boundaries and security details.',
      instEyebrow: 'GET RUNNING IN 60 SECONDS',
      instH2: 'Install on your Linux host.',
      instLead: 'Download a prebuilt Debian/Ubuntu package from GitHub Releases, package for Arch Linux, or build directly from source.',
      tabDeb: 'Debian / Ubuntu (.deb)',
      tabRpm: 'Fedora / RHEL (.rpm)',
      tabArch: 'Arch Linux',
      tabTar: 'Universal (.tar.gz)',
      tabService: 'X11 systemd Service',
      tabSource: 'Build from Source',
      barDeb: 'Install latest release package (amd64 / arm64)',
      barRpm: 'Install Fedora / RHEL / openSUSE package (x86_64 / aarch64)',
      barArch: 'Install Arch Linux package (x86_64)',
      barTar: 'Universal Linux archive (x86_64 / aarch64)',
      barService: 'Run persistently with tailremote-x11.service',
      barSource: 'CMake + Ninja build & full test suite',
      copyBtn: 'Copy',
      copiedBtn: 'Copied ✓',
      closeEyebrow: 'OPEN SOURCE · AGPL-3.0',
      closeH2: 'Keep the Linux desktop you already love.',
      closeLead: 'Inspect the C11 source, grab the latest release, or report X11 / XRDP issues directly in the fork repository.',
      closeRelease: 'Latest Release ↗',
      closeIssue: 'Report X11 Issue',
      footMaint: '<strong>TailRemoteX11</strong> · Community X11 fork maintained by <a href="https://github.com/iamcheyan" target="_blank" rel="noopener">CHEYAN</a>',
      footSource: 'Fork Source',
      footGuide: 'X11 Guide',
      footSec: 'Security',
      footUp: 'Upstream TailRemote'
    },
    zh: {
      pageTitle: 'TailRemoteX11 v2.5.1-x11.1 — 面向 Linux X11 / Xorg 的浏览器原生远程桌面',
      navArch: '技术架构',
      navEngine: 'X11 深度适配',
      navParity: '上游特性对比',
      navInstall: '快速安装',
      heroEyebrow: '纯 C11 原生宿主机 · LINUX X11 / XORG / XRDP + WAYLAND',
      heroH1a: '把你的 Linux X11 桌面，',
      heroH1b: '直接串流到任意浏览器。',
      heroLede: '无需 Electron，无需安装客户端，无需云端中转。TailRemoteX11 将 TailRemote 不足 1 MB 的点对点 WebRTC 远程桌面完整带到 <strong>Xorg</strong>、<strong>Xfce</strong>、<strong>i3/Openbox</strong> 与 <strong>XRDP</strong> 桌面，并完整保留上游 Wayland 支持。',
      ctaDownload: '下载 .deb 安装包',
      ctaInstall: '快速安装',
      ctaDocs: 'X11 文档 ↗',
      m1t: '零拷贝捕获',
      m1s: 'MIT-SHM + XDAMAGE',
      m2t: 'P2P WebRTC',
      m2s: 'Tailscale WireGuard / 局域网',
      m3t: '同步上游 v2.5.1',
      m3s: '完整保留 Wayland 全特性',
      m4t: '~0.5 MB',
      m4s: '纯 C11 实现，无 Electron',
      hudConnected: '已连接',
      xfceApps: '应用程序',
      dropReady: 'XDND 拖放就绪 · 直接拖入文件',
      compatLabel: '支持的桌面环境',
      pipeEyebrow: '低延迟 X11 串流管线',
      pipeH2: '直接基于 X11 原生扩展构建。',
      pipeLead: '不套壳 VNC，不拉起 FFmpeg 子进程，不打包 Electron。从屏幕捕获到 WebRTC 传输，全部在单一轻量 C11 二进制中原生完成。',
      p1s: '01 · 屏幕捕获',
      p1h: 'MIT-SHM + XDAMAGE',
      p1p: '零拷贝共享内存捕获，配合 XDAMAGE 脏区事件与帧差去重，静止桌面零编码带宽消耗。',
      p2s: '02 · 视频编码',
      p2h: '硬件加速 + 软编兜底',
      p2p: '自动调用 NVENC / VA-API 硬件编解码 HEVC/H.264，无 GPU 虚拟机自动平滑回退 libx264 / OpenH264。',
      p3s: '03 · 点对点传输',
      p3h: 'TailRTC 纯 C 引擎',
      p3p: '自研纯 C11 WebRTC 栈，支持 TWCC 拥塞控制、PipeWire Opus 音频以及二进制输入/剪贴板通道。',
      p4s: '04 · 浏览器直连',
      p4h: '任意现代浏览器',
      p4p: '在 macOS、Windows、Linux、iPad 与手机浏览器硬件解码播放，自带触控、本地光标与文件拖放。',
      featEyebrow: '专为真实 X11 桌面打磨',
      featH2: '每一处桌面细节，都针对 X11 深度适配。',
      featLead: '不止是把画面传出去——TailRemoteX11 补齐了输入法、本地光标、双向剪贴板、原生文件拖放与独立虚拟桌面，让远程 Linux 桌面像本地一样顺手。',
      f1tag: '屏幕捕获',
      f1h: '零拷贝 MIT-SHM、XDAMAGE 与真实刷新率',
      f1p: '通过 RandR 1.5 枚举多显示器并读取 CRTC 真实刷新率（60/120/144Hz），单屏 Xvfb/XRDP 自动回退根窗口几何；结合 XDAMAGE 增量事件与动态 FPS 切换，流畅且省资源。',
      f2tag: '本地光标',
      f2h: '零延迟光标形态同步（0x11）',
      f2p: '通过 XFixes 读取光标名称与位图哈希，推送二进制 <code>0x11</code> 光标形态，让浏览器本地渲染清晰光标，告别画面流光标拖影。',
      f3tag: '输入体验',
      f3h: 'XTest、UTF-8 输入法与双指缩放',
      f3p: '支持物理 evdev 键码、鼠标、平滑滚轮、触控板双指缩放（Ctrl+滚轮），以及完整 <code>BIN_TEXT</code> UTF-8 文本注入（自动临时映射键盘布局外字符）。',
      f4tag: '双向剪贴板',
      f4h: '事件驱动：文本、富文本 HTML、文件与 PNG',
      f4p: '基于 XFixes 选择通知事件驱动（零轮询开销，无连接时跳过读取），支持纯文本、富文本 HTML、复制的文件与 PNG 图片双向同步，并自动过滤 KDE 密码管理器敏感内容。',
      f5tag: '文件拖放',
      f5h: '原生 XDND v5 拖放投递',
      f5p: '实时探测可见 X11 窗口层级与 <code>XdndAware</code> 属性，从浏览器拖入文件可直接投递到 Thunar、Nautilus、Dolphin 及各类 X11 应用窗口。',
      f6tag: '独立虚拟桌面',
      f6h: '按需拉起隔离的 Xvfb 虚拟桌面',
      f6p: '想自定义分辨率又不想改动现有物理显示器或 XRDP 会话？按需启动独立的 <code>Xvfb + XFWM4 + xterm</code> 虚拟桌面，自带随机 MIT-MAGIC-COOKIE、独立 D-Bus、独立剪贴板监听与退出自动清理。',
      cmpEyebrow: '完整保留上游能力',
      cmpH2: 'TailRemote v2.5.1 全特性 + 一等公民 X11。',
      cmpLead: 'TailRemoteX11 紧跟上游 TailRemote v2.5.1，保留全部 Wayland / Portal / PipeWire / HDR10 / CLI 能力，并在此基础上完整扩展 X11 后端。',
      thCap: '能力模块',
      thUp: '上游 TailRemote',
      thFork: 'TailRemoteX11 分支',
      c1n: 'Wayland（Hyprland / Sway / GNOME / KDE）',
      c1u: '原生支持',
      c1f: '完整保留（同步至 v2.5.1）',
      c2n: 'X11 / Xorg / Xfce / XRDP 桌面捕获',
      c2u: '不支持',
      c2f: '零拷贝 MIT-SHM + XDAMAGE + RandR 真实刷新率',
      c3n: 'X11 键鼠输入与光标同步',
      c3u: '不支持',
      c3f: 'XTest + BIN_TEXT UTF-8 + 0x11 光标形态同步',
      c4n: 'X11 双向剪贴板与文件拖放',
      c4u: '仅 Wayland',
      c4f: 'XFixes 事件监听（文本/HTML/文件/PNG）+ XDND v5',
      c5n: 'X11 独立虚拟桌面',
      c5u: '仅 Wayland',
      c5f: '独立 Xvfb + XFWM4 + 隔离剪贴板监听',
      c6n: '硬件 + 软件视频编码',
      c6u: 'NVENC / VA-API / x264',
      c6f: 'NVENC / VA-API / x264 / OpenH264',
      c7n: '局域网直连（mDNS）、CLI 与网络唤醒',
      c7u: '已内置',
      c7f: '完整保留（start / stop / direct / wake）',
      cmpNote: '说明：X11 后端刻意禁用物理显示器分辨率修改与原生 Wayland Hub 面板，避免破坏现有 Xorg/XRDP 会话。详见 <a href="https://github.com/iamcheyan/tailremotex11/blob/main/docs/X11.md" target="_blank" rel="noopener">docs/X11.md</a>。',
      instEyebrow: '60 秒快速部署',
      instH2: '安装到你的 Linux 宿主机。',
      instLead: '可直接从 GitHub Releases 下载预编译的 Debian/Ubuntu `.deb` 包、使用 Arch PKGBUILD 打包，或从源码构建。',
      tabDeb: 'Debian / Ubuntu (.deb)',
      tabRpm: 'Fedora / RHEL (.rpm)',
      tabArch: 'Arch Linux',
      tabTar: '通用 Linux (.tar.gz)',
      tabService: 'X11 systemd 服务',
      tabSource: '从源码编译',
      barDeb: '安装最新版 Debian / Ubuntu 包（amd64 / arm64）',
      barRpm: '安装最新版 Fedora / RHEL / openSUSE 包（x86_64 / aarch64）',
      barArch: '安装最新版 Arch Linux 预编译包（x86_64）',
      barTar: '通用 Linux 压缩包（任意发行版，x86_64 / aarch64）',
      barService: '通过 tailremote-x11.service 后台常驻运行',
      barSource: 'CMake + Ninja 编译与全量测试',
      copyBtn: '复制',
      copiedBtn: '已复制 ✓',
      closeEyebrow: '开源协议 · AGPL-3.0',
      closeH2: '保留你最熟悉的 Linux 桌面环境。',
      closeLead: '欢迎查看纯 C11 源码、下载最新版本，或在 fork 仓库提交 X11 / XRDP 相关的 Issue 与建议。',
      closeRelease: '下载最新版本 ↗',
      closeIssue: '反馈 X11 问题',
      footMaint: '<strong>TailRemoteX11</strong> · 社区维护的 X11 分支，维护者 <a href="https://github.com/iamcheyan" target="_blank" rel="noopener">CHEYAN</a>',
      footSource: 'Fork 源码',
      footGuide: 'X11 使用指南',
      footSec: '安全说明',
      footUp: '上游 TailRemote'
    },
    ja: {
      pageTitle: 'TailRemoteX11 v2.5.1-x11.1 — Linux X11 / Xorg 向けブラウザネイティブ遠隔デスクトップ',
      navArch: 'アーキテクチャ',
      navEngine: 'X11 最適化',
      navParity: '上流との比較',
      navInstall: 'インストール',
      heroEyebrow: '純 C11 ネイティブホスト · LINUX X11 / XORG / XRDP + WAYLAND',
      heroH1a: 'いつもの Linux X11 デスクトップを、',
      heroH1b: 'どのブラウザからでも。',
      heroLede: 'Electron 不要、専用アプリ不要、クラウド中継なし。TailRemoteX11 は TailRemote の超軽量 P2P WebRTC リモートデスクトップを既存の <strong>Xorg</strong>・<strong>Xfce</strong>・<strong>i3/Openbox</strong>・<strong>XRDP</strong> 環境へもたらし、上流の Wayland 機能もそのまま維持します。',
      ctaDownload: '.deb パッケージを入手',
      ctaInstall: 'クイック導入',
      ctaDocs: 'X11 ガイド ↗',
      m1t: 'ゼロコピー取得',
      m1s: 'MIT-SHM + XDAMAGE',
      m2t: 'P2P WebRTC',
      m2s: 'Tailscale WireGuard / LAN',
      m3t: 'v2.5.1 上流追従',
      m3s: 'Wayland 全機能を維持',
      m4t: '~0.5 MB',
      m4s: '純 C11 実装・非 Electron',
      hudConnected: '接続中',
      xfceApps: 'アプリケーション',
      dropReady: 'XDND ドロップ対応 · ファイルを直接ドロップ',
      compatLabel: '対応デスクトップ環境',
      pipeEyebrow: '低遅延 X11 パイプライン',
      pipeH2: 'X11 拡張 API に直接最適化した設計。',
      pipeLead: 'VNC 変換も FFmpeg 子プロセスも Electron も不要。画面キャプチャから WebRTC 送信まで単一の軽量 C11 バイナリで完結します。',
      p1s: '01 · キャプチャ',
      p1h: 'MIT-SHM + XDAMAGE',
      p1p: 'ゼロコピー共有メモリ取得と XDAMAGE 差分検知・フレーム重複排除により、静止画面ではエンコード帯域を消費しません。',
      p2s: '02 · エンコード',
      p2h: 'ハードウェア & ソフトウェア',
      p2p: 'NVENC / VA-API による HEVC/H.264 ハードウェア加速に対応し、GPU なしの仮想マシンでは libx264 / OpenH264 へ自動フォールバックします。',
      p3s: '03 · 転送',
      p3h: 'TailRTC P2P',
      p3p: '独自 C11 WebRTC スタックで TWCC 輻輳制御、PipeWire Opus 音声、バイナリ入力・クリップボード DataChannel を実現。',
      p4s: '04 · ビューア',
      p4h: 'あらゆる最新ブラウザ',
      p4p: 'macOS・Windows・Linux・iPad・iPhone のブラウザでハードウェアデコード再生。タッチ操作・ローカルカーソル・D&D に対応。',
      featEyebrow: '実用的な X11 デスクトップ体験',
      featH2: 'X11 環境の細部まで徹底的に最適化。',
      featLead: '単なる画面転送ではありません。日本語 IME 入力、カーソル形状同期、双方向クリップボード、ネイティブ D&D、仮想デスクトップまで X11 でネイティブに動作します。',
      f1tag: 'キャプチャ',
      f1h: 'ゼロコピー MIT-SHM・XDAMAGE・実リフレッシュレート',
      f1p: 'RandR 1.5 でマルチモニタ構成と CRTC の実リフレッシュレート（60/120/144Hz）を取得。単一画面 Xvfb/XRDP にも対応し、XDAMAGE と動的 FPS 切替で高効率に動作します。',
      f2tag: 'カーソル',
      f2h: 'ローカル低遅延カーソル形状同期（0x11）',
      f2p: 'XFixes カーソル名とビットマップハッシュから形状を判定し、バイナリ <code>0x11</code> で同期。ブラウザ側で鮮明なネイティブカーソルを遅延なく描画します。',
      f3tag: '入力',
      f3h: 'XTest・UTF-8 IME・ピンチズーム対応',
      f3p: '物理 evdev キー、ポインタ、スムーズスクロール、ピンチズーム（Ctrl+ホイール）、さらに <code>BIN_TEXT</code> による UTF-8 テキスト入力（レイアウト外文字の一時マップ対応）を実装。',
      f4tag: 'クリップボード',
      f4h: 'イベント駆動のテキスト・HTML・ファイル・PNG 同期',
      f4p: 'XFixes 選択通知によるイベント駆動監視（ポーリング不要・未接続時スキップ）でテキスト・ファイル・PNG 画像を同期し、リッチ HTML+プレーンテキストの直接貼り付けにも対応。KDE パスワード保護ヒントも遮断します。',
      f5tag: 'ドラッグ＆ドロップ',
      f5h: 'ネイティブ XDND v5 ファイルドロップ',
      f5p: '可視 X11 ウィンドウと <code>XdndAware</code> を判定し、ブラウザから Thunar・Nautilus・Dolphin などのアプリへ <code>text/uri-list</code> を直接ドロップできます。',
      f6tag: '独立仮想デスクトップ',
      f6h: 'オンデマンド Xvfb プライベートデスクトップ',
      f6p: '物理モニタや XRDP の解像度を変えずに専用画面が欲しいときは <code>Xvfb + XFWM4 + xterm</code> をオンデマンド起動。専用 MIT-MAGIC-COOKIE・分離 D-Bus・独立クリップボード監視・終了時自動クリーンアップを備えています。',
      cmpEyebrow: '上流 v2.5.1 の全機能を継承',
      cmpH2: 'TailRemote v2.5.1 の全機能 + X11 フル対応。',
      cmpLead: 'TailRemoteX11 は上流 TailRemote v2.5.1 と同期しつつ、Wayland・Portal・PipeWire・HDR10・CLI 機能をそのまま維持した上で X11 を統合しています。',
      thCap: '機能',
      thUp: '上流 TailRemote',
      thFork: 'TailRemoteX11 フォーク',
      c1n: 'Wayland（Hyprland / Sway / GNOME / KDE）',
      c1u: '対応',
      c1f: '完全維持（v2.5.1 同期済み）',
      c2n: 'X11 / Xorg / Xfce / XRDP キャプチャ',
      c2u: '非対応',
      c2f: 'ゼロコピー MIT-SHM + XDAMAGE + RandR 実 Hz',
      c3n: 'X11 入力・カーソル同期',
      c3u: '非対応',
      c3f: 'XTest + BIN_TEXT UTF-8 + 0x11 カーソル同期',
      c4n: 'X11 クリップボード・ファイル D&D',
      c4u: 'Wayland のみ',
      c4f: 'XFixes 監視（テキスト/HTML/ファイル/PNG）+ XDND v5',
      c5n: 'X11 仮想デスクトップ',
      c5u: 'Wayland のみ',
      c5f: '独立 Xvfb + XFWM4 + 分離クリップボード監視',
      c6n: 'ハードウェア + ソフトウェアエンコード',
      c6u: 'NVENC / VA-API / x264',
      c6f: 'NVENC / VA-API / x264 / OpenH264',
      c7n: 'Direct LAN (mDNS)・CLI・Wake-on-LAN',
      c7u: '標準搭載',
      c7f: '完全維持（start / stop / direct / wake）',
      cmpNote: '注記：既存の Xorg/XRDP 環境を壊さないため、X11 では物理ディスプレイの解像度変更および Wayland Hub パネルは無効化されています。詳細は <a href="https://github.com/iamcheyan/tailremotex11/blob/main/docs/X11.md" target="_blank" rel="noopener">docs/X11.md</a> をご覧ください。',
      instEyebrow: '60 秒でセットアップ',
      instH2: 'Linux ホストにインストール。',
      instLead: 'GitHub Releases のビルド済み Debian/Ubuntu `.deb` パッケージ、Arch Linux PKGBUILD、またはソースビルドから導入できます。',
      tabDeb: 'Debian / Ubuntu (.deb)',
      tabRpm: 'Fedora / RHEL (.rpm)',
      tabArch: 'Arch Linux',
      tabTar: '汎用 Linux (.tar.gz)',
      tabService: 'X11 systemd サービス',
      tabSource: 'ソースからビルド',
      barDeb: 'Debian / Ubuntu 向けパッケージを導入（amd64 / arm64）',
      barRpm: 'Fedora / RHEL / openSUSE 向け RPM を導入（x86_64 / aarch64）',
      barArch: 'Arch Linux 向けビルド済みパッケージを導入（x86_64）',
      barTar: '汎用 Linux アーカイブ（x86_64 / aarch64）',
      barService: 'tailremote-x11.service で常駐起動',
      barSource: 'CMake + Ninja ビルド & 全テスト実行',
      copyBtn: 'コピー',
      copiedBtn: 'コピー完了 ✓',
      closeEyebrow: 'オープンソース · AGPL-3.0',
      closeH2: '使い慣れた Linux デスクトップをそのまま。',
      closeLead: '純 C11 ソースコードの確認、最新版のダウンロード、X11 / XRDP に関する Issue 報告はこちらから。',
      closeRelease: '最新リリース ↗',
      closeIssue: 'X11 の問題を報告',
      footMaint: '<strong>TailRemoteX11</strong> · コミュニティ X11 フォーク（メンテナ：<a href="https://github.com/iamcheyan" target="_blank" rel="noopener">CHEYAN</a>）',
      footSource: 'フォークのソース',
      footGuide: 'X11 ガイド',
      footSec: 'セキュリティ',
      footUp: '上流 TailRemote'
    }
  };

  const MODES = {
    xorg: {
      display: 'DP-1 · 2560×1440@120Hz',
      codec: 'VA-API H.265 · 3.8 ms',
      backend: 'X11 · MIT-SHM + XDAMAGE',
      title: 'terminal — DISPLAY=:0',
      cmd: 'TAILREMOTE_BACKEND=x11 tailremote up',
      l1: '[x11] RandR 1.5: DP-1 2560x1440 @ 120Hz',
      l2: '[capture] MIT-SHM zero-copy + XDAMAGE',
      l3: '✓ Ready · https://dev-box.tailnet.ts.net:7443',
      crumb: '/home/tetsuya/Drops',
      url: 'https://dev-box.tailnet.ts.net:7443'
    },
    xrdp: {
      display: 'x11-screen-0 · 1920×1080@60Hz',
      codec: 'x264 SW H.264 · 6.2 ms',
      backend: 'XRDP · MIT-SHM + Frame Diff',
      title: 'terminal — DISPLAY=:10.0',
      cmd: 'TAILREMOTE_BACKEND=x11 DISPLAY=:10 tailremote up',
      l1: '[x11] XRDP root geometry: 1920x1080',
      l2: '[encoder] Headless VM — libx264 fallback',
      l3: '✓ Ready · https://xrdp-vm.tailnet.ts.net:7443',
      crumb: '/home/tetsuya/XRDP-Drops',
      url: 'https://xrdp-vm.tailnet.ts.net:7443'
    },
    xvfb: {
      display: 'tailremote-xvfb · 1920×1080@60Hz',
      codec: 'VA-API H.264 · 4.1 ms',
      backend: 'Xvfb Private · XFWM4 + Cookie',
      title: 'xterm — tailremote-xvfb (:99)',
      cmd: 'POST /api/displays/virtual 1920x1080',
      l1: '[xvfb] Private MIT-MAGIC-COOKIE + D-Bus',
      l2: '[clipboard] Isolated XFixes watch on :99',
      l3: '✓ Virtual desktop live (physical screen untouched)',
      crumb: '/tmp/tailremote-xvfb/Drops',
      url: 'https://dev-box.tailnet.ts.net:7443/#virtual'
    }
  };

  let currentLang = 'en';

  function detectLang() {
    try {
      const saved = localStorage.getItem('tr_x11_lang');
      if (saved && I18N[saved]) return saved;
    } catch (_) {}
    const nav = (navigator.language || 'en').toLowerCase();
    if (nav.startsWith('zh')) return 'zh';
    if (nav.startsWith('ja')) return 'ja';
    return 'en';
  }

  function applyLang(lang) {
    if (!I18N[lang]) lang = 'en';
    currentLang = lang;
    const dict = I18N[lang];
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
    document.title = dict.pageTitle;
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.dataset.i18n;
      if (dict[key] !== undefined) el.textContent = dict[key];
    });
    document.querySelectorAll('[data-i18n-html]').forEach(el => {
      const key = el.dataset.i18nHtml;
      if (dict[key] !== undefined) el.innerHTML = dict[key];
    });
    document.querySelectorAll('.lang-btn').forEach(btn => {
      const active = btn.dataset.lang === lang;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    try {
      localStorage.setItem('tr_x11_lang', lang);
    } catch (_) {}
  }

  document.querySelectorAll('.lang-btn').forEach(btn => {
    btn.addEventListener('click', () => applyLang(btn.dataset.lang));
  });

  const viewport = document.querySelector('.viewport');
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const m = MODES[btn.dataset.mode];
      if (!m) return;
      document.querySelectorAll('.mode-btn').forEach(b => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
      });
      viewport.dataset.activeMode = btn.dataset.mode;
      document.getElementById('hud-display').textContent = m.display;
      document.getElementById('hud-codec').textContent = m.codec;
      document.getElementById('hud-backend').textContent = m.backend;
      document.getElementById('term-title').textContent = m.title;
      document.getElementById('term-cmd').textContent = m.cmd;
      document.getElementById('term-line-1').textContent = m.l1;
      document.getElementById('term-line-2').textContent = m.l2;
      document.getElementById('term-line-3').textContent = m.l3;
      document.getElementById('thunar-crumb').textContent = m.crumb;
      document.getElementById('addr-url').textContent = m.url;
    });
  });

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
      });
      document.querySelectorAll('.tab-panel').forEach(p => {
        p.classList.toggle('active', p.dataset.panel === tab);
      });
    });
  });

  document.querySelectorAll('.copy-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const el = document.getElementById(btn.dataset.copy);
      if (!el) return;
      try {
        await navigator.clipboard.writeText(el.innerText);
        btn.textContent = I18N[currentLang].copiedBtn;
        btn.classList.add('copied');
        setTimeout(() => {
          btn.textContent = I18N[currentLang].copyBtn;
          btn.classList.remove('copied');
        }, 1600);
      } catch (_) {}
    });
  });

  applyLang(detectLang());

  /* Live-sync latest GitHub Release tag so version badge, title, and install
   * commands stay current even between static Pages deployments. */
  (function syncLatestRelease() {
    const applyTag = (tag) => {
      if (!tag || !/^v\d+\.\d+\.\d+-x11\.\d+$/.test(tag)) return;
      const ver = tag.slice(1);
      const upstream = 'v' + ver.split('-x11.')[0];
      const archVer = ver.replace(/-/g, '_');
      const badge = document.querySelector('.badge-pill');
      if (badge) badge.textContent = tag;
      Object.values(I18N).forEach(dict => {
        Object.keys(dict).forEach(k => {
          if (typeof dict[k] === 'string') {
            dict[k] = dict[k]
              .replace(/v\d+\.\d+\.\d+-x11\.\d+/g, tag)
              .replace(/v\d+\.\d+\.\d+(?!-x11)/g, upstream);
          }
        });
      });
      document.querySelectorAll('#code-deb, #code-rpm, #code-arch, #code-tar').forEach(el => {
        el.innerHTML = el.innerHTML
          .replace(/v\d+\.\d+\.\d+-x11\.\d+/g, tag)
          .replace(/([^v0-9]|^)\d+\.\d+\.\d+-x11\.\d+(?![0-9])/g, '$1' + ver)
          .replace(/([^0-9]|^)\d+\.\d+\.\d+_x11\.\d+(?![0-9])/g, '$1' + archVer);
      });
      applyLang(currentLang);
    };
    try {
      const cached = sessionStorage.getItem('tr_x11_latest_tag');
      if (cached) { applyTag(cached); return; }
    } catch (_) {}
    fetch('https://api.github.com/repos/iamcheyan/tailremotex11/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' }
    })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (data && data.tag_name) {
          try { sessionStorage.setItem('tr_x11_latest_tag', data.tag_name); } catch (_) {}
          applyTag(data.tag_name);
        }
      })
      .catch(() => {});
  })();
})();
