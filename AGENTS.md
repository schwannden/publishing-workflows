# Contributing

Keep the workflows generic. Use reserved example hosts and synthetic data. Keep real host inventories, local paths, secrets, account information and output trees out of this repository.

- Inspect the branch, origin and status before editing. Use full action SHAs and reviewed dependency pins. The owner permits tested direct pushes to main here when PR validation is unnecessary. Never rewrite a published revision.
- Keep PR checks read-only. No caller checkout or package hooks in the credentialed step. Never accept a release artifact ID, tool repository, config command, access token or script from a dispatch input.
- One Worker per job. Check the active deployment ID before recovery, including a recovery that follows a failed release. Preserve DNS, triggers and alternate endpoint settings.
- Run [local validation and fixture tests](docs/testing.md) before a PR. Report failures and receipt changes. Leave production merges to the owner unless delegated.

## Shared practices

Follow the installed [publishing-development](.agents/skills/publishing-development/SKILL.md), [publishing-git](.agents/skills/publishing-git/SKILL.md) and [publishing-release](.agents/skills/publishing-release/SKILL.md) skills.
