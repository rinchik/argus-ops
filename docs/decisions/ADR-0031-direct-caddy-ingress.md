# ADR-0031 · Direct home-LAN Caddy ingress

Accepted 2027-01-01. This owner-approved option supersedes the remote access assumptions of ADR-0023 and ADR-0028 for this native deployment only. Local-only deployments keep their existing behavior.

The same synthetic HTTP server returned empty replies from Dell and Mac clients on a specific LAN address while macOS blocked all incoming connections. TCP connections reached the container but delivered no request bytes. After the owner disabled that option with the firewall still enabled, all three paths (Dell, Mac LAN and loopback) delivered HTTP requests and received successful responses. We retire the temporary SSH forward.

The optional final Compose overlay publishes only the second HTTPS listener on the selected Mac LAN interface. It authenticates a dedicated Caddy client certificate before routing to the same Fastify instance as the loopback HTTP listener. The Dell verifies the server certificate and name. No browser token, host helper, proxy container or additional package is needed. The API never receives the client's private key. Neither peer uses Pi bridge credentials. The normal Host allowlist still applies.

The operator trusts every direct client on the home /24 with the full console, including manual terminal access. Caddy denies other peers. Do not insert a proxy that hides the source or expose the site publicly. Certificate compromise, expiry or a change to the Mac LAN address requires operator maintenance. See [deployment](../deployment.md#direct-caddy-access).
