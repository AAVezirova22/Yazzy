# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue or pull request.

- Use GitHub's private reporting: **Security → Report a vulnerability** on this repository.
- If that is not available, open an issue that says only "security contact requested" (no details) and a maintainer will reach out.

Include what you found, how to reproduce it, and which version or commit it affects. Do not include real personal data,
VINs, plates, national ID or licence numbers, or credentials in a report.

We aim to acknowledge a report within 5 working days and to tell you what we plan to do within 30 days.

## Scope

Yazzy is an app that records a car's readings and trips. In scope: the backend API, the Android and iOS app, the
update channel, and the deployment configuration in this repository. Out of scope: third-party services Yazzy calls
(BG Toll, the Ministry of Interior, Open-Meteo, carimage.dev, DeepSeek); report problems there to their owners.

## Handling secrets

Never commit `.env` files, keys or tokens. `python scripts/configure.py` creates local credentials from
`.env.example`. If a secret was committed, treat it as exposed: rotate it first, then clean the history.
