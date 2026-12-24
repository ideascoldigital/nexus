# Security Policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them
privately via
[GitHub's private vulnerability reporting](https://github.com/ideascoldigital/nexus/security/advisories/new)
on this repository. You should get a first response within a few days.

## Threat model — read this before deploying

Nexus is **local-first** and its dashboard has **no authentication layer**.
Whoever reaches the web port can read stored credentials (the
`/env-vars/<id>/reveal` endpoint returns secrets in plaintext), open terminals
into sandboxes, and spend money on cloud providers.

- Run it on `localhost` or bind it to a private tailnet address
  (`NEXUX_BIND=<tailscale-ip>`) — never on a public interface.
  See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- Provider credentials are stored in the local SQLite database. Treat the
  data directory as sensitive.
- The only authenticated surface is the MCP API (`/api/mcp`), gated by
  `nxs_…` bearer tokens with scoped permissions.
- "Reaching the port" is meant literally: a web page open in your browser is
  not a way in. `/api` refuses requests another site sends and host names
  Nexus is not served on (DNS rebinding), and the terminal server asks for a
  per-process token and the dashboard's origin before opening a shell (D-138).
  This is not a login: a program on the machine, or a client with no browser
  that can reach the port, is still trusted.

## Supported versions

Only the latest release line (0.x) receives security fixes.
