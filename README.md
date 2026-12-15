# @rimworks/mod-ci

Shared release plumbing for the RimWorks RimWorld mods: publish stamps, Steam Workshop bumps,
release-zip checks, Discord announcements, and the CI workflows that run them.

Used by [RimLogging][rl], [Pickle][pk] and [Quickstarts][qs].

## Install

```bash
npm install --save-dev github:RimWorks/mod-ci#v2
```

This package isn't on npm. Consumers install it from a git tag, so a release never has to push a
version commit back to a protected branch.

`bumpWorkshop` also needs `semantic-release-steam`, but it's an optional peer dependency, so install
it only in repos that publish to the Steam Workshop.

## A mod repo's release config

One call declares what the repo contains, and [`releaseConfig`](docs/modules.md#releaseconfig)
decides how the release runs from there.

```js
import { readFileSync } from 'node:fs';

import { declaredVersions, releaseConfig } from '@rimworks/mod-ci';

export default releaseConfig({
  solution: 'Quickstarts.slnx',
  versions: declaredVersions(readFileSync('loadFolders.xml', 'utf8')),
  mods: [{ name: 'Quickstarts', workshopId: '3793646067' }],
});
```

## A mod inside a larger repo

When the mod isn't at the checkout root, you name its directory twice. Pass `rootDir` to
`releaseConfig` so every command it emits runs there. Then pass `workdir` to each reusable workflow
you call, and each step runs there too.

```js
export default releaseConfig({
  solution: 'Concord.RimWorld.slnx',
  versions: declaredVersions(readFileSync('src/hosts/rimworld/loadFolders.xml', 'utf8')),
  mods: [{ name: 'Concord', workshopId: 'YOUR_WORKSHOP_ID' }],
  rootDir: 'src/hosts/rimworld',
});
```

Both options default to `.`, the checkout root. The `loadFolders.xml` read is your line and not
the library's, so point it at the mod directory yourself.

## Documentation

| Page | What's in it |
| --- | --- |
| [Modules](docs/modules.md) | Functions the package exports, including `releaseConfig` |
| [CLI](docs/cli.md) | `build-mod`, `write-stamp`, `workshop-bump`, `package-mod`, `publish-steam`, `verify-ship-list`, `discord-release`, `release-notes` |
| [Reusable workflows](docs/workflows.md) | Workflows a consumer calls with `uses:`, and the token scopes each needs |
| [Composite actions](docs/actions.md) | Per-step actions, such as `stage-game-refs` and `steam-login` |
| [Multi-version mods](docs/multi-version.md) | How one commit builds for 1.5 and 1.6, and why there is no reference package |

## Pinning

Pin workflows and actions to the major tag, `v5`. `semantic-release-github-actions-tags` moves
`v5` and the minor tag to each new release, so a consumer picks up fixes without a bump but never
picks up a breaking change.

Actions inside these workflows are pinned to their major tag too, not to a commit SHA. A SHA never
picks up a security fix on its own, and every consumer then waits on a release here. That's why
`codeql` excludes the `actions/unpinned-tag` query, since without the exclusion it reports every
workflow in every consumer.

## Development

```bash
npm test
```

Tests use the built-in Node test runner, so there is nothing else to install.

[rl]: https://github.com/RimWorks/rimworld-logging-framework
[pk]: https://github.com/RimWorks/Rimworld-Pickle
[qs]: https://github.com/RimWorks/Rimworld-Quickstarts
