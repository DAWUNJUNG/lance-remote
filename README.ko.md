# Lance Remote

[English](README.md) · 한국어 · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

내 컴퓨터와 휴대폰에서 다른 컴퓨터의 화면을 보고 조작하는 프로그램이에요. [Tailscale](https://tailscale.com)로 연결하고, macOS·Windows·Linux·안드로이드에서 쓸 수 있어요.

[TailRemote](https://github.com/LewisOrton/tailremote)를 바탕으로 만든 비공식 버전이에요. TailRemote를 만든 분과는 관계가 없어요. 더 자세한 내용은 [영어 안내](README.md)에 있어요.

## 설치

1. 모든 컴퓨터와 휴대폰에 [Tailscale](https://tailscale.com/download)을 설치하고 같은 계정으로 로그인하세요. 처음 한 번, [Tailscale 관리 페이지](https://login.tailscale.com/admin/dns)의 DNS 메뉴에서 MagicDNS와 HTTPS Certificates를 켜 주세요.
2. [Releases](https://github.com/DAWUNJUNG/lance-remote/releases)에서 아래 표의 파일을 받아 설치하세요. **원격 컴퓨터**는 멀리서 쓰고 싶은 컴퓨터이고, **이 기기**는 지금 앞에 두고 쓰는 컴퓨터나 휴대폰이에요.

| 시스템 | 원격 컴퓨터 | 이 기기 |
| --- | --- | --- |
| macOS 13+ | `LanceRemote-<version>-arm64.dmg` / `-x86_64.dmg` | `LanceRemote-Viewer-<version>-mac-arm64.dmg` / `-x64.dmg` |
| Windows 10/11 | `LanceRemote-<version>-windows-x64-setup.exe` / `-arm64-setup.exe` | `LanceRemote-Viewer-<version>-win-<arch>.exe` |
| Debian, Ubuntu | `lance-remote-host_<version>_<arch>.deb` (Ubuntu 22.04와 Debian 12는 `_compat.deb`) | `LanceRemote-Viewer-<version>-linux-<arch>.deb` |
| RHEL, Rocky, Alma, Fedora | `lance-remote-host-<version>-1.<arch>.rpm` | `LanceRemote-Viewer-<version>-linux-<arch>.rpm` |
| 안드로이드 | `LanceRemote-Android-PhoneControl-<version>.apk` (안드로이드 13+) | `LanceRemote-Android-<version>.apk` (안드로이드 9+) |
| iPhone, iPad | – | 브라우저에서 원격 컴퓨터의 주소를 여세요 |

`<version>`은 Releases에 있는 가장 새로운 번호예요. Mac 파일은 Apple 칩이면 `arm64`, Intel이면 `x86_64`나 `x64`예요. Windows와 Linux PC는 대부분 `x64`(`amd64`, `x86_64`)예요.

유료 인증서가 없어서 처음 설치할 때 경고가 나와요. macOS에서는 앱을 한 번 연 다음 시스템 설정 → 개인정보 보호 및 보안 → 「그래도 열기」를, Windows에서는 「추가 정보」 → 「실행」을 누르세요. 안드로이드에서는 이 출처의 앱 설치를 허용할지 물어봐요. 삼성 휴대폰에서 설치가 막히면 설정 → 보안 및 개인정보 보호 → 「보안 위험 자동 차단」을 잠시 꺼 주세요.

안드로이드 앱은 두 가지예요. 이름에 `PhoneControl`이 없는 파일은 다른 기기에 연결하는 데만 써요. 보통은 이 파일이면 돼요. `PhoneControl`은 그 휴대폰을 다른 기기에서 조종할 수도 있는 앱이라 접근성 권한이 들어 있어요. Google Play 프로텍트는 스토어 밖에서 받은 앱에 이 권한이 있으면 설치를 막아요. 해로운 것이 발견돼서가 아니라 그 권한 때문이에요. 이 휴대폰을 조종해야 한다면 `PhoneControl`을 그 위에 설치하세요. 목록은 그대로 남아요. Play 프로텍트가 막으면 Play 스토어에서 「Play 프로텍트로 앱 검사」를 잠시 꺼야만 설치할 수 있어요. 설치한 뒤에는 꼭 다시 켜 주세요.

연결하는 쪽의 PC와 안드로이드 앱은 쓰지 않을 때 저절로 업데이트돼요. 안드로이드에서는 처음 한 번만 허용하면 돼요. 안드로이드 9~11에서는 업데이트할 때마다 직접 눌러 주세요. 원격 컴퓨터의 자동 업데이트는 꺼져 있어요. Mac과 Windows에서는 Lance Remote 아이콘의 메뉴에서 켤 수 있어요. Linux용 `.deb`와 `.rpm`은 새 버전이 나온 것만 알려 줘요.

## 처음 연결하기

1. 원격 컴퓨터에서 Lance Remote를 켜세요. 원격 컴퓨터가 Mac이면 화면 기록과 손쉬운 사용을 허용해 주세요. Linux에서는 평소 쓰는 계정으로 실행하세요: `systemctl --user enable --now lance-remote-host.service` (자세한 내용은 [linux/README.md](linux/README.md))
2. 이 기기에서 Lance Remote Viewer를 켜고 원격 컴퓨터를 고르세요. 휴대폰에서는 원격 컴퓨터의 Lance Remote 창에 있는 QR 코드를 찍으면 돼요. 이 기기가 Mac이면 손쉬운 사용만 허용하면 돼요.

기본 설정에서는 원격 컴퓨터에 같은 Tailscale에 있는 기기에서만 연결할 수 있어요. 비밀번호는 따로 없어요. 처음 켤 때 내 Tailscale에 있던 기기는 바로 연결되고, 나중에 새로 들어온 기기는 처음 한 번 허용해 줘야 해요. 허용한 기기는 화면의 「화질」 → 「기기 관리」에서 보고 뺄 수 있어요. 컴퓨터 한 대는 한 번에 한 기기만 쓸 수 있고, 다른 기기에서는 「여기서 사용하기」를 누르면 이어서 쓸 수 있어요. 자세한 내용은 [SECURITY.md](SECURITY.md)에 있어요.

## 보기만 하기

화면만 지켜볼 때는 도구 모음의 「보기만」을 누르세요. 눌러도 원격 컴퓨터에 전해지지 않아서 실수로 건드릴 일이 없어요. 끌 때까지 그대로예요. 앱은 모니터마다, 브라우저는 컴퓨터 전체에 기억해요. 내 실수를 막아 주는 기능이지 다른 사람을 막는 기능은 아니에요.

## 안드로이드 휴대폰을 원격으로 쓰기

처음에는 꺼져 있어요. 휴대폰의 Lance Remote에서 설정 → 「이 휴대폰 원격 조종」을 열어 스위치를 켜고, 안드로이드의 접근성과 알림에서 Lance Remote를 허용해 주세요. 다른 기기의 목록에서 그 휴대폰을 고르고 「휴대폰에 허용 요청하기」를 누른 뒤, 양쪽에 같은 숫자가 보이면 휴대폰에서 「허용」을 누르세요. 기기마다 한 번만 하면 돼요. 휴대폰에 나오는 링크를 열거나 QR 코드를 찍어도 연결돼요. 링크에 접속 코드가 들어 있으니 다른 사람에게 보내지 마세요.

- 화면을 보고 누르고 밀고 글자를 입력할 수 있어요. 한글도 돼요.
- 「화면 공유 허용」을 한 번 누르면 화면이 부드러워져요. 그 전에는 1초에 세 장쯤 보여요.
- PIN이나 비밀번호로 잠긴 휴대폰은 멀리서도 풀 수 있어요. 푼 사람이 나가면 다시 잠겨요. 패턴은 안 되니 PIN으로 바꿔 주세요.
- 휴대폰을 다시 켠 뒤에는 한 번 직접 잠금을 풀어야 해요.
- 은행 앱이나 비밀번호 화면은 검게 보여요.
- 휴대폰에서 Tailscale이 켜져 있어야 해요. 링크를 여는 기기에서도 켜 두세요.

## 단축키

- **창을 닫거나 앱을 끝내는 단축키(⌘W, ⌘Q, Alt+F4, Ctrl+W)는 앱에서 쓰면 원격 컴퓨터로만 가요.** 브라우저에서 쓰면 브라우저 탭이 닫힐 수 있으니 앱을 쓰세요. 「보기만」일 때는 이 컴퓨터에서 작동해요.
- ⌘Tab, ⌘Space, Alt+Tab, Windows 키를 잠시 이 컴퓨터에서 쓰려면 **Ctrl+Alt+Shift+F12**를 누르세요. 한 번 더 누르면 다시 원격 컴퓨터로 가요. 창을 닫거나 앱을 끝내는 단축키(⌘Q, ⌘W, Alt+F4, Ctrl+W)는 그동안에도 원격 컴퓨터로 가요. 다만 Linux에서는 이때 Alt+F4를 누르면 앱이 닫혀요.
- **Ctrl+Alt+Shift+M**을 누르면 앱의 도구 모음으로 가요.
- Mac에서 Windows나 Linux를 쓸 때 ⌘C와 ⌘V는 Ctrl+C와 Ctrl+V로 바뀌어 전달돼요. Linux 터미널에서는 복사는 ⇧⌘C, 붙여넣기는 ⇧⌘V예요.

## 끄기, 지우기

- **Mac**: 아이콘 메뉴의 「종료」를 누르면 아무도 연결할 수 없어요. 지울 때는 창에서 「원격 잠금 해제」를 먼저 끄고 종료한 다음 앱을 휴지통에 넣으세요.
- **Windows**: 「원격 잠금 해제」가 켜져 있으면 창에서 먼저 끄고, 아이콘 메뉴에서 종료하세요. 지울 때는 설정 → 앱에서 제거하세요.
- **Linux**: `systemctl --user disable --now lance-remote-host.service`로 끄고, `apt remove`나 `dnf remove`로 지우세요.

## 의견 보내기

문제나 바라는 점은 [이슈](https://github.com/DAWUNJUNG/lance-remote/issues)로 알려 주세요. 코드 수정 요청(Pull Request)은 받지 않아요.

## 라이선스

TailRemote와 같은 [AGPL-3.0](LICENSE)이에요.
