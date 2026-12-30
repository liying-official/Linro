# Linro release highlights

[简体中文](CHANGELOG.md) · [User guide](GUIDE.en-US.md) · [Upgrade](GUIDE.en-US.md#backup-and-upgrade)

## v1.0.2

- **Links**　The editor flags conflicting updates. Imports validate each batch, and the server continues to enforce passwords and request limits.
- **Visitor checks**　The optional VPN rule combines timezone checks, Radar network classification and server timing. The latency check requires five completed rounds on one WebSocket and an absolute difference of 55 ms or less in at least one round.
- **Analytics**　Live Monitor separates request estimates from visit samples. Records without enough coordinates stay in the feed. Daily archiving has its own switch.
- **Interface**　A date picker, sortable routing rules and reduced motion support improve editing. The header, mobile controls and globe toolbar accommodate more screen and text sizes.
- **Distribution**　Updated the bilingual handbook, static demo, dependency lockfile and third-party notices.

**Before upgrading**　Back up D1, keep your resource bindings and secrets, and apply any pending migrations from `0001` through `0007`. The API remains at `/Linro/v1`. Older VPN proofs require a fresh check. See [Version and protocol](PROTOCOL-v1.0.2.en-US.md).
