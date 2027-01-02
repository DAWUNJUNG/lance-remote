import Foundation

extension AppLanguage {
    // Newline-delimited UTF-8 localization tables (one key list and one value block per language).
    static let strings: [String: [String: String]] = {
        let keys = rawKeys.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var result: [String: [String: String]] = [:]
        result.reserveCapacity(rawTables.count)
        for (code, block) in rawTables {
            let values = block.split(separator: "\n", omittingEmptySubsequences: false)
            var table: [String: String] = [:]
            table.reserveCapacity(keys.count + extraStrings["en"]!.count)
            for (key, value) in zip(keys, values) {
                table[key] = String(value)
            }
            table.merge(extraStrings[code] ?? [:]) { current, _ in current }
            result[code] = table
        }
        return result
    }()

    /// Errors and the language menu. A language without a text of its own falls back to English in AppLanguage.t.
    private static let extraStrings: [String: [String: String]] = [
        "en": [
            "gate.menu": "Devices That May Connect",
            "gate.askFirst": "Ask About New Devices",
            "gate.remove": "Remove “{name}”?",
            "gate.removeBody": "It can’t connect to this Mac any more until you allow it again. If it is connected now, it is disconnected.",
            "gate.keep": "Keep",
            "gate.removeButton": "Remove",
            "gate.title": "A new device wants to control this Mac",
            "gate.body": "“{name}” is asking. It shows the number {number}. Allow it only if it is your device and shows the same number.",
            "gate.refuse": "Don’t Allow",
            "gate.allow": "Allow",
            "menu.language": "Language",
            "menu.languageAuto": "Automatic (macOS language)",
            "direct.noInterface": "No active network connection",
            "direct.firewallHelp": "Click Allow when macOS asks whether Lance Remote may accept incoming connections.",
            "devices.errorTitle": "Could not load devices",
            "update.checkFailedTitle": "Update check failed",
            "alert.openFailed": "Could not open {name}",
            "alert.checkTailscale": "Check that both devices are connected to Tailscale.",
            "alert.launchAtLoginFailed": "Could not update Launch at Login",
            "alert.remoteUnlockFailed": "Could not update Remote Unlock",
            "alert.launchAtLoginSummary": "macOS could not update the login item for Lance Remote.",
            "alert.remoteUnlockSummary": "macOS could not update the Remote Unlock background service.",
            "alert.loginItemRequiresApproval": "Enable Lance Remote under Allow in the Background (or Background App Activity) in System Settings → General → Login Items & Extensions, then try again.",
            "ai.directFailed": "Direct network couldn’t start on this port.",
            "ai.tailscaleFailed": "Tailscale connection hit an unexpected issue.",
            "tailscale.tunRequired": "Tailscale requires TUN mode (userspace unsupported).",
            "ai.updateFailed": "Couldn’t complete the update.",
            "perm.screenAudioName": "Screen & System Audio Recording",
            "tailscale.connect": "Connect to Tailscale.",
            "tailscale.reconnecting": "Tailscale is reconnecting…",
            "tailscale.open": "Open Tailscale",
            "host.portConflict": "Another program (or another Lance Remote) is using port {port}. Quit it first.",
        ],
        "ko": [
            "gate.menu": "연결할 수 있는 기기",
            "gate.askFirst": "새 기기는 먼저 묻기",
            "gate.remove": "‘{name}’ 기기를 뺄까요?",
            "gate.removeBody": "다시 허용하기 전에는 이 Mac에 연결할 수 없어요. 지금 연결되어 있다면 바로 끊겨요.",
            "gate.keep": "그대로 두기",
            "gate.removeButton": "빼기",
            "gate.title": "새 기기가 이 Mac을 조종하려고 해요",
            "gate.body": "‘{name}’에서 연결하려고 해요. 그 기기에 보이는 숫자는 {number}예요. 내 기기이고 숫자가 같을 때만 허용해 주세요.",
            "gate.refuse": "허용 안 함",
            "gate.allow": "허용",
            "menu.language": "언어",
            "menu.languageAuto": "자동 (macOS 언어)",
            "direct.noInterface": "연결된 네트워크가 없어요",
            "direct.firewallHelp": "Lance Remote로 들어오는 연결을 허용할지 macOS가 물으면 ‘허용’을 눌러 주세요.",
            "devices.errorTitle": "기기 목록을 불러오지 못했어요",
            "update.checkFailedTitle": "업데이트를 확인하지 못했어요",
            "alert.openFailed": "{name}에 연결하지 못했어요",
            "alert.checkTailscale": "두 기기가 모두 Tailscale에 연결되어 있는지 확인해 주세요.",
            "alert.launchAtLoginFailed": "로그인 시 실행을 바꾸지 못했어요",
            "alert.remoteUnlockFailed": "원격 잠금 해제를 켜려면 허용이 필요해요",
            "alert.launchAtLoginSummary": "macOS가 Lance Remote의 로그인 항목을 바꾸지 못했어요.",
            "alert.remoteUnlockSummary": "macOS가 원격 잠금 해제 도우미를 바꾸지 못했어요.",
            "alert.loginItemRequiresApproval": "시스템 설정 → 일반 → 로그인 항목 및 확장 프로그램의 ‘앱 백그라운드 활동’에서 Lance Remote를 켠 다음, 다시 눌러 주세요.",
            "ai.directFailed": "이 포트로 직접 연결을 시작하지 못했어요.",
            "ai.tailscaleFailed": "Tailscale 연결에 문제가 생겼어요.",
            "tailscale.tunRequired": "Tailscale을 TUN 방식으로 실행해야 해요. (userspace 방식은 쓸 수 없어요.)",
            "ai.updateFailed": "업데이트를 마치지 못했어요.",
            "perm.screenAudioName": "화면 및 시스템 오디오 녹음",
            "tailscale.connect": "Tailscale에 먼저 연결해 주세요.",
            "tailscale.reconnecting": "Tailscale에 다시 연결하고 있어요…",
            "tailscale.open": "Tailscale 열기",
            "host.portConflict": "다른 프로그램(또는 다른 Lance Remote)이 {port}번 포트를 쓰고 있어요. 그 프로그램을 먼저 종료해 주세요.",
        ],
        "ja": [
            "gate.menu": "接続できるデバイス",
            "gate.askFirst": "新しいデバイスは確認する",
            "gate.remove": "「{name}」を削除しますか？",
            "gate.removeBody": "もう一度許可するまで、この Mac に接続できません。接続中の場合はすぐに切れます。",
            "gate.keep": "残す",
            "gate.removeButton": "削除",
            "gate.title": "新しいデバイスがこの Mac を操作しようとしています",
            "gate.body": "「{name}」が接続しようとしています。そのデバイスには {number} と表示されています。自分のデバイスで、数字が同じときだけ許可してください。",
            "gate.refuse": "許可しない",
            "gate.allow": "許可",
            "menu.language": "言語",
            "menu.languageAuto": "自動 (macOS の言語)",
            "direct.noInterface": "ネットワークに接続されていません",
            "direct.firewallHelp": "Lance Remote への受信接続を許可するか macOS に聞かれたら、「許可」を押してください。",
            "devices.errorTitle": "デバイスを読み込めませんでした",
            "update.checkFailedTitle": "アップデートを確認できませんでした",
            "alert.openFailed": "{name} に接続できませんでした",
            "alert.checkTailscale": "両方のデバイスが Tailscale に接続されているか確認してください。",
            "alert.launchAtLoginFailed": "「ログイン時に起動」を変更できませんでした",
            "alert.remoteUnlockFailed": "リモートロック解除を使うには許可が必要です",
            "alert.launchAtLoginSummary": "macOS が Lance Remote のログイン項目を変更できませんでした。",
            "alert.remoteUnlockSummary": "macOS がリモートロック解除のバックグラウンドサービスを変更できませんでした。",
            "alert.loginItemRequiresApproval": "システム設定 → 一般 → ログイン項目と機能拡張の「アプリのバックグラウンドでのアクティビティ」で Lance Remote をオンにしてから、もう一度お試しください。",
            "ai.directFailed": "このポートで直接接続を開始できませんでした。",
            "ai.tailscaleFailed": "Tailscale の接続で問題が発生しました。",
            "tailscale.tunRequired": "Tailscale は TUN モードで実行する必要があります (userspace モードは使えません)。",
            "ai.updateFailed": "アップデートを完了できませんでした。",
            "perm.screenAudioName": "画面収録とシステムオーディオ録音",
            "tailscale.connect": "Tailscale に接続してください。",
            "tailscale.reconnecting": "Tailscale に再接続中…",
            "tailscale.open": "Tailscale を開く",
            "host.portConflict": "ポート {port} は別のアプリが使用中です。先に終了してください。",
        ],
        "zh-Hans": [
            "gate.menu": "可连接的设备",
            "gate.askFirst": "新设备先询问",
            "gate.remove": "移除“{name}”？",
            "gate.removeBody": "再次允许之前，它无法连接这台 Mac。如果正在连接，会立即断开。",
            "gate.keep": "保留",
            "gate.removeButton": "移除",
            "gate.title": "有新设备想控制这台 Mac",
            "gate.body": "“{name}”正在请求连接，该设备上显示数字 {number}。仅当它是你的设备且数字相同时才允许。",
            "gate.refuse": "不允许",
            "gate.allow": "允许",
            "menu.language": "语言",
            "menu.languageAuto": "自动（跟随 macOS）",
            "direct.noInterface": "没有可用的网络连接",
            "direct.firewallHelp": "当 macOS 询问是否允许 Lance Remote 接受传入连接时，请点击“允许”。",
            "devices.errorTitle": "无法加载设备",
            "update.checkFailedTitle": "检查更新失败",
            "alert.openFailed": "无法连接到 {name}",
            "alert.checkTailscale": "请确认两台设备都已连接到 Tailscale。",
            "alert.launchAtLoginFailed": "无法更改“登录时启动”",
            "alert.remoteUnlockFailed": "远程解锁需要先允许",
            "alert.launchAtLoginSummary": "macOS 无法更改 Lance Remote 的登录项。",
            "alert.remoteUnlockSummary": "macOS 无法更改远程解锁的后台服务。",
            "alert.loginItemRequiresApproval": "请在“系统设置 → 通用 → 登录项与扩展”的“App 后台活动”中打开 Lance Remote，然后重试。",
            "ai.directFailed": "无法在此端口启动直接连接。",
            "ai.tailscaleFailed": "Tailscale 连接出现问题。",
            "tailscale.tunRequired": "Tailscale 需要以 TUN 模式运行（不支持 userspace 模式）。",
            "ai.updateFailed": "无法完成更新。",
            "perm.screenAudioName": "录屏与系统录音",
            "tailscale.connect": "请先连接 Tailscale。",
            "tailscale.reconnecting": "正在重新连接 Tailscale…",
            "tailscale.open": "打开 Tailscale",
            "host.portConflict": "其他程序（或另一个 Lance Remote）正在使用端口 {port}。请先退出该程序。",
        ],
        "zh-Hant": [
            "gate.menu": "可連接的裝置",
            "gate.askFirst": "新裝置先詢問",
            "gate.remove": "移除「{name}」？",
            "gate.removeBody": "再次允許之前，它無法連接這台 Mac。如果正在連線，會立即中斷。",
            "gate.keep": "保留",
            "gate.removeButton": "移除",
            "gate.title": "有新裝置想控制這台 Mac",
            "gate.body": "「{name}」正在要求連線，該裝置上顯示數字 {number}。只有在它是你的裝置且數字相同時才允許。",
            "gate.refuse": "不允許",
            "gate.allow": "允許",
            "menu.language": "語言",
            "menu.languageAuto": "自動（跟隨 macOS）",
            "direct.noInterface": "沒有可用的網路連線",
            "direct.firewallHelp": "當 macOS 詢問是否允許 Lance Remote 接受傳入連線時，請按「允許」。",
            "devices.errorTitle": "無法載入裝置",
            "update.checkFailedTitle": "檢查更新失敗",
            "alert.openFailed": "無法連線到 {name}",
            "alert.checkTailscale": "請確認兩台裝置都已連線到 Tailscale。",
            "alert.launchAtLoginFailed": "無法更改「登入時啟動」",
            "alert.remoteUnlockFailed": "遠端解鎖需要先允許",
            "alert.launchAtLoginSummary": "macOS 無法更改 Lance Remote 的登入項目。",
            "alert.remoteUnlockSummary": "macOS 無法更改遠端解鎖的背景服務。",
            "alert.loginItemRequiresApproval": "請在「系統設定 → 一般 → 登入項目與延伸功能」的「App 背景活動」中開啟 Lance Remote，然後再試一次。",
            "ai.directFailed": "無法在此連接埠啟動直接連線。",
            "ai.tailscaleFailed": "Tailscale 連線發生問題。",
            "tailscale.tunRequired": "Tailscale 需要以 TUN 模式執行（不支援 userspace 模式）。",
            "ai.updateFailed": "無法完成更新。",
            "perm.screenAudioName": "螢幕與系統錄音",
            "tailscale.connect": "請先連線至 Tailscale。",
            "tailscale.reconnecting": "正在重新連線至 Tailscale…",
            "tailscale.open": "開啟 Tailscale",
            "host.portConflict": "其他程式（或另一個 Lance Remote）正在使用連接埠 {port}。請先結束該程式。",
        ],
        "de": [
            "gate.menu": "Erlaubte Geräte",
            "gate.askFirst": "Bei neuen Geräten fragen",
            "gate.remove": "„{name}“ entfernen?",
            "gate.removeBody": "Es kann sich erst wieder mit diesem Mac verbinden, wenn du es erneut erlaubst. Eine laufende Verbindung wird getrennt.",
            "gate.keep": "Behalten",
            "gate.removeButton": "Entfernen",
            "gate.title": "Ein neues Gerät möchte diesen Mac steuern",
            "gate.body": "„{name}“ fragt an. Es zeigt die Zahl {number}. Erlaube es nur, wenn es dein Gerät ist und dieselbe Zahl zeigt.",
            "gate.refuse": "Nicht erlauben",
            "gate.allow": "Erlauben",
            "menu.language": "Sprache",
            "menu.languageAuto": "Automatisch (macOS-Sprache)",
            "perm.screenAudioName": "Aufnahme von Bildschirm & Systemaudio",
            "tailscale.connect": "Bitte mit Tailscale verbinden.",
            "tailscale.reconnecting": "Tailscale verbindet sich erneut…",
            "tailscale.open": "Tailscale öffnen",
            "host.portConflict": "Ein anderes Programm (oder ein anderes Lance Remote) verwendet Port {port}. Bitte zuerst beenden.",
        ],
        "fr": [
            "gate.menu": "Appareils autorisés",
            "gate.askFirst": "Demander pour les nouveaux appareils",
            "gate.remove": "Retirer « {name} » ?",
            "gate.removeBody": "Il ne pourra plus se connecter à ce Mac tant que vous ne l’autorisez pas de nouveau. S’il est connecté, il est déconnecté.",
            "gate.keep": "Garder",
            "gate.removeButton": "Retirer",
            "gate.title": "Un nouvel appareil veut contrôler ce Mac",
            "gate.body": "« {name} » demande l’accès et affiche le nombre {number}. N’acceptez que si c’est votre appareil et qu’il affiche le même nombre.",
            "gate.refuse": "Refuser",
            "gate.allow": "Autoriser",
            "menu.language": "Langue",
            "menu.languageAuto": "Automatique (langue de macOS)",
            "perm.screenAudioName": "Enregistrement de l’écran et des sons du système",
            "tailscale.connect": "Connectez-vous à Tailscale.",
            "tailscale.reconnecting": "Reconnexion à Tailscale…",
            "tailscale.open": "Ouvrir Tailscale",
            "host.portConflict": "Un autre programme (ou un autre Lance Remote) utilise le port {port}. Quittez-le d’abord.",
        ],
        "es": [
            "gate.menu": "Dispositivos permitidos",
            "gate.askFirst": "Preguntar por los nuevos",
            "gate.remove": "¿Quitar «{name}»?",
            "gate.removeBody": "No podrá conectarse a este Mac hasta que lo permitas de nuevo. Si está conectado, se desconecta.",
            "gate.keep": "Mantener",
            "gate.removeButton": "Quitar",
            "gate.title": "Un dispositivo nuevo quiere controlar este Mac",
            "gate.body": "«{name}» lo pide y muestra el número {number}. Permítelo solo si es tu dispositivo y muestra el mismo número.",
            "gate.refuse": "No permitir",
            "gate.allow": "Permitir",
            "menu.language": "Idioma",
            "menu.languageAuto": "Automático (idioma de macOS)",
            "perm.screenAudioName": "Grabación de pantalla y del audio del sistema",
            "tailscale.connect": "Conéctate a Tailscale.",
            "tailscale.reconnecting": "Reconectando a Tailscale…",
            "tailscale.open": "Abrir Tailscale",
            "host.portConflict": "Otro programa (u otro Lance Remote) está usando el puerto {port}. Ciérralo primero.",
        ],
        "pt": [
            "gate.menu": "Dispositivos permitidos",
            "gate.askFirst": "Perguntar sobre novos",
            "gate.remove": "Remover “{name}”?",
            "gate.removeBody": "Ele não poderá se conectar a este Mac até você permitir de novo. Se estiver conectado, será desconectado.",
            "gate.keep": "Manter",
            "gate.removeButton": "Remover",
            "gate.title": "Um dispositivo novo quer controlar este Mac",
            "gate.body": "“{name}” está pedindo e mostra o número {number}. Permita só se for seu dispositivo e mostrar o mesmo número.",
            "gate.refuse": "Não permitir",
            "gate.allow": "Permitir",
            "menu.language": "Idioma",
            "menu.languageAuto": "Automático (idioma do macOS)",
            "perm.screenAudioName": "Gravação do Áudio do Sistema e da Tela",
            "tailscale.connect": "Conecte-se ao Tailscale.",
            "tailscale.reconnecting": "Reconectando ao Tailscale…",
            "tailscale.open": "Abrir Tailscale",
            "host.portConflict": "Outro programa (ou outro Lance Remote) está usando a porta {port}. Encerre-o primeiro.",
        ],
    ]

