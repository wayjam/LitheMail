# Security Policy

## Supported Versions

Security fixes are applied to the latest release and the `main` branch.

| Version | Supported |
| --- | --- |
| Latest release | Yes |
| `main` | Yes |
| Older releases | No |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please report them privately using GitHub's Private Vulnerability Reporting:

- https://github.com/wayjam/LitheMail/security/advisories/new

When reporting, please include:

- A clear description of the vulnerability and its potential impact.
- Step-by-step reproduction instructions, proof-of-concept, or affected endpoints/files.
- Deployment mode (Cloudflare Workers or Self-Hosted Node.js/Docker) and version/commit hash.

You can expect an initial acknowledgment within a few days, and we will work with you on a fix and coordinated disclosure timeline.

## Out of Scope

The following are generally out of scope:

- The static GitHub Pages demo (`https://wayjam.github.io/LitheMail/`), which intentionally uses mock data and public `demo` / `demo` credentials.
- Issues that require existing administrator, Cloudflare Wrangler, or host/container shell access.
- Missing HTTP headers or theoretical findings without a demonstrable security impact.

## Built-in Security Controls

LitheMail is designed with the following defaults (please report any bypasses):

- Mandatory TOTP 2FA, one-time recovery codes, and WebAuthn Passkeys.
- Zero-permission sandboxed HTML email iframes with strict CSP.
- Encrypted notification and webhook secrets at rest (`NOTIFICATION_SECRET`).
- Same-origin CSRF protection and scoped App Tokens (`mw_jmap_…`) for JMAP/MCP.
