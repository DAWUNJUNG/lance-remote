# Security Policy

Lance Remote is an unofficial, modified fork of [TailRemote](https://github.com/LewisOrton/tailremote). Report problems here, not upstream, unless they also exist in the unmodified upstream version.

## Reporting a vulnerability

Do not open a public issue. Use [private vulnerability reporting](https://github.com/DAWUNJUNG/lance-remote/security/advisories/new) and include the affected part (host and operating system, viewer app, packaging), the version or commit, and the steps to reproduce. Remove tokens, addresses and host names.

Only the latest release and `main` receive fixes.

## Security model

- **Tailscale mode**: the page is published with Tailscale Serve over HTTPS to your tailnet; media uses WebRTC (DTLS/SRTP). Your tailnet's access rules decide who reaches the computer, and the list below who may use it. There is no extra password per session: **a device on that list controls the computer**. Never enable Funnel.
- **New devices ask once** (2.5.110): a device that joins the tailnet later gets only the page and the name of the computer, until somebody says yes at the computer or on a device that may already connect. Both sides show the same number.
  - *The first start* of a version with this list puts every device on it that the tailnet knows at that moment, so that nobody is locked out by an update. Look through the list once: in the page under Quality → Devices, in the menu of the Mac, or with `lance-remote devices`.
  - *A device is its Tailscale node*, which Tailscale proves to the computer. Names are only shown. One that is signed out and in again as a new node asks again.
  - *Whoever may connect may also change the list*, from their own device. Taking a device off the list ends its connection.
  - *It can be turned off*; then everybody the tailnet lets in may connect, as before. If the list cannot be read, nobody new or old gets in until somebody at the computer decides.
  - *A stolen device* that is on the list stays on it. Take it off the list, and out of the tailnet.
- **One device at a time** (2.5.110): while a device uses a computer, another one is told which, and can take over with a press. The first one is disconnected then and is told so. Several windows of the same device count as one.
- **The last 200 entries** of who asked, was let in, was refused, was removed or connected are kept on the computer, in the settings folder of its user. They are shown to those who may connect and go nowhere else. Whoever controls the computer can delete them: they help to notice something, they prove nothing.
- **What the person at the computer sees**: on macOS the menu bar icon, on Windows the tooltip of the tray icon and the window, on Linux the panel (Wayland) or `lance-remote status` says how many devices are connected. No message appears when somebody connects, and "View only" in a viewer protects against slips of one's own hand only: it is the viewer that holds back, not the host. Whoever must not control a computer must not be let in by the tailnet's access rules.
- **Remote Unlock** lets a connected person use the lock screen (and on Windows the UAC prompts). Windows setup turns it on unless you untick it: it is a system service. On a Mac it is a helper that is installed only when you turn it on.
- **Your own computer's address** gets only the page, its status and the list of devices from the host: a program of another user on the same computer cannot use the tailnet address to control it.
- **On the local network** the host announces itself by name over Bonjour / mDNS, so that the apps can find it. This tells others on that network that it is there, and its tailnet name; it lets nobody in.
- **Direct mode (LAN / VPN)**: plain HTTP protected by a token and rate limiting. Someone who can read the network traffic can read the token. Use it only on a trusted network. It is off unless you turn it on. The list of devices does not cover it: there the token decides.
- **Controlling an Android phone** is off unless the person at the phone turns it on, twice: in the app and in Android's Accessibility settings.
  - *Reach*: the phone listens on port 7444 of its own Tailscale addresses only and answers devices of the tailnet only. It speaks plain HTTP, because a phone has no certificate; the way between two devices is encrypted by Tailscale (WireGuard), and picture and input by WebRTC (DTLS/SRTP). The apps send nothing unencrypted unless the name leads into Tailscale; the desktop app also drops an answer that came from elsewhere. A browser has no such check, so **open the link only while Tailscale is on**: otherwise whoever runs the network you are in could read the access code from it, and use it once inside your tailnet.
  - *Access code*: 128 random bits made on the phone. **Whoever has the link and is in the tailnet can use the phone as if it were in their hand**, including what its apps can pay or send. Without it the phone tells only its name. "Make a new access code" ends the old one. Opening the link leaves it in that browser's history. On the phone it is kept encrypted with a key of Android's Keystore, which does not leave the phone; on a rooted phone that is no protection.
  - *Who is at the phone stays in charge*: a notification shows that it is on and who is connected, with a button to turn it off; without that notification nobody is let in. "Disconnect" holds until the other person asks again.
  - *Screens that an app keeps out of pictures* (banks, passwords) stay black. What such a screen tells Android's accessibility services about its buttons, their names and places, goes to the connected device, so that it can press them. Fields where somebody types give only their label, never what is in them. A button whose name holds something private, such as an account in a list, shows that name.
  - *What Android 16 reserves for a hand at the phone* (installing an app, permissions, Play Protect) cannot be pressed from afar. Lance Remote does not try to get around that.
  - *PIN and password* are entered in the viewer, go over the encrypted WebRTC channel to the lock screen's own buttons, and are neither stored nor logged nor retried. Buttons of notifications and other apps are never pressed with them. The phone locks again when the one who unlocked it is gone.
  - *Accessibility* is a strong permission: it lets the app read the screen's buttons and press them. It is used only while somebody is connected, for their input, the lock screen and the one dialog that allows screen sharing, and that only after the remote person pressed for it.
  - *Not covered*: a harmful app on the phone itself. It can take the port while this feature is off and pass itself off as the phone. The phone then makes a new code, but such a phone should not be trusted with a PIN.
- **Local requests** need a key stored in the user's settings folder, so other local users and web pages cannot control the host.
- **Framing**: pages can be framed by the same origin only.
- **Updates**: the release manifest is signed with Ed25519 and names the SHA-256 of every package; hosts accept nothing else. Packages have no commercial code signature, so check a first download against `SHA256SUMS`, or with `gh attestation verify FILE --repo DAWUNJUNG/lance-remote`.
- No telemetry. Hosts contact GitHub for updates and, when used, Tailscale.

## Known and accepted

- **Another user of the same Windows computer can keep the host from starting**: they can occupy the name of its lock before it starts, or end its service loop. They gain no access and see nothing.
- **A harmful program of your own account** can do what you can do. It can read the key for local requests and change the settings; nothing here protects against it.
- **Who may connect may also control.** The host tells devices apart, not people. In a company, read [docs/COMPANIES.md](docs/COMPANIES.md) first.

## What has been checked

Before each release the code goes through CodeQL (C, C++, Swift, Kotlin, JavaScript, Python and the workflows), Semgrep, OSV-Scanner, gitleaks and zizmor, and the C code runs its tests with AddressSanitizer and UndefinedBehaviorSanitizer. That finds known kinds of mistakes. It does not replace an audit by people from outside, which this project has not had.
