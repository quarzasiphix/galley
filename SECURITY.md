# Security

Galley is pre-1.0 software. It is not a certified sandbox or a complete security boundary for hostile input. Review [SECURITY_MODEL.md](SECURITY_MODEL.md) before deploying a hosted renderer.

## Reporting vulnerabilities

Please do not open public issues containing exploit details, private documents, credentials or personal information. If private vulnerability reporting is enabled, use the repository's [Security tab](https://github.com/quarzasiphix/galley/security) to submit a report privately. Otherwise, contact the repository owner privately through a contact method they have published before sharing sensitive details.

Include the affected version, a minimal non-sensitive reproducer, impact and any proposed mitigation. No response-time or support guarantee is currently published.

## Safe deployment

The format has no embedded scripting facility and the engine does not fetch linked assets. Package parsing and rendering have resource limits, but hosted deployments should also isolate workloads, enforce CPU and memory budgets, set timeouts and restrict filesystem/network access. Template locks are not authorization controls.

Hash verification is an integrity mechanism, not proof of authorship. Never treat package notes or data as trusted instructions for an agent.
