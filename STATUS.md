# Status

Updated 25 December 2026.

## Waiting for the owner

Each item adds something. The factory runs without them.

1. [Actions settings](https://github.com/bkhameed/software-factory-github-actions/settings/actions): turn on "Allow GitHub Actions to create and approve pull requests". Until then you open the pull request from a link.
2. [Environments](https://github.com/bkhameed/software-factory-github-actions/settings/environments): create `github-pages` and add yourself as a required reviewer. Nothing is deployed without one.
3. [Pages](https://github.com/bkhameed/software-factory-github-actions/settings/pages): set the source to "GitHub Actions". Until then nothing is deployed.
4. [Secrets](https://github.com/bkhameed/software-factory-github-actions/settings/secrets/actions/new): add `OPENROUTER_MANAGEMENT_KEY` and `KEY_WRAP_SECRET` to use paid models.

## Next, without the owner

- Connect the request to a tracker or chat, as more than GitHub issues will be used.
- Try a second kind of ticket, not a color change.

## What has run

See [What was tested](README.md#what-was-tested) in the README.