    private static let rawKeys = """
    menu.local
    menu.connected
    menu.looking
    menu.noPeers
    menu.controlling
    menu.unavailable
    menu.open
    menu.connectTailscale
    menu.checkUpdates
    menu.updateAvailable
    menu.quit
    menu.trayQuit
    status.connected
    status.ready
    status.setupNeeded
    status.offline
    perm.title
    perm.screenName
    perm.screenDesc
    perm.accessibilityName
    perm.accessibilityDesc
    perm.grant
    perm.granted
    share.title
    share.scanOrCopy
    share.connecting
    share.copied
    share.copyLink
    tailscale.httpsRequired
    tailscale.openConsole
    tailscale.getTailscale
    tailscale.notInstalled
    direct.title
    direct.active
    direct.inactive
    direct.rotateHelp
    direct.portTooltip
    direct.portTitle
    direct.portApply
    direct.portHint
    direct.portInvalid
    devices.title
    devices.looking
    devices.emptyTitle
    devices.emptySub
    devices.controlling
    devices.online
    devices.offline
    devices.connect
    devices.connected
    devices.show
    footer.remoteUnlock
    footer.remoteUnlockHelp
    footer.launchAtLogin
    update.downloading
    update.verifying
    update.installing
    update.upToDateTitle
    update.upToDateBody
    update.ok
    update.availableTitle
    update.now
    update.later
    ai.copy
    ai.copied
    devices.wake
    devices.waking
    devices.wakeNoRelay
    devices.wakeFailed
    time.justNow
    time.minAgo
    time.hourAgo
    time.dayAgo
    update.auto
    update.permissionsLost
    update.rolledBack
    """

