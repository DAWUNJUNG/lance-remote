/* Korean for what the Windows and Linux hosts say: windows, notifications, setup and commands.
 * The programs keep their English sentences; they are looked up here right before a person sees them.
 * "{}" stands for any text and keeps its order; that text is looked up as well, also its parts
 * between commas. An entry that is more exact stands above a wider one. */
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <string.h>

static const char *const tr_ko_table[][2] = {
    /* --- both --- */
    {"Operation failed.", "하지 못했어요."},
    {"Out of memory", "메모리가 부족해요"},
    {"Out of memory.", "메모리가 부족해요."},
    {"Lance Version is not running.", "Lance Version이 실행되고 있지 않아요."},
    {"Lance Version is not running. Run `lance-version start` first.", "Lance Version이 실행되고 있지 않아요. 먼저 `lance-version start`를 실행해 주세요."},
    {"Lance Version is not running. Run `lance-version start`.", "Lance Version이 실행되고 있지 않아요. `lance-version start`를 실행해 주세요."},
    {"Stopped Lance Version.", "Lance Version을 껐어요."},
    {"Timed out waiting for Lance Version host on {}.", "Lance Version이 {}에서 응답하지 않아요."},
    {"Timed out waiting for Lance Version host to update Direct Network settings.", "Lance Version이 응답하지 않아 직접 연결 설정을 바꾸지 못했어요."},
    {"Up to date.", "최신 버전이에요."},
    {"Up to date ({}).", "최신 버전이에요. ({})"},
    {"Updating {} -> {}...", "{} 버전을 {} 버전으로 업데이트하고 있어요…"},
    {"Could not check for updates.", "업데이트를 확인하지 못했어요."},
    {"No update available.", "새 버전이 없어요."},
    {"No update available", "새 버전이 없어요"},
    {"Unknown option: {}", "모르는 옵션이에요: {}"},
    {"Unknown option `{}`.", "모르는 옵션이에요: {}"},
    {"Unknown flag: {}", "모르는 옵션이에요: {}"},
    {"Unknown command: {}", "모르는 명령이에요: {}"},
    {"Unexpected argument: {}", "필요 없는 값이 있어요: {}"},
    {"Unexpected argument for {}.", "필요 없는 값이 있어요: {}"},
    {"Unknown direct subcommand: {}", "direct 뒤에 쓸 수 없는 말이에요: {}"},
    {"Invalid {} value", "{} 값이 올바르지 않아요"},
    {"Invalid {} value.", "{} 값이 올바르지 않아요."},
    {"Invalid {} value (expected 1..4)", "{} 값이 올바르지 않아요. (1~4)"},
    {"Usage: {}", "사용법: {}"},
    {"Direct:   disabled", "직접 연결: 꺼짐"},
    {"enabled", "켜짐"},
    {"disabled", "꺼짐"},
    {"URLs:", "주소:"},
    {"  - {} ({}): {}", "  - {} ({}): {}"},
    {"  - {} ({})", "  - {} ({})"},
    {"  - {}", "  - {}"},
    {"primary", "주 화면"},
    {"virtual", "가상 화면"},
    {"online", "켜져 있음"},
    {"direct", "직접 연결"},
    {"direct {}ms", "직접 연결 {}ms"},
    {"peer-relay", "다른 기기를 거쳐 연결"},
    {"peer-relay {}ms", "다른 기기를 거쳐 연결 {}ms"},
    {"relay:{} {}ms", "중계 서버 {} {}ms"},
    {"relay:{}", "중계 서버 {}"},
    {"connected", "연결됨"},
    {"connecting", "연결 중"},
    {"unknown", "알 수 없음"},
    {"active", "연결됨"},
    {"none", "없음"},
    {"Display", "화면"},
    {"This PC", "이 컴퓨터"},
    {"this host", "이 컴퓨터"},
    {"(unavailable)", "(없음)"},
    {"Direct port must be between 1024 and 65535 (excluding 7443 and 17581).", "1024~65535 사이의 숫자를 넣어 주세요. (7443, 17581은 쓸 수 없어요.)"},
    {"Direct Network port must be between 1024 and 65535 (excluding 7443 and 17581).", "1024~65535 사이의 숫자를 넣어 주세요. (7443, 17581은 쓸 수 없어요.)"},
    {"Port must be 1024-65535 (not 7443/17581)", "1024~65535 사이의 숫자를 넣어 주세요 (7443, 17581 제외)"},
    {"Could not update Direct Network settings.", "직접 연결 설정을 바꾸지 못했어요."},
    {"Could not save Direct Network settings.", "직접 연결 설정을 저장하지 못했어요."},
    {"Could not apply Direct Network settings", "직접 연결 설정을 바꾸지 못했어요."},
    {"Failed to persist Direct Network settings.", "직접 연결 설정을 저장하지 못했어요."},
    {"Failed to generate Direct Network token.", "접속 토큰을 만들지 못했어요."},
    {"Failed to generate random token", "접속 토큰을 만들지 못했어요."},
    {"Missing IPv4 address after --broadcast.", "--broadcast 뒤에 IPv4 주소를 넣어 주세요."},
    {"Invalid broadcast IPv4 address: {}", "브로드캐스트 IPv4 주소가 올바르지 않아요: {}"},
    {"Invalid broadcast IPv4 address.", "브로드캐스트 IPv4 주소가 올바르지 않아요."},
    {"Broadcast address must match a local LAN broadcast address or 255.255.255.255.", "이 컴퓨터가 연결된 네트워크의 브로드캐스트 주소나 255.255.255.255를 넣어 주세요."},
    {"Wake packet sent via {} ({}).", "{}에서 깨우기 신호를 보냈어요. ({})"},
    {"No cached MAC address found for '{}'. Run `lance-version status` while the peer is online first, or pass a MAC address (XX:XX:XX:XX:XX:XX).", "'{}'의 MAC 주소를 아직 몰라요. 그 컴퓨터가 켜져 있을 때 `lance-version status`를 한 번 실행하거나, MAC 주소(XX:XX:XX:XX:XX:XX)를 직접 넣어 주세요."},
    {"No cached MAC address found for '{}'.", "'{}'의 MAC 주소를 아직 몰라요. 그 컴퓨터가 한 번 켜져 있어야 알 수 있어요."},
    {"No cached LAN interfaces available for Wake-on-LAN.", "이 컴퓨터를 깨울 수 있는 네트워크 정보가 없어요."},
    {"Not on {} and no online Lance Version peer on that LAN is available to relay Wake-on-LAN.", "{} 네트워크에 Lance Version이 켜진 컴퓨터가 없어서 깨울 수 없어요."},
    {"Could not send Wake-on-LAN packet.", "깨우기 신호를 보내지 못했어요."},
    {"Could not send Wake-on-LAN packet: {}", "깨우기 신호를 보내지 못했어요: {}"},
    {"Could not create UDP socket.", "깨우기 신호를 보내지 못했어요."},
    {"Could not create UDP socket: {}", "깨우기 신호를 보내지 못했어요: {}"},
    {"Could not enable UDP broadcast.", "깨우기 신호를 보내지 못했어요."},
    {"Could not enable UDP broadcast: {}", "깨우기 신호를 보내지 못했어요: {}"},
    {"Winsock initialization failed.", "네트워크를 쓸 준비를 하지 못했어요."},
    {"Winsock initialization failed", "네트워크를 쓸 준비를 하지 못했어요."},
    {"Invalid MAC address. Expected XX:XX:XX:XX:XX:XX.", "MAC 주소를 XX:XX:XX:XX:XX:XX 모양으로 넣어 주세요."},
    {"Invalid relay host name.", "대신 깨워 줄 컴퓨터의 이름이 올바르지 않아요."},
    {"Relay peer did not respond.", "대신 깨워 줄 컴퓨터가 응답하지 않아요."},
    {"Relay peer returned HTTP {}.", "대신 깨워 줄 컴퓨터가 요청을 거절했어요. (HTTP {})"},
    {"Wake-on-LAN relay timed out.", "대신 깨워 줄 컴퓨터가 응답하지 않아요."},
    {"libcurl is not available for WoL relay.", "libcurl이 없어서 다른 컴퓨터에 깨우기를 부탁할 수 없어요."},
    {"Could not initialize HTTP client for WoL relay.", "다른 컴퓨터에 깨우기를 부탁하지 못했어요."},
    {"Tailscale isn't installed.", "Tailscale이 설치되어 있지 않아요."},
    {"Tailscale isn\xE2\x80\x99t installed.", "Tailscale이 설치되어 있지 않아요."},
    {"Connect to Tailscale", "Tailscale에 연결해 주세요."},
    {"Connect Tailscale to continue.", "계속하려면 Tailscale에 연결해 주세요."},
    {"Connect Tailscale and enable HTTPS on your tailnet.", "Tailscale에 연결하고, 관리 콘솔에서 HTTPS 인증서를 켜 주세요."},
    {"Tailscale is reconnecting...", "Tailscale에 다시 연결하고 있어요…"},
    {"Tailscale timed out", "Tailscale이 응답하지 않아요."},
    {"Tailscale command failed", "Tailscale 명령을 실행하지 못했어요."},
    {"Tailscale command failed: {}", "Tailscale 명령을 실행하지 못했어요: {}"},
    {"Cannot create Tailscale pipe", "Tailscale 상태를 읽지 못했어요."},
    {"Cannot start Tailscale", "Tailscale을 실행하지 못했어요."},
    {"Could not query Tailscale.", "Tailscale 상태를 읽지 못했어요."},
    {"Tailscale DNS unavailable", "Tailscale 주소를 아직 알 수 없어요."},
    {"Tailscale IPv4 unavailable", "Tailscale IPv4 주소를 아직 알 수 없어요."},
    {"Tailscale MagicDNS URL unavailable", "Tailscale 주소를 아직 알 수 없어요."},
    {"Tailscale state: {}", "Tailscale 상태: {}"},
    {"Tailscale HTTPS URL is not ready yet.", "Tailscale 주소가 아직 준비되지 않았어요."},
    {"Invalid Tailscale Serve status", "Tailscale Serve 상태를 읽지 못했어요."},
    {"Invalid tailscale status JSON", "Tailscale 상태를 읽지 못했어요."},
    {"Port 7443 has public Funnel access enabled", "포트 7443이 Funnel로 인터넷에 공개되어 있어요. Funnel을 꺼 주세요."},
    {"Tailscale port 7443 already serves a different application.", "Tailscale 포트 7443을 다른 프로그램이 쓰고 있어요."},
    {"Enable MagicDNS and HTTPS Certificates in your Tailscale Admin Console ({}).", "Tailscale 관리 콘솔에서 MagicDNS와 HTTPS 인증서를 켜 주세요. ({})"},
    {"Active session is relayed via {}. Run `tailscale netcheck` and check proxy bypass ({}), IPv6, or router UPnP/NAT-PMP.", "지금 연결은 중계 서버({})를 거치고 있어요. `tailscale netcheck`를 실행하고 프록시 예외({}), IPv6, 공유기의 UPnP/NAT-PMP를 확인해 주세요."},
    {"Direct Network is disabled.", "직접 연결이 꺼져 있어요."},
    {"No active network connection", "연결된 네트워크가 없어요"},
    {"No active IPv4 interface available for Direct Network.", "연결된 네트워크가 없어서 직접 연결을 쓸 수 없어요."},
    {"Local access required.", "이 컴퓨터에서만 할 수 있어요."},
    {"Private connection required.", "허용되지 않은 연결이에요."},
    {"Tailnet access required.", "Tailscale로 연결했을 때만 쓸 수 있어요."},
    {"Authentication required.", "접속 토큰이 필요해요."},
    {"Invalid access token.", "접속 토큰이 맞지 않아요."},
    {"Invalid JSON body.", "요청을 읽지 못했어요."},
    {"Open this action from Lance Version.", "Lance Version 창에서 해 주세요."},
    {"Could not switch display", "화면을 바꾸지 못했어요."},
    {"Display unavailable", "이 화면을 볼 수 없어요."},
    {"Virtual display not found.", "가상 화면을 찾지 못했어요."},
    {"The other desktop is controlling this one.", "상대 컴퓨터가 지금 이 컴퓨터를 보고 있어요."},
    {"Video encoder initialization failed", "화면을 보낼 준비를 하지 못했어요."},
    {"Peer relay", "다른 기기를 거쳐 연결"},
    {"Waking up...", "깨우고 있어요…"},
    {"Wake failed", "깨우지 못했어요"},

    /* --- Linux: window and notifications --- */
    {"Lance Version ready", "Lance Version을 쓸 수 있어요"},
    {"Listening at {}", "연결할 주소: {}"},
    {"Lance Version update available", "Lance Version 새 버전이 있어요"},
    {"Lance Version v{} is available. Click Update in the Lance Version panel to upgrade.", "v{} 버전이 나왔어요. Lance Version 창에서 업데이트를 눌러 주세요."},
    {"Share This Device", "이 컴퓨터 공유"},
    {"Offline", "연결 안 됨"},
    {"No Display", "화면이 없어요"},
    {"Open to LAN", "직접 연결 켜짐"},
    {"Ready", "준비됨"},
    {"Tailscale isn't running", "Tailscale이 실행되고 있지 않아요"},
    {"Tailscale needs attention", "Tailscale을 확인해 주세요"},
    {"Tailscale isn't connected", "Tailscale에 연결되어 있지 않아요"},
    {"Tailscale isn't installed. ", "Tailscale이 설치되어 있지 않아요. "},
    {"Scan QR or copy link to connect", "QR을 찍거나 링크를 복사하세요"},
    {"Get Tailscale", "받기"},
    {"Direct Network", "직접 연결"},
    {"Direct Network needs attention", "직접 연결을 확인해 주세요"},
    {"On: anyone with this link can connect", "링크가 있으면 누구나 연결할 수 있어요"},
    {"Turned off: the previous TailRemote had it on", "꺼 두었어요 (전에는 켜져 있었어요)"},
    {"Share over LAN or VPN without Tailscale", "같은 네트워크나 VPN으로 연결해요"},
    {"My Devices", "내 기기"},
    {"Scanning devices...", "내 다른 기기를 찾고 있어요…"},
    {"No Lance Version devices found", "아직 다른 기기가 없어요"},
    {"Controlling this PC", "이 컴퓨터를 보고 있어요"},
    {"{} ms \xC2\xB7 Peer relay", "{} ms \xC2\xB7 다른 기기를 거쳐 연결"},
    {"Online", "켜져 있음"},
    {"Offline \xC2\xB7 just now", "꺼져 있음 \xC2\xB7 방금 전"},
    {"Offline \xC2\xB7 {}m ago", "꺼져 있음 \xC2\xB7 {}분 전"},
    {"Offline \xC2\xB7 {}h ago", "꺼져 있음 \xC2\xB7 {}시간 전"},
    {"Offline \xC2\xB7 {}d ago", "꺼져 있음 \xC2\xB7 {}일 전"},
    {"Connecting...", "연결 중…"},
    {"Connect", "연결"},
    {"Show", "화면 보기"},
    {"Waking...", "깨우는 중…"},
    {"Wake", "깨우기"},
    {"Launch at Login", "로그인 시 실행"},
    {"Update to v{}", "v{} 업데이트"},
    {"Update v{}", "v{} 업데이트"},
    {"Later", "나중에"},
    {"Update Now", "지금 업데이트"},
    {"A new version of Lance Version is ready to install.", "새 버전을 설치할 수 있어요."},
    {"Copied", "복사했어요"},
    {"Copy Link", "링크 복사"},
    {"Fix with AI", "AI에게 물어보기"},
    {"Copy Prompt for AI", "AI에게 물어볼 내용 복사"},
    {"Opened {} to troubleshoot", "{}에서 문제를 살펴보고 있어요"},
    {"Copied prompt for AI", "복사했어요 · AI에 붙여 넣으세요"},
    {"Clipboard copy failed", "복사하지 못했어요"},
    {"Install wl-clipboard to copy", "복사하려면 wl-clipboard를 설치해 주세요"},
    {"No Share URL available", "공유할 링크가 아직 없어요"},
    {"No Direct Network URL available", "직접 연결 링크가 아직 없어요"},
    {"Start Lance Version host to enable Direct Network", "Lance Version을 먼저 실행해 주세요"},
    {"Lance Version host is not running", "Lance Version이 실행되고 있지 않아요"},
    {"Failed to update Direct Network", "직접 연결 설정을 바꾸지 못했어요"},
    {"Failed to update Direct Network port", "포트를 바꾸지 못했어요"},
    {"Direct Network port updated", "포트를 바꿨어요"},
    {"Failed to rotate Direct Network token", "접속 토큰을 새로 만들지 못했어요"},
    {"Direct Network token rotated", "접속 토큰을 새로 만들었어요"},
    {"Direct Network enabled", "직접 연결을 켰어요"},
    {"Direct Network disabled", "직접 연결을 껐어요"},
    {"Could not update autostart entry", "로그인 시 실행을 바꾸지 못했어요"},
    {"Opening terminal to update...", "터미널에서 업데이트를 시작해요…"},
    {"No update command available", "이 시스템에서는 자동으로 업데이트할 수 없어요"},
    {"Copied update command", "업데이트 명령을 복사했어요"},
    {"Failed to launch update", "업데이트를 시작하지 못했어요"},
    {"Lance Version v{} \xE2\x80\x94 Up to date", "Lance Version v{} \xE2\x80\x94 최신 버전이에요"},
    {"Devices refreshed", "기기 목록을 새로 읽었어요"},
    {"Failed to start Wake-on-LAN worker", "깨우지 못했어요"},
    {"Cannot render preview: libcairo.so.2 is not installed.", "libcairo.so.2가 설치되어 있지 않아 미리보기를 만들 수 없어요."},
    {"Could not connect to Wayland display (is WAYLAND_DISPLAY set?).", "Wayland 화면에 연결하지 못했어요. WAYLAND_DISPLAY가 설정되어 있는지 확인해 주세요."},
    {"Wayland compositor missing required globals (compositor/shm/xdg_wm_base).", "이 Wayland 환경에서는 창을 열 수 없어요. (compositor/shm/xdg_wm_base 없음)"},
    {"Lance Version Hub UI requires libcairo.so.2 (install cairo + pango).", "창을 열려면 libcairo.so.2가 필요해요. cairo와 pango를 설치해 주세요."},

    /* --- Linux: commands --- */
    {"Usage: lance-version direct on [--port N] | off | rotate-token | port <N> | status | token", "사용법: lance-version direct on [--port N] | off | rotate-token | port <N> | status | token"},
    {"          Anyone on the local network or VPN who has the link below can control this computer, and\n"
     "          the link travels unencrypted. Not needed with Tailscale: `lance-version direct off`.",
     "          같은 네트워크나 VPN에서 아래 링크를 아는 사람은 누구나 이 컴퓨터를 조작할 수 있고,\n"
     "          링크는 암호화되지 않은 채로 오가요. Tailscale을 쓰면 필요 없어요: `lance-version direct off`"},
    {"Token:    {}", "토큰:     {}"},
    {"No Direct Network token configured. Run `lance-version direct on` first.", "접속 토큰이 아직 없어요. 먼저 `lance-version direct on`을 실행해 주세요."},
    {"Could not communicate with local Lance Version host.", "이 컴퓨터의 Lance Version과 통신하지 못했어요."},
    {"NetworkError: {}", "네트워크 오류: {}"},
    {"  Viewers connect over Tailscale. Install it: {}", "  다른 기기에서 연결하려면 Tailscale이 필요해요. 설치: {}"},
    {"Viewers connect over Tailscale. Install it: {}", "다른 기기에서 연결하려면 Tailscale이 필요해요. 설치: {}"},
    {"Status:     Running", "상태:       실행 중"},
    {"Status:     Not running (start with: {})", "상태:       꺼져 있어요 (시작: {})"},
    {"Status:     Unresponsive (timed out querying {})", "상태:       응답이 없어요 ({})"},
    {"Status:     Error (invalid response from {})", "상태:       오류 ({}의 응답을 읽지 못했어요)"},
    {"URL:        {}", "주소:       {}"},
    {"Direct:     enabled (port {})", "직접 연결:  켜짐 (포트 {})"},
    {"Direct:     disabled", "직접 연결:  꺼짐"},
    {"Displays:   {}", "화면:       {}"},
    {"Sessions:   {}", "연결:       {}"},
    {"LastError:  {}", "마지막 오류: {}"},
    {"System:     {}", "시스템:     {}"},
    {"Env:        {}", "환경:       {}"},
    {"Desktop:    {}", "데스크탑:   {}"},
    {"Subsystems: {}", "구성 요소:  {}"},
    {"Logs:       {}", "기록:       {}"},
    {"Sessions:", "연결:"},
    {"Hints:", "참고:"},
    {"systemctl is not available. Start the host directly with `lance-version up`.", "systemctl이 없어요. `lance-version up`으로 바로 실행해 주세요."},
    {"Updated to {}. No host service runs now, so it is checked at the next start.", "{} 버전으로 업데이트했어요. 지금은 실행 중이 아니어서 다음에 시작할 때 확인해요."},
    {"Updated to {}.", "{} 버전으로 업데이트했어요."},
    {"Error: Version {} {} and version {} could not be put back yet.", "오류: {} 버전{} {} 버전으로도 아직 되돌리지 못했어요."},
    {"Error: Version {} {}, so version {} was put back, but it does not answer either.", "오류: {} 버전{} {} 버전으로 되돌렸지만, 이 버전도 응답하지 않아요."},
    {"Error: Version {} {}, so version {} was put back.", "오류: {} 버전{} {} 버전으로 되돌렸어요."},
    {"did not start", "이 시작되지 않아서"},
    {"could not be installed", "을 설치하지 못해서"},
    {"was not usable", "을 쓸 수 없어서"},
    {"Error: Version {} does not answer and version {} could not be put back.", "오류: {} 버전이 응답하지 않고, {} 버전으로 되돌리지도 못했어요."},
    {"Could not create a folder for the download.", "새 버전을 받을 폴더를 만들지 못했어요."},
    {"A viewer is connected or the host does not answer. Trying again later.", "누가 연결해 있거나 Lance Version이 응답하지 않아요. 나중에 다시 해 볼게요."},
    {"After a restart this desktop asks on its own screen before it is shared again. Not updating by itself. Run `lance-version update` while somebody is at this computer.", "이 컴퓨터는 다시 시작한 뒤 화면 공유를 허용할지 직접 물어봐요. 그래서 혼자서는 업데이트하지 않아요. 컴퓨터 앞에 있을 때 `lance-version update`를 실행해 주세요."},
    {"Version {} did not start last time. Not installing it again by itself.", "{} 버전이 지난번에 시작되지 않았어요. 혼자서는 다시 설치하지 않아요."},
    {"Not enough free space: an update needs 128 MB, so that it can also be undone. Nothing was changed.", "남은 공간이 부족해요. 문제가 생기면 되돌릴 수 있도록 128 MB가 필요해요. 바뀐 것은 없어요."},
    {"The package of the running version is not available, so a broken update could not be undone. Not updating by itself.", "지금 버전의 설치 파일을 구할 수 없어서, 문제가 생겨도 되돌릴 수 없어요. 혼자서는 업데이트하지 않아요."},
    {"The download failed.", "새 버전을 받지 못했어요."},
    {"Somebody connected meanwhile. Trying again later.", "그사이 누가 연결했어요. 나중에 다시 해 볼게요."},
    {"Could not prepare the way back. Nothing was changed.", "되돌릴 준비를 하지 못했어요. 바뀐 것은 없어요."},
    {"The installation failed.", "설치하지 못했어요."},
    {"Only for system services. Use: lance-version update", "시스템 서비스만 쓸 수 있어요. `lance-version update`를 실행해 주세요."},
    {"Another update is running.", "다른 업데이트가 진행 중이에요."},
    {"Current:  {}", "지금 버전: {}"},
    {"Latest:   {}", "새 버전:   {}"},
    {"Release:  {}", "소개:      {}"},
    {"Command:  {}", "명령:      {}"},
    {"Note:     Automatic updates are not available on this distribution. Download the latest release from GitHub.", "참고: 이 배포판에서는 자동으로 업데이트할 수 없어요. GitHub에서 새 버전을 받아 주세요."},
    {"Automatic updates are not available on this distribution. Download v{} from {}", "이 배포판에서는 자동으로 업데이트할 수 없어요. v{} 받기: {}"},
    {"Note: the package of version {} is not available. If the update does not start, it cannot be undone.", "참고: {} 버전의 설치 파일을 구할 수 없어요. 새 버전이 시작되지 않아도 되돌릴 수 없어요."},
    {"Note: this desktop then asks on its own screen before it is shared again. Go on only if somebody is there to allow it.", "참고: 업데이트한 뒤 이 컴퓨터가 화면 공유를 허용할지 직접 물어봐요. 허용해 줄 사람이 앞에 있을 때만 계속하세요."},
    {"The host restarts at the end, which closes the connections to it for a moment.", "마지막에 Lance Version이 다시 시작하면서 연결이 잠깐 끊겨요."},
    {"Could not find the program.", "프로그램을 찾지 못했어요."},
    {"Error: The update failed. Details: {}", "오류: 업데이트하지 못했어요. 자세히 보기: {}"},
    {"Failed to initialize Lance Version host", "Lance Version을 시작할 준비를 하지 못했어요."},
    {"Port {} is already used by a running Lance Version host. It was left alone. Stop it first, or start this one with --port and --https-port.", "이미 실행 중인 Lance Version이 {}번 포트를 쓰고 있어서 그대로 두었어요. 먼저 끄거나, --port와 --https-port로 다른 포트를 골라 주세요."},
    {"Failed to start HTTP server on port {}. Is another program using it?", "{}번 포트를 열지 못했어요. 다른 프로그램이 쓰고 있는지 확인해 주세요."},
    {"Lance Version {} running", "Lance Version {} 실행 중"},
    {"  Local HTTP: {}", "  이 컴퓨터 주소: {}"},
    {"  Viewer URL: {}", "  연결할 주소: {}"},
    {"  Auth Token: {}", "  접속 토큰: {}"},
    {"Press Ctrl+C to stop.", "끄려면 Ctrl+C를 누르세요."},
    {"Shutting down Lance Version...", "Lance Version을 끄고 있어요…"},
    {"Lance Version {} (Linux / X11 / Wayland native host)\n\n"
     "Usage:\n"
     "  lance-version                         Open the native Wayland Hub UI (or 'up' when headless)\n"
     "  lance-version start                   Start lance-version-host.service and wait until ready\n"
     "  lance-version stop                    Stop the running Lance Version host\n"
     "  lance-version status                  Show host status, URL, displays, and diagnostics\n"
     "  lance-version direct on [--port N]    Enable Direct Network (LAN / VPN) listener\n"
     "  lance-version direct off              Disable Direct Network listener\n"
     "  lance-version direct rotate-token     Generate a new Direct Network access token\n"
     "  lance-version direct port <N>         Set Direct Network listener port\n"
     "  lance-version direct status           Show Direct Network status and share URLs\n"
     "  lance-version direct token            Print the Direct Network access token\n"
     "  lance-version update [--check]        Check for updates and install if available\n"
     "  lance-version wake <peer|mac> [--broadcast <ip>]\n"
     "                                     Send Wake-on-LAN packet to an offline peer or MAC\n"
     "  lance-version panel [options]         Open the native Wayland / Omarchy Hub UI\n"
     "  lance-version up [options]            Run the Lance Version host server in the foreground\n"
     "  lance-version --version, -v           Print version\n"
     "  lance-version --help, -h              Show this help\n\n"
     "Options for 'panel':\n"
     "  --port <N>                         Local host HTTP port to query (default: 7442)\n"
     "  --theme <colors.toml>              Override Omarchy theme palette file\n"
     "  --render-preview <out.png>         Render headless 2x HiDPI PNG screenshot and exit\n"
     "  --scale <1..4>                     Scale factor for --render-preview (default: 2)\n\n"
     "Options for 'up':\n"
     "  --port <N>                         Local HTTP listen port (default: 7442)\n"
     "  --https-port <N>                   Tailscale Serve HTTPS port (default: 7443)\n"
     "  --web-dir <DIR>                    Path to web/ static assets\n"
     "  --headless                         Create a headless Hyprland output if no display exists\n"
     "  --direct                           Direct Network mode (0.0.0.0 + session token auth)\n"
     "  --token <TOKEN>                    Custom token for --direct mode\n"
     "  --no-serve                         Do not run 'tailscale serve --bg'\n"
     "  --allow-local                      Allow WebRTC offers from 127.0.0.1 (testing)\n\n"
     "Troubleshooting & agent guide: https://github.com/DAWUNJUNG/lance-version/blob/main/SKILL.md",
     "Lance Version {} (Linux / X11 / Wayland)\n\n"
     "사용법:\n"
     "  lance-version                         창 열기 (화면이 없으면 'up'과 같아요)\n"
     "  lance-version start                   lance-version-host.service를 시작하고 준비될 때까지 기다리기\n"
     "  lance-version stop                    실행 중인 Lance Version 끄기\n"
     "  lance-version status                  상태, 주소, 화면, 진단 정보 보기\n"
     "  lance-version direct on [--port N]    직접 연결 켜기 (같은 네트워크 / VPN)\n"
     "  lance-version direct off              직접 연결 끄기\n"
     "  lance-version direct rotate-token     접속 토큰 새로 만들기\n"
     "  lance-version direct port <N>         직접 연결 포트 정하기\n"
     "  lance-version direct status           직접 연결 상태와 공유 주소 보기\n"
     "  lance-version direct token            접속 토큰 보기\n"
     "  lance-version update [--check]        새 버전이 있으면 업데이트하기 (--check: 확인만)\n"
     "  lance-version wake <기기|MAC> [--broadcast <ip>]\n"
     "                                        꺼진 컴퓨터 깨우기\n"
     "  lance-version panel [옵션]            창 열기\n"
     "  lance-version up [옵션]               이 터미널에서 Lance Version 실행하기\n"
     "  lance-version --version, -v           버전 보기\n"
     "  lance-version --help, -h              이 도움말 보기\n\n"
     "'panel' 옵션:\n"
     "  --port <N>                            이 컴퓨터의 HTTP 포트 (기본: 7442)\n"
     "  --theme <colors.toml>                 Omarchy 색 파일 바꾸기\n"
     "  --render-preview <out.png>            창을 열지 않고 PNG 그림으로 저장하기\n"
     "  --scale <1..4>                        --render-preview 배율 (기본: 2)\n\n"
     "'up' 옵션:\n"
     "  --port <N>                            이 컴퓨터의 HTTP 포트 (기본: 7442)\n"
     "  --https-port <N>                      Tailscale Serve HTTPS 포트 (기본: 7443)\n"
     "  --web-dir <DIR>                       web/ 폴더 위치\n"
     "  --headless                            화면이 없으면 Hyprland 가상 화면 만들기\n"
     "  --direct                              직접 연결로 실행하기 (0.0.0.0 + 접속 토큰)\n"
     "  --token <TOKEN>                       --direct에서 쓸 접속 토큰\n"
     "  --no-serve                            'tailscale serve --bg'를 실행하지 않기\n"
     "  --allow-local                         127.0.0.1에서 오는 연결 허용 (시험용)\n\n"
     "문제 해결 안내: https://github.com/DAWUNJUNG/lance-version/blob/main/SKILL.md"},

    /* --- Windows: commands --- */
    {"Timed out waiting for Lance Version host to check for updates.", "Lance Version이 응답하지 않아 업데이트를 확인하지 못했어요."},
    {"Timed out waiting for Lance Version host to start update.", "Lance Version이 응답하지 않아 업데이트를 시작하지 못했어요."},
    {"Could not communicate with Lance Version host (WinHTTP error {}).", "Lance Version과 통신하지 못했어요. (WinHTTP 오류 {})"},
    {"Could not start update.", "업데이트를 시작하지 못했어요."},
    {"Display:  removed", "화면:     가상 화면을 없앴어요"},
    {"Display:  {}", "화면:     {}"},
    {"Unknown display action `{}`. Expected `add` or `remove`.", "display 뒤에는 `add`나 `remove`만 쓸 수 있어요. (넣은 값: {})"},
    {"Invalid display dimension. Expected an integer between 640 and 32768.", "화면 크기는 640~32768 사이의 숫자로 넣어 주세요."},
    {"Could not locate LanceVersion.exe", "LanceVersion.exe를 찾지 못했어요."},
    {"Could not locate LanceVersion.exe.", "LanceVersion.exe를 찾지 못했어요."},
    {"Could not launch LanceVersion.exe", "LanceVersion.exe를 실행하지 못했어요."},
    {"Unknown command `{}`. Run `lance-version --help` for usage.", "모르는 명령이에요: {}. `lance-version --help`로 사용법을 볼 수 있어요."},
    {"Lance Version is running as a Windows service. Run from an elevated terminal or approve UAC to stop it.", "Lance Version이 Windows 서비스로 실행되고 있어요. 관리자 터미널에서 실행하거나, 확인 창에서 '예'를 눌러야 끌 수 있어요."},
    {"Timed out waiting for Lance Version Windows service to stop.", "Lance Version 서비스가 꺼지지 않아요."},
    {"Device:   {}", "컴퓨터:   {}"},
    {"Version:  {} ({} available; run `lance-version update`)", "버전:     {} (새 버전 {}: `lance-version update`)"},
    {"Version:  {}", "버전:     {}"},
    {"Update:   {}", "업데이트: {}"},
    {"Host:     {}", "시스템:   {}"},
    {"Status:   Ready", "상태:     준비됨"},
    {"Status:   Action required", "상태:     확인이 필요해요"},
    {"Status:   Not running", "상태:     꺼져 있어요"},
    {"URL:      {}", "주소:     {}"},
    {"Direct:   enabled (port {})", "직접 연결: 켜짐 (포트 {})"},
    {"Displays: none", "화면:     없음"},
    {"Displays:", "화면:"},
    {"Sessions: {}", "연결:     {}"},
    {"LastError: {}", "마지막 오류: {}"},
    {"Peers:    unavailable ({})", "내 기기:  볼 수 없어요 ({})"},
    {"Peers:    none", "내 기기:  없음"},
    {"Peers:", "내 기기:"},
    {"Action required:\n  - {}", "확인할 것:\n  - {}"},
    {"Action required:", "확인할 것:"},
    {"Help:     {}", "도움말:   {}"},
    {"No active display detected. Connect or enable a display to share this PC.", "켜진 화면이 없어요. 이 컴퓨터를 공유하려면 화면을 연결하거나 켜 주세요."},
    {"Virtual Display Driver is disabled in Device Manager. Enable it under Display adapters to add a virtual display.", "가상 화면 드라이버가 꺼져 있어요. 장치 관리자의 디스플레이 어댑터에서 켜 주세요."},
    {"Lance Version - Remote desktop over Tailscale\n"
     "\n"
     "Usage:\n"
     "  lance-version                         Open the Lance Version desktop window\n"
     "  lance-version start [--headless]      Launch host in background and wait until ready\n"
     "  lance-version stop                    Stop the running Lance Version host\n"
     "  lance-version status                  Show host status, URL, displays, and online peers\n"
     "  lance-version url                     Print this device's HTTPS remote desktop URL\n"
     "  lance-version update                  Check for updates and install if available\n"
     "  lance-version direct on [--port N]    Enable Direct Network (LAN / VPN) listener\n"
     "  lance-version direct off              Disable Direct Network listener\n"
     "  lance-version direct rotate-token     Generate a new Direct Network passcode\n"
     "  lance-version display add [--width W] [--height H] [--hidpi]\n"
     "                                     Create or resize the virtual display\n"
     "  lance-version display remove          Remove the virtual display\n"
     "  lance-version wake <peer|mac>         Send Wake-on-LAN packet to an offline peer or MAC\n"
     "  lance-version --help                  Show this help message\n"
     "\n"
     "Troubleshooting & agent guide: https://github.com/DAWUNJUNG/lance-version/blob/main/SKILL.md",
     "Lance Version - Tailscale로 연결하는 원격 화면\n"
     "\n"
     "사용법:\n"
     "  lance-version                         창 열기\n"
     "  lance-version start [--headless]      실행하고 준비될 때까지 기다리기\n"
     "  lance-version stop                    실행 중인 Lance Version 끄기\n"
     "  lance-version status                  상태, 주소, 화면, 켜져 있는 내 기기 보기\n"
     "  lance-version url                     이 컴퓨터에 연결할 주소 보기\n"
     "  lance-version update                  새 버전이 있으면 업데이트하기\n"
     "  lance-version direct on [--port N]    직접 연결 켜기 (같은 네트워크 / VPN)\n"
     "  lance-version direct off              직접 연결 끄기\n"
     "  lance-version direct rotate-token     접속 토큰 새로 만들기\n"
     "  lance-version display add [--width W] [--height H] [--hidpi]\n"
     "                                        가상 화면 만들기, 크기 바꾸기\n"
     "  lance-version display remove          가상 화면 없애기\n"
     "  lance-version wake <기기|MAC>         꺼진 컴퓨터 깨우기\n"
     "  lance-version --help                  이 도움말 보기\n"
     "\n"
     "문제 해결 안내: https://github.com/DAWUNJUNG/lance-version/blob/main/SKILL.md"},

    /* --- Windows: windows and setup --- */
    {"TailRemote or another build of this program is on this PC:\r\n{}\r\n\r\nBoth use the same settings and port, so only one can be used. Close or uninstall it first. If it was installed after this build, run this build's setup again afterwards.",
     "이 컴퓨터에 TailRemote나 다른 판이 있어요:\r\n{}\r\n\r\n같은 설정과 포트를 써서 하나만 쓸 수 있어요. 먼저 끄거나 제거해 주세요. Lance Version보다 나중에 설치했다면, 제거한 뒤 Lance Version을 다시 설치해 주세요."},
    {"Another Lance Version build is on this PC. Uninstall it first; nothing was changed.", "이 컴퓨터에 TailRemote나 다른 판이 있어요. 먼저 제거해 주세요. 바뀐 것은 없어요."},
    {"Allows Lance Version to stream and unlock the Windows lock screen and UAC prompts.", "Windows가 잠겨 있거나 관리자 확인 창이 떠 있을 때도 원격으로 보고 누를 수 있게 해요."},
    {"Lance Version Remote Desktop", "Lance Version 원격 화면"},
    {"Lance Version Setup", "Lance Version 설치"},
    {"Lance Version port is already in use", "다른 프로그램이 Lance Version의 포트를 쓰고 있어요."},
    {"Missing Web assets", "프로그램 파일이 일부 없어요. 다시 설치해 주세요."},
    {"Could not generate local management key", "설정 파일을 만들지 못했어요."},
    {"Could not update Windows Firewall rule", "Windows 방화벽 규칙을 바꾸지 못했어요."},
    {"Could not update Windows Firewall rule for port {}", "포트 {}의 Windows 방화벽 규칙을 바꾸지 못했어요."},
    {"Could not bind Direct Network port {}", "{}번 포트를 열지 못했어요. 다른 프로그램이 쓰고 있을 수 있어요."},
    {"Could not save settings", "설정을 저장하지 못했어요."},
    {"Failed to save user preference", "설정을 저장하지 못했어요."},
    {"Cannot resolve executable directory", "프로그램 폴더를 찾지 못했어요."},
    {"Could not disable login startup", "로그인 시 실행을 끄지 못했어요."},
    {"Host unavailable", "Lance Version이 응답하지 않아요."},
    {"Lance Version host did not respond.", "Lance Version이 응답하지 않아요."},
    {"Host update check failed.", "업데이트를 확인하지 못했어요."},
    {"Lost connection to Lance Version host during update.", "업데이트하는 동안 Lance Version과 연결이 끊겼어요."},
    {"Update failed.", "업데이트하지 못했어요."},
    {"Update did not complete.", "업데이트를 마치지 못했어요."},
    {"Update timed out.", "업데이트가 너무 오래 걸려 멈췄어요."},
    {"Could not connect to the Windows Service Control Manager.", "Windows 서비스 관리자에 연결하지 못했어요."},
    {"Could not query the Lance Version service.", "Lance Version 서비스의 상태를 읽지 못했어요."},
    {"Could not query the Lance Version service status.", "Lance Version 서비스의 상태를 읽지 못했어요."},
    {"Timed out waiting for the Lance Version service to start.", "Lance Version 서비스가 시작되지 않아요."},
    {"Timed out waiting for the Lance Version service to stop.", "Lance Version 서비스가 꺼지지 않아요."},
    {"Could not start the Lance Version service.", "Lance Version 서비스를 시작하지 못했어요."},
    {"Could not start the Lance Version service (administrator privileges required).", "Lance Version 서비스를 시작하려면 관리자 권한이 필요해요."},
    {"Administrator privileges are required to start the Lance Version service.", "Lance Version 서비스를 시작하려면 관리자 권한이 필요해요."},
    {"Administrator approval was cancelled while starting the Lance Version service.", "확인 창에서 취소해서 Lance Version 서비스를 시작하지 못했어요."},
    {"Administrator privileges required.", "관리자 권한이 필요해요."},
    {"Administrator approval required.", "확인 창에서 '예'를 눌러야 해요."},
    {"Administrator approval was cancelled.", "확인 창에서 취소했어요."},
    {"Uninstall could not be completed.", "제거하지 못했어요."},
    {"Installation could not be completed.", "설치하지 못했어요."},
    {"Choose a different install folder.", "다른 설치 폴더를 골라 주세요."},
    {"Please choose a valid install folder.", "설치할 폴더를 골라 주세요."},
    {"Choose a folder inside the drive.", "드라이브 안의 폴더를 골라 주세요."},
    {"Selected path is not a folder.", "고른 것이 폴더가 아니에요."},
    {"Selected folder is not empty. Choose an empty folder or the existing Lance Version folder.", "고른 폴더가 비어 있지 않아요. 빈 폴더나 지금 쓰는 Lance Version 폴더를 골라 주세요."},
    {"Could not unpack the installer files.", "설치 파일을 풀지 못했어요."},
    {"The installer files are incomplete.", "설치 파일이 온전하지 않아요. 다시 받아 주세요."},
    {"Could not read the installer files.", "설치 파일을 읽지 못했어요."},
    {"Could not open the installer package.", "설치 파일을 열지 못했어요."},
    {"Could not prepare the install folder.", "설치 폴더를 준비하지 못했어요."},
    {"Could not set up the install folder.", "설치 폴더를 준비하지 못했어요."},
    {"Could not copy all files. Close Lance Version and try again.", "파일을 다 복사하지 못했어요. Lance Version을 끄고 다시 해 주세요."},
    {"Lance Version was installed, but Remote Unlock could not be set up.", "Lance Version은 설치했지만 원격 잠금 해제는 켜지 못했어요."},
    {"Lance Version was installed, but Remote Unlock could not start.", "Lance Version은 설치했지만 원격 잠금 해제가 시작되지 않았어요."},
    {"Could not remove Remote Unlock.", "원격 잠금 해제를 끄지 못했어요."},
    {"The new version did not start, so the previous version was put back.", "새 버전이 시작되지 않아 이전 버전으로 되돌렸어요."},
    {"Another Lance Version setup is still running. Try again in a few minutes.", "다른 설치가 아직 진행 중이에요. 몇 분 뒤에 다시 해 주세요."},
    {"Could not update the virtual display settings.", "가상 화면 설정을 바꾸지 못했어요."},
    {"Could not update virtual display mode.", "가상 화면의 크기를 바꾸지 못했어요."},
    {"Virtual Display Driver is not installed.", "가상 화면 드라이버가 설치되어 있지 않아요."},
    {"Virtual display is disabled on this PC.", "이 컴퓨터에서 가상 화면이 꺼져 있어요."},
    {"Could not re-enable the virtual display.", "가상 화면을 다시 켜지 못했어요."},
    {"Could not update the virtual display.", "가상 화면을 바꾸지 못했어요."},
    {"Cannot remove the only active display.", "하나뿐인 화면은 없앨 수 없어요."},
    {"Virtual display could not be detached from desktop.", "가상 화면을 없애지 못했어요."},
    {"Could not create virtual display.", "가상 화면을 만들지 못했어요."},
    {"Could not remove virtual display.", "가상 화면을 없애지 못했어요."},
    {"Could not install Virtual Display Driver.", "가상 화면 드라이버를 설치하지 못했어요."},
    {"Could not download Virtual Display Driver.", "가상 화면 드라이버를 받지 못했어요."},
    {"Driver package path is invalid.", "드라이버 파일을 찾지 못했어요."},
    {"Driver SHA-256 verification failed.", "받은 드라이버가 원래 파일과 달라서 설치하지 않았어요."},
    {"Failed to prepare Virtual Display Driver staging folder.", "드라이버를 풀 폴더를 만들지 못했어요."},
    {"Could not prepare Virtual Display Driver staging folder.", "드라이버를 풀 폴더를 만들지 못했어요."},
    {"Failed to extract Virtual Display Driver archive.", "드라이버 파일을 풀지 못했어요."},
    {"Driver package contains unsupported links.", "드라이버 파일이 온전하지 않아 설치하지 않았어요."},
    {"Driver package is missing required MttVDD files.", "드라이버 파일이 온전하지 않아 설치하지 않았어요."},
    {"The virtual display driver is not available for Windows on Arm.", "ARM용 Windows에서는 가상 화면 드라이버를 쓸 수 없어요."},
    {"Driver installed, but virtual display adapter was not detected.", "드라이버는 설치했지만 가상 화면이 보이지 않아요."},
    {"LanceVersion.exe not found next to panel.", "LanceVersion.exe를 찾지 못했어요."},
    {"Failed to launch elevated driver installer (error {}).", "드라이버 설치를 시작하지 못했어요. (오류 {})"},
    {"Virtual Display Driver installation timed out.", "드라이버 설치가 너무 오래 걸려 멈췄어요."},
    {"Network request failed (error {})", "네트워크에 연결하지 못했어요. (오류 {})"},
    {"Connection failed", "연결하지 못했어요."},
    {"Download interrupted", "받는 도중에 끊겼어요."},
    {"Disk write failed", "디스크에 저장하지 못했어요."},
    {"Downloaded file is empty", "받은 파일이 비어 있어요."},
    {"Downloaded file exceeds size limit", "받은 파일이 너무 커요."},
    {"Minimize", "최소화"},
    {"Close", "닫기"},

    /* --- wide ones, below everything they could hide --- */
    {"HTTP {}", "서버가 요청을 처리하지 못했어요. (HTTP {})"},
    {"Direct:   {} (port {}; starts on next `lance-version start`)", "직접 연결: {} (포트 {}, 다음에 `lance-version start`를 실행하면 시작해요)"},
    {"Direct:   {} (port {})", "직접 연결: {} (포트 {})"},
    {"Could not start {}: {}", "시작하지 못했어요 ({}): {}"},
    {"Could not start {}.", "시작하지 못했어요. ({})"},
    {"Could not stop {}: {}", "끄지 못했어요 ({}): {}"},
    {"Could not stop {}.", "끄지 못했어요. ({})"},
    {"{} connected", "{}개 연결됨"},
    {"Error: {}", "오류: {}"},
};

