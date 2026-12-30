# Security Policy

This is an unofficial fork of [TailRemote](https://github.com/LewisOrton/tailremote). Report problems here, not upstream, unless they also exist in the unmodified upstream version.

## Reporting a vulnerability

Do not open a public issue. Use [private vulnerability reporting](https://github.com/DAWUNJUNG/tailremote/security/advisories/new) and include the affected part (host and operating system, viewer app, packaging), the version or commit, and the steps to reproduce. Remove tokens, addresses and host names.

Only the latest release and `main` receive fixes.

## Security model

- **Tailscale mode**: the page is published with Tailscale Serve over HTTPS to your tailnet; media uses WebRTC (DTLS/SRTP). Who may connect is decided by your tailnet's access rules. There is no extra password or approval per session: **everybody the tailnet lets in controls the computer**. Never enable Funnel.
- **Direct mode (LAN / VPN)**: plain HTTP protected by a token and rate limiting. Someone who can read the network traffic can read the token. Use it only on a trusted network. On Linux it is on by default when Tailscale is not installed.
- **Local requests** need a key stored in the user's settings folder, so other local users and web pages cannot control the host.
- **Framing**: pages can be framed by the same origin only.
- **Updates**: the release manifest is signed with Ed25519 and names the SHA-256 of every package; hosts accept nothing else. Packages have no commercial code signature, so check a first download against `SHA256SUMS`, or with `gh attestation verify FILE --repo DAWUNJUNG/tailremote`.
- No telemetry. Hosts contact GitHub for updates and, when used, Tailscale.
