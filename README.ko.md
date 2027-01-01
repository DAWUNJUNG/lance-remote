# Lance Version

[English](README.md) · 한국어 · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

내 컴퓨터와 휴대폰에서 다른 컴퓨터의 화면을 보고 조작하는 프로그램이에요. [Tailscale](https://tailscale.com)로 연결하고, macOS·Windows·Linux·안드로이드에서 쓸 수 있어요.

[TailRemote](https://github.com/LewisOrton/tailremote)를 바탕으로 만든 비공식 버전이에요. TailRemote를 만든 분과는 관계가 없어요. 더 자세한 내용은 [영어 안내](README.md)에 있어요.

## 설치

1. 모든 컴퓨터와 휴대폰에 [Tailscale](https://tailscale.com/download)을 설치하고 같은 계정으로 로그인하세요.
2. [Releases](https://github.com/DAWUNJUNG/lance-version/releases)에서 아래 표의 파일을 받아 설치하세요. **원격 컴퓨터**는 멀리서 쓰고 싶은 컴퓨터이고, **이 기기**는 지금 앞에 두고 쓰는 컴퓨터나 휴대폰이에요.

| 시스템 | 원격 컴퓨터 | 이 기기 |
| --- | --- | --- |
| macOS 13+ | `LanceVersion-<version>-arm64.dmg` / `-x86_64.dmg` | `LanceVersion-Viewer-<version>-mac-arm64.dmg` / `-x64.dmg` |
| Windows 10/11 | `LanceVersion-<version>-windows-x64-setup.exe` / `-arm64-setup.exe` | `LanceVersion-Viewer-<version>-win-<arch>.exe` |
| Debian, Ubuntu | `lance-version-host_<version>_<arch>.deb` (Ubuntu 22.04와 Debian 12는 `_compat.deb`) | `LanceVersion-Viewer-<version>-linux-<arch>.deb` |
| RHEL, Rocky, Alma, Fedora | `lance-version-host-<version>-1.<arch>.rpm` | `LanceVersion-Viewer-<version>-linux-<arch>.rpm` |
| 안드로이드 | `LanceVersion-Android-<version>.apk` (안드로이드 13+) | `LanceVersion-Android-<version>.apk` (안드로이드 9+) |
| iPhone, iPad | – | 브라우저에서 원격 컴퓨터의 주소를 여세요 |

Mac 파일은 Apple 칩이면 `arm64`, Intel이면 `x86_64`나 `x64`예요.

유료 인증서가 없어서 처음 설치할 때 경고가 나와요. macOS에서는 앱을 한 번 연 다음 시스템 설정 → 개인정보 보호 및 보안 → 「그래도 열기」를, Windows에서는 「추가 정보」 → 「실행」을 누르세요. 안드로이드에서는 이 출처의 앱 설치를 허용할지 물어봐요.

## 처음 연결하기

1. 원격 컴퓨터에서 Lance Version을 켜세요. 원격 컴퓨터가 Mac이면 화면 기록과 손쉬운 사용을 허용해 주세요.
2. 이 기기에서 Lance Version Viewer를 켜고 원격 컴퓨터를 고르세요. 휴대폰에서는 원격 컴퓨터의 Lance Version 창에 있는 QR 코드를 찍으면 돼요. 이 기기가 Mac이면 손쉬운 사용만 허용하면 돼요.

기본 설정에서는 원격 컴퓨터에 같은 Tailscale에 있는 기기에서만 연결할 수 있어요.

## 안드로이드 휴대폰을 원격으로 쓰기

처음에는 꺼져 있어요. 휴대폰의 Lance Version에서 설정 → 「이 휴대폰 원격 조종」을 열어 스위치를 켜고, 안드로이드의 접근성과 알림에서 Lance Version을 허용해 주세요. 거기 나오는 링크를 다른 기기에서 열거나 QR 코드를 찍으면 연결돼요. 링크에 접속 코드가 들어 있으니 다른 사람에게 보내지 마세요.

- 화면을 보고 누르고 밀고 글자를 입력할 수 있어요. 한글도 돼요.
- 「화면 공유 허용」을 한 번 누르면 화면이 부드러워져요. 그 전에는 1초에 세 장쯤 보여요.
- PIN이나 비밀번호로 잠긴 휴대폰은 멀리서도 풀 수 있어요. 푼 사람이 나가면 다시 잠겨요. 패턴은 안 되니 PIN으로 바꿔 주세요.
- 휴대폰을 다시 켠 뒤에는 한 번 직접 잠금을 풀어야 해요.
- 은행 앱이나 비밀번호 화면은 검게 보여요.
- 휴대폰에서 Tailscale이 켜져 있어야 해요. 링크를 여는 기기에서도 켜 두세요.

## 단축키

- **창을 닫거나 앱을 끝내는 단축키(⌘W, ⌘Q, Alt+F4, Ctrl+W)는 앱에서 쓰면 원격 컴퓨터로만 가요.** 브라우저에서 쓰면 브라우저 탭이 닫힐 수 있으니 앱을 쓰세요.
- ⌘Tab, ⌘Space, Alt+Tab, Windows 키를 잠시 이 컴퓨터에서 쓰려면 **Ctrl+Alt+Shift+F12**를 누르세요. 한 번 더 누르면 다시 원격 컴퓨터로 가요. 창을 닫거나 앱을 끝내는 단축키(⌘Q, ⌘W, Alt+F4, Ctrl+W)는 그동안에도 원격 컴퓨터로 가요. 다만 Linux에서는 이때 Alt+F4를 누르면 앱이 닫혀요.
- **Ctrl+Alt+Shift+M**을 누르면 앱의 도구 모음으로 가요.
- Mac에서 Windows나 Linux를 쓸 때 ⌘C와 ⌘V는 Ctrl+C와 Ctrl+V로 바뀌어 가요. Linux 터미널에서는 복사는 ⇧⌘C, 붙여넣기는 ⇧⌘V예요.

## 의견 보내기

문제나 바라는 점은 [이슈](https://github.com/DAWUNJUNG/lance-version/issues)로 알려 주세요. 코드 수정 요청(Pull Request)은 받지 않아요.

## 라이선스

TailRemote와 같은 [AGPL-3.0](LICENSE)이에요.