static inline bool tr_ko_match(const char *pattern, const char *text, const char *end, const char *(*part)[2]) {
    for (; !(pattern[0] == '{' && pattern[1] == '}'); ++pattern, ++text) {
        if (!*pattern) return text == end;
        if (text == end || *text != *pattern) return false;
    }
    for (const char *stop = text + 1; stop <= end; ++stop) {
        if (tr_ko_match(pattern + 2, stop, end, part + 1)) {
            part[0][0] = text;
            part[0][1] = stop;
            return true;
        }
    }
    return false;
}

static inline void tr_ko_add(char *out, size_t cap, size_t *len, const char *text, size_t n) {
    if (*len + n < cap) memcpy(out + *len, text, n);
    *len += n;
}

static inline bool tr_ko_put(char *out, size_t cap, size_t *len, const char *text, const char *end, bool inner) {
    const char *part[8][2];
    for (size_t i = 0; i < sizeof tr_ko_table / sizeof tr_ko_table[0]; ++i) {
        if (!tr_ko_match(tr_ko_table[i][0], text, end, part)) continue;
        int next = 0;
        for (const char *ko = tr_ko_table[i][1], *gap; ; ko = gap + 2) {
            gap = strstr(ko, "{}");
            tr_ko_add(out, cap, len, ko, gap ? (size_t)(gap - ko) : strlen(ko));
            if (!gap) return true;
            tr_ko_put(out, cap, len, part[next][0], part[next][1], true);
            ++next;
        }
    }
    for (const char *comma = text; inner && comma + 1 < end; ++comma) {
        if (comma[0] != ',' || comma[1] != ' ' || comma == text || comma + 2 == end) continue;
        const size_t before = *len;
        bool found = tr_ko_put(out, cap, len, text, comma, false);
        tr_ko_add(out, cap, len, ", ", 2);
        found = tr_ko_put(out, cap, len, comma + 2, end, true) || found;
        if (!found) *len = before; else return true;
        break;
    }
    tr_ko_add(out, cap, len, text, (size_t)(end - text));
    return false;
}

/* False when there is no Korean text for it, or no room. Line ends around the text stay. */
static inline bool tr_ko_text(const char *text, char *out, size_t cap) {
    size_t len = 0;
    const char *end = text + strlen(text), *stop = end;
    const char *start = text + strspn(text, "\n");
    while (stop > start && stop[-1] == '\n') --stop;
    if (start == stop) return false;
    tr_ko_add(out, cap, &len, text, (size_t)(start - text));
    if (!tr_ko_put(out, cap, &len, start, stop, true)) return false;
    tr_ko_add(out, cap, &len, stop, (size_t)(end - stop));
    if (len >= cap) return false;
    out[len] = '\0';
    return true;
}
