# In a company

Lance Remote has no user accounts of its own. **Every device that your tailnet lets in can control a computer that runs it**, and a tailnet without rules of its own lets everybody in everywhere. Set these things up before you install it on the computers of several people.

## 1. Say who may reach which computer

In the Tailscale admin console under **Access controls**. This example lets everybody reach their own devices, and the support team the computers with the tag `office-pc` as well:

```jsonc
{
  "groups": { "group:support": ["alice@example.com", "bob@example.com"] },
  "tagOwners": { "tag:office-pc": ["autogroup:admin"] },
  "grants": [
    { "src": ["autogroup:member"], "dst": ["autogroup:self"], "ip": ["*"] },
    { "src": ["group:support"], "dst": ["tag:office-pc"], "ip": ["tcp:7443", "udp:*"] }
  ]
}
```

- Remove the rule that allows everything (`"src": ["*"], "dst": ["*"]`). Rules only add up: while it is there, no other rule restricts anything.
- `tcp:7443` is the page of a computer, `udp:*` the picture, sound and input. An Android phone that is controlled uses `tcp:7444` instead of `tcp:7443`.
- Everything else in your network that goes through Tailscale needs its own rule then. Look at what you use first, and try the result with one computer.

Tailscale's own pages: [grants](https://tailscale.com/docs/reference/syntax/grants), [examples](https://tailscale.com/docs/reference/examples/grants), [policy file](https://tailscale.com/docs/features/tailnet-policy-file).

## 2. Keep the doors closed

- Two-factor sign-in for the accounts that sign in to Tailscale: whoever takes over such an account is in your network.
- Remove the devices of people who leave.
- Leave Direct mode off, and never turn on Tailscale Funnel for this program.
- Turn Remote Unlock on only where somebody has to get past the lock screen. Windows setup turns it on unless you untick it.

## 3. Know the limits

- No message appears on a computer when somebody connects; the icon shows how many devices are connected.
- "View only" is a safety catch for the one who watches. Whoever may connect may also control.
- There is no record of who connected and when.
- The packages have no commercial code signature. Check a download against `SHA256SUMS`, or with `gh attestation verify FILE --repo DAWUNJUNG/lance-remote`.

[SECURITY.md](../SECURITY.md) has the whole security model. This program comes without any warranty, see the [license](../LICENSE). Nobody outside the project has audited it.
