# Security policy

## Reporting a vulnerability

Please do not disclose authentication, authorization, file-access, or command-execution vulnerabilities in a public issue. Use GitHub's private vulnerability reporting for this repository, or contact the repository owner privately.

Include the affected version, reproduction steps, expected impact, and any suggested mitigation. Do not include real user books, session cookies, production databases, private keys, or server credentials.

## Deployment baseline

- Keep the repository, container registry package, and server access private unless you intentionally choose otherwise.
- Use a unique `BETTER_AUTH_SECRET` generated with a cryptographically secure random generator.
- Expose port 8080 only through a TLS reverse proxy; the supplied Compose file binds it to `127.0.0.1`.
- Back up the `kindle-shelf-data` volume before upgrading.
- Never commit `.env.production`, SQLite databases, electronic books, TLS keys, or SSH keys.