    private static let rawTables: [(String, String)] = [
        ("en", """
        Lance Remote · Local
        Lance Remote · {count} connected
        Looking for desktops…
        No other desktops online
        {name} · Controlling this Mac
        {name} · Unavailable
        Show Window
        Connect to Tailscale
        Check for Updates…
        Update Available (v{version})…
        Quit Lance Remote
        Quit
        {count} connected
        Ready
        Setup needed
        Offline
        macOS permissions needed
        Screen Recording
        Needed to show this screen
        Accessibility
        Needed for mouse and keyboard
        Grant
        Granted
        Share This Mac
        Scan with your phone, or copy the link
        Connecting to Tailscale…
        Copied
        Copy Link
        Enable HTTPS Certificates in Tailscale Admin
        Open Console
        Get Tailscale
        Tailscale isn’t installed.
        Direct Network
        All interfaces active · choose an address to share
        Also allow Wi-Fi, EasyTier, NetBird, or WireGuard
        Reset access token and sign out existing browsers
        Click to change port
        Direct Network Port
        Apply
        1024-65535 (excluding 7443 and 17581)
        Enter a port between 1024 and 65535 (not 7443 or 17581).
        My Devices
        Looking for your other devices…
        No other devices yet
        Open Lance Remote on another computer to connect in one click, or scan the QR code above from your phone.
        Controlling this Mac
        Online
        Offline
        Connect
        Connected
        Show
        Remote unlock
        Allow typing your password remotely on the macOS Lock Screen
        Launch at login
        Downloading v{version}… {pct}%
        Verifying update…
        Installing & restarting…
        You’re up to date
        Lance Remote {version} is currently the newest version available.
        OK
        Update Available (v{version})
        Update Now
        Later
        Copy for AI
        Copied · Paste to AI
        Wake
        Waking up…
        No LAN relay
        Wake failed
        just now
        {n}m ago
        {n}h ago
        {n}d ago
        Update automatically when nobody is connected
        After this update, allow {screen} and Accessibility again on that Mac. Until then the remote screen stays empty.
        Version {version} did not start, so the previous version was put back.
        """),
        ("zh-Hans", """
        Lance Remote · 仅本地
        Lance Remote · 已连接 {count} 台设备
        正在查找设备…
        暂无其他在线设备
        {name} · 正在控制此 Mac
        {name} · 不可用
        显示窗口
        连接 Tailscale
        检查更新…
        发现新版本 (v{version})…
        退出 Lance Remote
        退出
        已连接 {count} 台设备
        就绪
        待授权
        离线
        需要 macOS 权限
        屏幕录制
        传送此 Mac 的屏幕画面所需
        辅助功能
        使用鼠标和键盘所需
        去授权
        已授权
        共享此 Mac
        用手机扫码，或复制链接
        正在连接 Tailscale…
        已复制
        复制链接
        请在 Tailscale 控制台开启 HTTPS 证书
        打开控制台
        获取 Tailscale
        尚未安装 Tailscale。
        直连网络
        所有网络已就绪 · 选择要共享的地址
        同时支持 Wi-Fi、EasyTier、NetBird 或 WireGuard
        重置访问口令并断开已连接的浏览器
        点击修改端口
        直连网络端口
        应用
        1024-65535（不含 7443 与 17581）
        请输入 1024 至 65535 之间的端口（不能为 7443 或 17581）。
        我的设备
        正在查找其他设备…
        暂无其他设备
        在另一台电脑打开 Lance Remote 即可一键连接，或用手机扫描上方二维码。
        正在控制此 Mac
        在线
        离线
        连接
        已连接
        切换
        远程解锁
        允许在 macOS 锁屏界面远程输入密码
        登录时启动
        正在下载 v{version}… {pct}%
        正在校验安装包…
        正在安装并重启…
        已是最新版本
        Lance Remote {version} 已是当前最新版本。
        好
        发现新版本 (v{version})
        立即更新
        稍后
        复制给 AI 排错
        已复制 · 粘贴给 AI
        唤醒
        正在唤醒…
        无局域网中继
        唤醒失败
        刚刚
        {n} 分钟前
        {n} 小时前
        {n} 天前
        无人连接时自动更新
        更新后，需要在那台 Mac 上重新允许“{screen}”和“辅助功能”。在此之前，远程画面为空白。
        版本 {version} 无法启动，已恢复到之前的版本。
        """),
        ("zh-Hant", """
        Lance Remote · 僅本機
        Lance Remote · 已連線 {count} 台裝置
        正在搜尋裝置…
        暫無其他線上裝置
        {name} · 正在控制此 Mac
        {name} · 無法使用
        顯示視窗
        連線至 Tailscale
        檢查更新…
        有新版本可用 (v{version})…
        結束 Lance Remote
        結束
        已連線 {count} 台裝置
        就緒
        待授權
        離線
        需要 macOS 權限
        螢幕錄製
        傳送此 Mac 的螢幕畫面所需
        輔助使用
        使用滑鼠和鍵盤所需
        前往授權
        已授權
        分享此 Mac
        用手機掃描 QR 碼，或複製連結
        正在連線至 Tailscale…
        已複製
        複製連結
        請在 Tailscale 管理主控台開啟 HTTPS 憑證
        開啟主控台
        取得 Tailscale
        尚未安裝 Tailscale。
        直連網路
        所有介面已啟用 · 選擇要分享的位址
        同時支援 Wi-Fi、EasyTier、NetBird 或 WireGuard
        重設存取權杖並登出現有瀏覽器
        點擊變更連接埠
        直連網路連接埠
        套用
        1024-65535（不含 7443 與 17581）
        請輸入 1024 至 65535 之間的連接埠（不可為 7443 或 17581）。
        我的裝置
        正在搜尋其他裝置…
        尚無其他裝置
        在另一台電腦開啟 Lance Remote 即可一鍵連線，或用手機掃描上方 QR 碼。
        正在控制此 Mac
        線上
        離線
        連線
        已連線
        切換
        遠端解鎖
        允許在 macOS 鎖定畫面遠端輸入密碼
        登入時啟動
        正在下載 v{version}… {pct}%
        正在驗證更新…
        正在安裝並重新啟動…
        已是最新版本
        Lance Remote {version} 已是目前最新版本。
        好
        有新版本可用 (v{version})
        立即更新
        稍後
        複製給 AI 診斷
        已複製 · 貼給 AI
        喚醒
        正在喚醒…
        無同區網中繼
        喚醒失敗
        剛剛
        {n} 分鐘前
        {n} 小時前
        {n} 天前
        無人連線時自動更新
        更新後，需要在那台 Mac 上重新允許「{screen}」和「輔助使用」。在此之前，遠端畫面會是空白的。
        版本 {version} 無法啟動，已還原為先前的版本。
        """),
        ("ja", """
        Lance Remote · ローカル
        Lance Remote · {count} 台接続中
        デバイスを検索中…
        他にオンラインのデスクトップはありません
        {name} · この Mac を操作中
        {name} · 利用不可
        ウィンドウを表示
        Tailscale に接続
        アップデートを確認…
        アップデートあり (v{version})…
        Lance Remote を終了
        終了
        {count} 台接続中
        準備完了
        設定が必要
        オフライン
        macOS の権限が必要です
        画面収録
        この画面を送るために必要です
        アクセシビリティ
        マウスとキーボードを使うために必要です
        許可
        許可済み
        この Mac を共有
        スマホでスキャンするか、リンクをコピー
        Tailscale に接続中…
        コピー済み
        リンクをコピー
        Tailscale 管理画面で HTTPS 証明書を有効にしてください
        管理画面を開く
        Tailscale を入手
        Tailscale がインストールされていません。
        ダイレクト接続
        全インターフェース有効 · 共有するアドレスを選択
        Wi-Fi、EasyTier、NetBird、WireGuard にも対応
        アクセストークンをリセットし、接続中のブラウザを切断
        クリックしてポートを変更
        ダイレクト接続ポート
        適用
        1024-65535（7443 と 17581 を除く）
        1024〜65535 のポートを入力してください（7443・17581 は不可）。
        マイデバイス
        他のデバイスを検索中…
        他のデバイスはありません
        別のコンピューターで Lance Remote を開いてワンクリックで接続するか、スマホで上の QR コードを読み取ってください。
        この Mac を操作中
        オンライン
        オフライン
        接続
        接続済み
        表示
        リモートロック解除
        macOS のロック画面でリモートからのパスワード入力を許可
        ログイン時に起動
        v{version} をダウンロード中… {pct}%
        アップデートを検証中…
        インストールして再起動中…
        最新バージョンです
        Lance Remote {version} は現在最新です。
        OK
        アップデートあり (v{version})
        今すぐアップデート
        後で
        AI 診断用にコピー
        コピー済み · AI に貼り付け
        スリープ解除
        起動中…
        LAN 中継なし
        スリープ解除に失敗
        たった今
        {n}分前
        {n}時間前
        {n}日前
        接続がないときに自動でアップデート
        アップデート後、そのMacで「{screen}」と「アクセシビリティ」をもう一度許可してください。許可するまでリモート画面は表示されません。
        バージョン {version} が起動しなかったため、以前のバージョンに戻しました。
        """),
        ("ko", """
        Lance Remote · 이 Mac만
        Lance Remote · {count}개 연결됨
        다른 컴퓨터를 찾고 있어요…
        켜져 있는 다른 컴퓨터가 없어요
        {name} · 이 Mac에 연결되어 있어요
        {name} · 연결할 수 없어요
        창 열기
        Tailscale에 연결
        업데이트 확인…
        새 버전이 있어요 (v{version})…
        Lance Remote 종료
        종료
        {count}개 연결됨
        준비됨
        설정이 필요해요
        연결 안 됨
        macOS 권한을 허용해 주세요
        화면 기록
        화면을 보내려면 필요해요
        손쉬운 사용
        마우스와 키보드를 쓰려면 필요해요
        허용
        허용됨
        이 Mac 공유
        휴대폰으로 QR 코드를 찍거나 링크를 복사하세요
        Tailscale에 연결하고 있어요…
        복사했어요
        링크 복사
        Tailscale 관리 콘솔에서 HTTPS 인증서를 켜 주세요
        콘솔 열기
        Tailscale 받기
        Tailscale이 설치되어 있지 않아요.
        직접 연결
        모든 네트워크에서 연결할 수 있어요 · 공유할 주소를 고르세요
        Wi-Fi, EasyTier, NetBird, WireGuard로도 연결할 수 있게 해요
        접속 토큰을 새로 만들고, 연결했던 브라우저를 모두 로그아웃해요
        눌러서 포트 바꾸기
        직접 연결 포트
        적용
        1024~65535 (7443, 17581 제외)
        1024~65535 사이의 숫자를 넣어 주세요. (7443, 17581은 쓸 수 없어요.)
        내 기기
        내 다른 기기를 찾고 있어요…
        아직 다른 기기가 없어요
        다른 컴퓨터에서 Lance Remote를 열면 한 번 눌러 연결할 수 있어요. 휴대폰은 위의 QR 코드를 찍어 주세요.
        이 Mac에 연결되어 있어요
        켜져 있음
        꺼져 있음
        연결
        연결됨
        화면 보기
        원격 잠금 해제
        Mac이 잠겨 있을 때도 원격으로 암호를 입력할 수 있어요
        로그인 시 실행
        v{version} 받는 중… {pct}%
        업데이트 확인 중…
        설치하고 다시 여는 중…
        최신 버전이에요
        지금 쓰는 Lance Remote {version}이 가장 새 버전이에요.
        확인
        새 버전이 있어요 (v{version})
        지금 업데이트
        나중에
        AI에게 물어볼 내용 복사
        복사했어요 · AI에 붙여 넣으세요
        깨우기
        깨우고 있어요…
        같은 네트워크에 켜진 컴퓨터가 없어요
        깨우지 못했어요
        방금 전
        {n}분 전
        {n}시간 전
        {n}일 전
        아무도 연결하지 않았을 때 자동으로 업데이트
        업데이트한 뒤에는 그 Mac에서 ‘{screen}’과 ‘손쉬운 사용’을 다시 허용해 주세요. 허용하기 전에는 원격 화면이 보이지 않아요.
        {version} 버전이 실행되지 않아 이전 버전으로 되돌렸어요.
        """),
        ("de", """
        Lance Remote · Lokal
        Lance Remote · {count} verbunden
        Suche nach Desktops…
        Keine weiteren Desktops online
        {name} · Steuert diesen Mac
        {name} · Nicht verfügbar
        Fenster anzeigen
        Mit Tailscale verbinden
        Nach Updates suchen…
        Update verfügbar (v{version})…
        Lance Remote beenden
        Beenden
        {count} verbunden
        Bereit
        Einrichtung nötig
        Offline
        macOS-Berechtigungen erforderlich
        Bildschirmaufnahme
        Nötig, um diesen Bildschirm zu zeigen
        Bedienungshilfen
        Nötig für Maus und Tastatur
        Erlauben
        Erlaubt
        Diesen Mac teilen
        Mit dem Handy scannen oder Link kopieren
        Verbindung zu Tailscale…
        Kopiert
        Link kopieren
        HTTPS-Zertifikate in der Tailscale-Konsole aktivieren
        Konsole öffnen
        Tailscale herunterladen
        Tailscale ist nicht installiert.
        Direktnetzwerk
        Alle Schnittstellen aktiv · Adresse zum Teilen wählen
        Auch WLAN, EasyTier, NetBird oder WireGuard zulassen
        Zugriffstoken zurücksetzen und aktive Browser abmelden
        Zum Ändern des Ports klicken
        Direktnetzwerk-Port
        Übernehmen
        1024-65535 (ohne 7443 und 17581)
        Gib einen Port zwischen 1024 und 65535 ein (nicht 7443 oder 17581).
        Meine Geräte
        Suche nach anderen Geräten…
        Noch keine anderen Geräte
        Öffne Lance Remote auf einem anderen Computer oder scanne oben den QR-Code.
        Steuert diesen Mac
        Online
        Offline
        Verbinden
        Verbunden
        Anzeigen
        Fernentsperrung
        Passworteingabe auf dem macOS-Sperrbildschirm erlauben
        Bei Anmeldung öffnen
        v{version} wird geladen… {pct}%
        Update wird überprüft…
        Wird installiert & neu gestartet…
        Auf dem neuesten Stand
        Lance Remote {version} ist die neueste Version.
        OK
        Update verfügbar (v{version})
        Jetzt aktualisieren
        Später
        Für KI kopieren
        Kopiert · In KI einfügen
        Aufwecken
        Wird aufgeweckt…
        Kein LAN-Relay
        Aufwecken fehlgeschlagen
        gerade eben
        vor {n} Min.
        vor {n} Std.
        vor {n} T.
        Automatisch aktualisieren, wenn niemand verbunden ist
        Nach diesem Update müssen „{screen}“ und „Bedienungshilfen“ auf diesem Mac erneut erlaubt werden. Bis dahin bleibt der entfernte Bildschirm leer.
        Version {version} ist nicht gestartet, daher wurde die vorherige Version wiederhergestellt.
        """),
        ("fr", """
        Lance Remote · Local
        Lance Remote · {count} connecté(s)
        Recherche d’appareils…
        Aucun autre bureau en ligne
        {name} · Contrôle ce Mac
        {name} · Indisponible
        Afficher la fenêtre
        Se connecter à Tailscale
        Rechercher des mises à jour…
        Mise à jour disponible (v{version})…
        Quitter Lance Remote
        Quitter
        {count} connecté(s)
        Prêt
        À configurer
        Hors ligne
        Autorisations macOS requises
        Enregistrement de l’écran
        Nécessaire pour montrer cet écran
        Accessibilité
        Nécessaire pour la souris et le clavier
        Autoriser
        Autorisé
        Partager ce Mac
        Scannez avec votre téléphone ou copiez le lien
        Connexion à Tailscale…
        Copié
        Copier le lien
        Activez les certificats HTTPS dans la console Tailscale
        Ouvrir la console
        Télécharger Tailscale
        Tailscale n’est pas installé.
        Réseau direct
        Toutes les interfaces actives · choisissez une adresse
        Autoriser aussi Wi-Fi, EasyTier, NetBird ou WireGuard
        Réinitialiser le jeton et déconnecter les navigateurs
        Cliquer pour modifier le port
        Port du réseau direct
        Appliquer
        1024-65535 (hors 7443 et 17581)
        Saisissez un port entre 1024 et 65535 (hors 7443 et 17581).
        Mes appareils
        Recherche d’autres appareils…
        Aucun autre appareil
        Ouvrez Lance Remote sur un autre ordinateur ou scannez le QR code ci-dessus.
        Contrôle ce Mac
        En ligne
        Hors ligne
        Se connecter
        Connecté
        Afficher
        Déverrouillage à distance
        Autoriser la saisie du mot de passe à distance sur l’écran verrouillé
        Ouvrir avec la session
        Téléchargement de v{version}… {pct}\u{00A0}%
        Vérification…
        Installation et redémarrage…
        À jour
        Lance Remote {version} est la dernière version disponible.
        OK
        Mise à jour disponible (v{version})
        Mettre à jour
        Plus tard
        Copier pour l’IA
        Copié · Coller dans l’IA
        Réveiller
        Réveil en cours…
        Aucun relais LAN
        Échec du réveil
        à l’instant
        il y a {n} min
        il y a {n} h
        il y a {n} j
        Mettre à jour automatiquement quand personne n’est connecté
        Après cette mise à jour, autorisez de nouveau « {screen} » et « Accessibilité » sur ce Mac. D’ici là, l’écran distant reste vide.
        La version {version} n’a pas démarré ; la version précédente a été rétablie.
        """),
        ("es", """
        Lance Remote · Local
        Lance Remote · {count} conectado(s)
        Buscando equipos…
        No hay otros escritorios en línea
        {name} · Controlando este Mac
        {name} · No disponible
        Mostrar ventana
        Conectar a Tailscale
        Buscar actualizaciones…
        Actualización disponible (v{version})…
        Salir de Lance Remote
        Salir
        {count} conectado(s)
        Listo
        Sin configurar
        Sin conexión
        Se requieren permisos de macOS
        Grabación de pantalla
        Necesario para mostrar esta pantalla
        Accesibilidad
        Necesario para el ratón y el teclado
        Permitir
        Permitido
        Compartir este Mac
        Escanea con tu teléfono o copia el enlace
        Conectando a Tailscale…
        Copiado
        Copiar enlace
        Activa los certificados HTTPS en la consola de Tailscale
        Abrir consola
        Descargar Tailscale
        Tailscale no está instalado.
        Red directa
        Todas las interfaces activas · elige una dirección
        Permitir también Wi-Fi, EasyTier, NetBird o WireGuard
        Restablecer token y cerrar sesiones activas
        Haz clic para cambiar el puerto
        Puerto de red directa
        Aplicar
        1024-65535 (excepto 7443 y 17581)
        Introduce un puerto entre 1024 y 65535 (excepto 7443 y 17581).
        Mis dispositivos
        Buscando otros dispositivos…
        Aún no hay otros dispositivos
        Abre Lance Remote en otro equipo o escanea el código QR de arriba con tu teléfono.
        Controlando este Mac
        En línea
        Sin conexión
        Conectar
        Conectado
        Mostrar
        Desbloqueo remoto
        Permitir escribir la contraseña a distancia en la pantalla de bloqueo de macOS
        Abrir al iniciar sesión
        Descargando v{version}… {pct}%
        Verificando actualización…
        Instalando y reiniciando…
        Estás al día
        Lance Remote {version} es la versión más reciente.
        Aceptar
        Actualización disponible (v{version})
        Actualizar ahora
        Más tarde
        Copiar para IA
        Copiado · Pegar en IA
        Despertar
        Despertando…
        Sin relay LAN
        Error al despertar
        ahora mismo
        hace {n} min
        hace {n} h
        hace {n} d
        Actualizar automáticamente cuando no haya nadie conectado
        Después de esta actualización, vuelve a permitir «{screen}» y «Accesibilidad» en ese Mac. Hasta entonces, la pantalla remota queda vacía.
        La versión {version} no se inició, así que se restauró la versión anterior.
        """),
        ("pt", """
        Lance Remote · Local
        Lance Remote · {count} conectado(s)
        Procurando computadores…
        Nenhum outro desktop online
        {name} · Controlando este Mac
        {name} · Indisponível
        Mostrar janela
        Conectar ao Tailscale
        Verificar atualizações…
        Atualização disponível (v{version})…
        Encerrar Lance Remote
        Sair
        {count} conectado(s)
        Pronto
        Configurar
        Offline
        Permissões do macOS necessárias
        Gravação de Tela
        Necessário para mostrar esta tela
        Acessibilidade
        Necessário para mouse e teclado
        Permitir
        Permitido
        Compartilhar este Mac
        Escaneie com seu celular ou copie o link
        Conectando ao Tailscale…
        Copiado
        Copiar link
        Ative os certificados HTTPS no console do Tailscale
        Abrir console
        Baixar Tailscale
        O Tailscale não está instalado.
        Rede direta
        Todas as interfaces ativas · escolha um endereço
        Permitir também Wi-Fi, EasyTier, NetBird ou WireGuard
        Redefinir token de acesso e desconectar navegadores
        Clique para alterar a porta
        Porta de rede direta
        Aplicar
        1024-65535 (exceto 7443 e 17581)
        Digite uma porta entre 1024 e 65535 (exceto 7443 e 17581).
        Meus dispositivos
        Procurando outros dispositivos…
        Ainda não há outros dispositivos
        Abra o Lance Remote em outro computador para conectar com um clique, ou escaneie o código QR acima.
        Controlando este Mac
        Online
        Offline
        Conectar
        Conectado
        Mostrar
        Desbloqueio remoto
        Permitir digitar sua senha na tela bloqueada do macOS
        Abrir ao iniciar sessão
        Baixando v{version}… {pct}%
        Verificando atualização…
        Instalando e reiniciando…
        Tudo atualizado
        Lance Remote {version} já é a versão mais recente.
        OK
        Atualização disponível (v{version})
        Atualizar agora
        Mais tarde
        Copiar para IA
        Copiado · Cole na IA
        Acordar
        Acordando…
        Sem relay LAN
        Falha ao acordar
        agora
        há {n} min
        há {n} h
        há {n} d
        Atualizar automaticamente quando ninguém estiver conectado
        Após esta atualização, permita novamente “{screen}” e “Acessibilidade” nesse Mac. Até lá, a tela remota fica vazia.
        A versão {version} não iniciou, por isso a versão anterior foi restaurada.
        """),
    ]
}
