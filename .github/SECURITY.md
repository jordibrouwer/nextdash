# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub: open the **Security** tab of this
repository and choose **Report a vulnerability**. Say which version you run,
how it is installed, and the steps that show the problem. Leave real tokens,
passwords and private addresses out.

## Which versions get fixes

Only the newest release. Update to it before reporting, if you can.

## What nextDash assumes

nextDash has no user accounts. It is meant for a home network or a VPN, or
behind a proxy that does the signing in. On anything wider, set
`NEXTDASH_WRITE_TOKEN`; reading stays open unless something in front of the app
closes it. See [Security in the README](../README.md#security) and
[the manual](../MANUAL.md#24-security-and-self-hosting).
