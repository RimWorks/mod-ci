# Reusable workflows

Workflows a consumer calls with `uses:`. Each one lists its inputs and what a caller has to grant it.

Call these from a consumer repo instead of copying them.

**Grant the permissions the workflow declares.** A called workflow cannot hold a wider
`GITHUB_TOKEN` scope than its caller granted. GitHub compares the two before it starts any job,
so a caller that grants less fails the whole run at startup, before any job produces a log.
The check reaches through every level, so a workflow that calls a workflow that calls one of
these has to grant the scopes at each hop.

| Workflow | Permissions the calling job must grant |
| --- | --- |
| `assetbundles` | `contents: read` |
| `codeql` | `contents: read`, `security-events: write` |
| `dotnet-build` | `contents: read`, `checks: write`, `packages: read` |
| `game-image` | `contents: read`, `packages: write` |
| `links` | `contents: read` |
| `node-build` | `contents: read` |
| `pickle-suite` | `contents: read`, `packages: write`, `actions: read` |
| `package-deps` | `contents: read`, `packages: read` |
| `prose` | `contents: read` |
| `publish` | `contents: read`, `actions: read` |
| `sonar` | `contents: read`, `packages: read` |
| `sonar-scan` | `contents: read` |
| `test` | `contents: read` |

## A mod inside a larger repo

`dotnet-build`, `publish` and `pickle-suite` take a `workdir` input, the directory of the mod inside
the checkout. It defaults to `.`, the checkout root, so a repo whose mod is at the root passes
nothing. Set it and every step in those workflows runs in that directory:

```yaml
    with:
      workdir: src/hosts/rimworld
      solution: Concord.RimWorld.slnx
```

Read the path inputs as relative to `workdir`. That covers `solution`, `artifact-paths`,
`release-config` and `build-command`. One input stays relative to the checkout root, because it can
name a directory outside the mod: `pickle-suite`'s `mod-dirs`. `publish` expects `package.json` and
the release config inside `workdir`, because the `steam` job installs the publish tooling there. The
job runs that tooling from the checkout root with `--root <workdir>`, so the Workshop upload stages
the directory the config names.

`node-build` takes the same thing under the name `working-directory`. The other reusable workflows
take no `workdir`. `sonar` runs its build inside the `dotnet-sonar` composite action, which a job
default cannot reach, so that caller passes a `solution` path from the checkout root.

## `assetbundles`

Builds Unity asset bundles for every mod directory you name, then uploads one zip per mod. The
Unity install takes about fifteen minutes. The job caches the built bundles and skips the
install on a hit.

```yaml
  assetbundles:
    uses: RimWorks/mod-ci/.github/workflows/assetbundles.yml@v5
    with:
      mods: |
        CosmereCore
        CosmereRoshar
        CosmereScadrial
    secrets:
      UNITY_EMAIL: ${{ secrets.UNITY_EMAIL }}
      UNITY_PASSWORD: ${{ secrets.UNITY_PASSWORD }}
```

`mods` is the only required input. The defaults match the AssetBundleBuilder layout:

- an `.assetbundler.toml` per repo and per mod
- a `make build-assets-all-verbose` target
- an `AssetBundles` directory inside each mod

Override `build-command`, `bundles-directory` or `cache-key-files` for a different layout.

`cache-key-files` is the input to get right. It is a comma separated list of `hashFiles`
patterns, and anything that changes a bundle has to appear in it. A pattern that misses a source
file makes the job serve stale bundles.

The output `artifact` returns the artifact name. A later job can download it without
repeating the string.

## `codeql`

Runs GitHub code scanning. The caller defines the triggers and has to grant `security-events: write`,
because a called workflow cannot widen the caller's scopes.

```yaml
name: codeql
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  schedule:
    - cron: '17 6 * * 1'

jobs:
  analyze:
    uses: RimWorks/mod-ci/.github/workflows/codeql.yml@v5
    permissions:
      contents: read
      security-events: write
    with:
      languages: '["csharp", "actions"]'
```

`languages` is a JSON array and defaults to `["actions"]`, which every repo here can run.

## `dependabot-automerge`

Merges patch and minor updates. Major updates wait for a human, because MSTest 3 to 4 and
TypeScript 5 to 7 both broke the build.

```yaml
name: dependabot-automerge
on: pull_request_target

jobs:
  automerge:
    uses: RimWorks/mod-ci/.github/workflows/dependabot-automerge.yml@v5
```

## `dotnet-build`

Builds, tests, publishes the results and checks formatting, once per game version. Every leg gets
its own game image, so 1.5 never compiles against 1.6 assemblies.

`game-image.yml` returns one `image-ref`, and a matrix inside a reusable workflow cannot emit a
map. So the caller calls it once per version and composes the `game-images` pairs:

```yaml
jobs:
  image-15:
    uses: RimWorks/mod-ci/.github/workflows/game-image.yml@v5
    permissions:
      contents: read
      packages: write
    with:
      branch: version-1.5
      image: ghcr.io/your-org/rimworld-game
    secrets: inherit

  image-16:
    uses: RimWorks/mod-ci/.github/workflows/game-image.yml@v5
    permissions:
      contents: read
      packages: write
    with:
      branch: public
      image: ghcr.io/your-org/rimworld-game
    secrets: inherit

  build:
    needs: [image-15, image-16]
    uses: RimWorks/mod-ci/.github/workflows/dotnet-build.yml@v5
    permissions:
      contents: read
      checks: write
      packages: read
    with:
      solution: Pickle.slnx
      game-images: |
        1.5=${{ needs.image-15.outputs.image-ref }}
        1.6=${{ needs.image-16.outputs.image-ref }}
```

A `game-images` line that is not `<version>=<image ref>`, a repeated version, or an empty list
fails the `prepare` job before any leg starts. A skipped image job leaves the ref empty, which
reads as a malformed line and fails the same way.

`GameVersion` and the staged `Managed` directory reach msbuild through the environment as well as
`-p:`, because `dotnet format` takes no `-p:` and still resolves references.

## `game-image`

Builds a game image per branch from Steam and returns a map of them. It builds RimWorld by
default. It matrixes internally, so a caller writes one job however many versions it needs.

The image jobs share the `steam-login` concurrency group with `queue: max`. Only one of them
signs in to Steam at a time in a repository, and the others show as pending. Several Steam
sessions for one account at the same moment can sign that account out of other devices.

```yaml
images:
  uses: RimWorks/mod-ci/.github/workflows/game-image.yml@v5
  permissions:
    contents: read
    packages: write
  with:
    artifact-prefix: ci-image-ref
    image: ghcr.io/your-org/rimworld-game
    branches: |
      1.5=version-1.5
      1.6=version-1.6
      1.7=public
  secrets: inherit
```

For a game with one branch, set `game`, `variant` and a plain name key. This call builds the
refs-only Elin image:

```yaml
elin-image:
  uses: RimWorks/mod-ci/.github/workflows/game-image.yml@v5
  permissions:
    contents: read
    packages: write
  with:
    artifact-prefix: ci-elin-ref
    image: ghcr.io/your-org/elin-game
    game: elin
    variant: windows-ref
    branches: elin=public
  secrets: inherit
```

| Input | Default | What it does |
| --- | --- | --- |
| `branches` | required | Newline `<key>=<steam branch>` pairs. One image per line. The key is a game version, or a plain name such as `elin`. |
| `artifact-prefix` | required | Names the per-leg ref artifacts. A shared prefix makes two calls in one run collide. |
| `image` | required | Repository to push to. Name it, or the call fails before any image builds. |
| `force` | `false` | Rebuilds even when the Steam buildid has not moved. |
| `windows` | `false` | Also builds Windows images, under the Linux name plus `-windows`. |
| `game` | `rimworld` | Builds the image for the gamecrate plugin `@gamecrate/<game>`. |
| `variant` | `linux` | The gamecrate variant the main image job builds. Elin uses `windows-ref`. |

`outputs.image-refs` is a JSON object of `branches` key to image ref, for any `variant`. When
every key is a game version, pass it straight to [`dotnet-build`](#dotnet-build) as
`game-images`. Read one entry with
`fromJSON(needs.images.outputs.image-refs)['1.6']`.

A malformed line, a repeated version or an empty list fails the `prepare` job before any image
builds. The Windows legs return `outputs.windows-image-refs` and are allowed to fail without
failing the caller.

Each leg also gets a short moving tag from its version, so `1.6=version-1.6` publishes
`<image>:1.6` alongside the build-numbered tag. A consumer can pull the short ref and always get
the newest image built for that game version.

The Steam app id and the file list come from the gamecrate plugin that `game` names, not from an
input. For the `rimworld` plugin, the `linux` variant is a runnable image. Its `linux-ref` variant
is limited to the managed assemblies and `Version.txt`. With a `DEPOTDOWNLOADER_ACCOUNT_B64`
secret the game downloads with DepotDownloader, which skips the account's workshop subscriptions.

## `package-deps`

Packs a project and fails when its nuspec declares a dependency on a reference package. A consumer
that restores such a package gets every game type twice and fails with CS0433.

```yaml
package-deps:
  uses: RimWorks/mod-ci/.github/workflows/package-deps.yml@v5
  permissions:
    contents: read
    packages: read
  with:
    project: Source/Pickle.Ref/Pickle.Ref.csproj
    game-image: ${{ fromJSON(needs.images.outputs.image-refs)['1.6'] }}
    reference-packages: |
      Concord.Ref
      Microsoft.NETFramework.ReferenceAssemblies
```

`reference-packages` is required, and an empty list fails the job. A default would have let a
caller that sets nothing pass a check that asserts nothing.

An `exclude` attribute on the `PackageReference` still writes the dependency into the nuspec.
Use `PrivateAssets="all"` instead.

## `links`

Checks markdown links with lychee and fails on a dead one. Relative links break silently when a
folder is renamed.

```yaml
  links:
    uses: RimWorks/mod-ci/.github/workflows/links.yml@v5
    with:
      args: --config lychee.toml --no-progress README.md docs/
```

`args` defaults to checking `README.md`, so a repo with a `lychee.toml` does not need any inputs.

A `lychee.toml` that checks relative links and heading anchors and makes no network request. A rate
limit on Steam or GitHub would turn the run red for a reason that has nothing to do with the repo,
while a renamed folder is what breaks a relative link:

```toml
offline = true
include_fragments = "anchor-only"
no_progress = true
```

`include_fragments = true` is rejected by lychee 0.24.2; the value is the string `"anchor-only"`.

## `node-build`

Installs, optionally lints, builds, and uploads a Node subproject's output as an artifact. A mod
that embeds a bundled UI needs those files before the C# build runs, and more than one workflow in
the same repo usually needs them.

```yaml
  dashboard:
    uses: RimWorks/mod-ci/.github/workflows/node-build.yml@v5
    with:
      working-directory: Dashboard
      lint: true
      artifact-name: dashboard-dist
```

`artifact-path` defaults to `dist`, relative to `working-directory`.

## `pickle-suite`

Plays a Pickle suite against a live game. The job builds the mod and stages it alongside the mods
it depends on. It then runs the features in a container and reads pass or fail out of the report.

```yaml
  suite:
    uses: RimWorks/mod-ci/.github/workflows/pickle-suite.yml@v5
    permissions:
      contents: read
      packages: write
      actions: read
    with:
      mod-name: RimLogging
      mod-package-id: rimworks.rimlogging
      game-branch: version-1.6.4871
    secrets:
      STEAM_USERNAME: ${{ secrets.STEAM_USERNAME }}
      STEAM_CONFIG_VDF_B64: ${{ secrets.STEAM_CONFIG_VDF_B64 }}
      DEPOTDOWNLOADER_ACCOUNT_B64: ${{ secrets.DEPOTDOWNLOADER_ACCOUNT_B64 }}
```

| Input | Type | Default | What it does |
|---|---|---|---|
| `workdir` | string | `.` | Directory of the mod inside the checkout. `build-command` and `build-artifacts` run there |
| `mod-name` | string | required | Mod name from `About.xml`, spaces included. Names the default mount and is the default filter |
| `mod-package-id` | string | required | Newline list of the caller's `packageId` values, written last in `ModsConfig.xml` |
| `mod-dirs` | string | `''` | Newline list of `checkout-path:MountName`, read from the checkout root. Empty mounts `workdir` as `mod-name` |
| `game-image` | string | `''` | Image to pull and run. Empty builds one from `game-branch` |
| `game-branch` | string | `''` | Steam branch the image job downloads, such as `version-1.6.4871` |
| `game-image-name` | string | `''` | Repository the image job pushes to. Empty uses `ghcr.io/<owner>/rimworld-game`. Only read when `game-image` is empty |
| `game-version` | string | `'1.6'` | The `<version>` written into `ModsConfig.xml`. Not read from the image |
| `backends` | string | `'["harmony"]'` | JSON array of `harmony`, `concord` or `both`. One matrix leg per entry |
| `mod-sets` | string | `''` | JSON array of `{name, backend, extraMods}`. Replaces `backends`, and its legs report instead of gating |
| `staged-mods` | string | `''` | Comma separated `owner/repo:AssetPrefix:packageId` of extra mods to download |
| `workshop-mods` | string | `''` | Newline list of `packageId:publishedFileId`. gamecrate downloads each one from the Steam Workshop during the run |
| `gamecrate-profile` | string | `''` | Profile name for `gamecrate run`. A committed `.gamecrate.yml` then lists the mods to load |
| `pickle-version` | string | `''` | Pickle release to stage. Empty takes the latest, or pass a tag, `self` or `none` |
| `suite-filter` | string | `''` | Value for `-pickle-run`. Empty falls back to `mod-name`. A leg then runs its own features and nobody else's |
| `unfiltered` | boolean | `false` | Run every discovered feature with no filter. Only Pickle's own repo wants this |
| `build-command` | string | `dotnet build -c Release` | Builds the mod before staging |
| `build-artifacts` | string | `''` | Newline list of `name:path` artifacts to download before the build |
| `dotnet-version` | string | `10.0.x` | Passed to `setup-dotnet`. Empty skips it, for a build that does not use the SDK |
| `platform` | string | `'linux'` | `linux` only. Read the Windows rule below |
| `run-timeout` | number | `30` | Value for `-pickle-run-timeout`, minutes. Pickle's own watchdog |
| `timeout-minutes` | number | `70` | The job timeout, the backstop for a wedged watchdog |
| `retries` | number | `0` | Extra container attempts, for a dead X server only |
| `film-seconds` | number | `0` | Value for `-pickle-max-film-seconds`. `0` skips the ffmpeg download |
| `live-dashboard` | boolean | `false` | Exposes Pickle's dashboard over a tunnel while the suite runs |
| `publish-report` | boolean | `false` | Pushes `report.html` to docbin |

The one output, `report-artifact`, carries the artifact name back so a later job can download the
merged report without repeating the string. A matrix cannot report counts as outputs, because a
called workflow has one string slot per output name and every leg writes the same slot. The counts,
and the message from each failed scenario, go to the job summary instead.

**Secrets.** `DOCBIN_TOKEN` when `publish-report` is true. `STEAM_USERNAME` and
`STEAM_CONFIG_VDF_B64` when `game-image` is empty, because the workflow then builds the image
itself. `DEPOTDOWNLOADER_ACCOUNT_B64` makes that build download the game with DepotDownloader,
which skips the account's workshop subscriptions. `GITHUB_TOKEN` is not declared and does not need
to be: a called workflow reads it without a declaration.

**Permissions.** The calling job grants `contents: read`, `packages: write` and `actions: read`.
Write, not read, even when `game-image` names an image and the build is skipped: GitHub checks a
caller against every nested job before it evaluates the conditions that skip one. A job granting
less than the image job declares fails at setup, before anything runs.

A caller has to respect the rules below. The first is a limit the workflow cannot detect. Each of
the rest fails the job rather than warning, because a job skipped by an `if:` reports as skipped
and most branch protection reads a skipped required job as green.

**Call it once per workflow run.** The merge job uploads a fixed `merged-report` and downloads
every `pickle-report-*` artifact in the run, so a second call in the same workflow collides on the
first and silently folds the other call's legs into one merged report. To run one leg alongside a
matrix, a Windows job say, call the `pickle-run` action directly instead. It takes the same inputs,
reads `github.token` without being handed one, and skips the merge.

**Name the game image.** `game-image` and `game-branch` cannot both be empty. Set the first to an
image the job pulls, or the second to a Steam branch it builds one from.

**Windows is refused.** `platform` takes `linux` only. The suite drives the container through
`gamecrate`, which does not trust an exit code from a Proton launcher, so a Windows leg would
report a failure for every run. Set `platform: windows` and the job fails with that reason rather
than running and lying.

**Leave the job room for every attempt.** `(retries + 1) * run-timeout + 15 < timeout-minutes`,
where the 15 minutes is a fixed allowance for checkout, the build, the image pull and staging.
Raise `timeout-minutes`, or lower `run-timeout` or `retries`. When the watchdog trips first, Pickle
writes a final report and the artifact uploads. When the job timeout trips first, the container
dies mid-run and the report left on disk says `in-progress` with partial counts.

**Keep `mod-dirs` mount names clear of the staged mods.** A mount named the same as a staged
dependency's folder is replaced by that dependency, and the suite then passes against code the run
never built.

**Give every leg its own name.** A leg is named by its `backends` entry, or by the `name` of its
`mod-sets` object, and each one uploads an artifact under that name. An empty name, or two legs
sharing one, fails before the first container starts.

## `publish`

Pushes an already tagged release to the Steam Workshop, then announces it in Discord. Each job
runs on its own, so a Workshop timeout is one job to re-run instead of a dead semantic-release
run that will not release the same commit twice.

```yaml
  publish:
    needs: release
    if: needs.release.outputs.published == 'true'
    uses: RimWorks/mod-ci/.github/workflows/publish.yml@v5
    permissions:
      contents: read
      actions: read
    secrets: inherit
    with:
      version: ${{ needs.release.outputs.version }}
      zip-artifact: release-zips
      discord-mod-name: RimLogging
      discord-workshop-id: '3733484696'
      previous-tag: ${{ needs.release.outputs.previous-tag }}
```

The announcement pings the roles in the `DISCORD_ROLE_IDS` repository variable. Set `discord-role-ids` to ping other roles, for example a different role for each branch:

```yaml
    with:
      discord-role-ids: ${{ github.ref_name == 'main' && '111' || '222' }}
```

The release job sets `SPLIT_PUBLISH=1` so semantic-release skips the side effects these jobs own.
See [`splitPublish`](modules.md#splitpublish).

**A failed publish carries its notes into the next one.** Say the `steam` job of a release never
succeeds. The Workshop change note of the next release then holds both sets of notes, the newest
first. The `discord` job does the same for a release it never announced. Each job reads the run
history of the earlier tags and stops at the first tag its own job published. It reads 10 tags at
most.

The change note has a budget of 8000 bytes and the announcement has 3800. An earlier release that
does not fit is named in a last line, `Also in this update: v1.9.0`. The notes of the new release
are never cut to fit.

`publish` declares no permissions of its own, so both jobs run with what the calling job grants.
The run history needs `actions: read`. A caller that grants `contents: read` alone still
publishes. The job prints a warning, and the notes are those of the new release alone. Set
`carry-unpublished-notes: false` to turn the carry off.

**The `steam` job can run on your own runner.** The job signs in to Steam with the account
password to set Workshop tags and descriptions, and Steam Guard asks for approval each time. Set
`steam-runner` to a self-hosted label, and that sign-in comes from a machine and a network Steam
already knows. The default is `ubuntu-24.04`.

```yaml
    with:
      steam-runner: rimworld
```

The machine needs Node, `unzip`, `openssl` and the `lib32gcc-s1` package, because SteamCMD is a
32-bit program. GitHub does not move a job to a hosted runner when yours is down. The `steam` job
waits in the queue until the runner is back. In this repository, the `steam runner check`
workflow runs the Steam login and those tools against a label.

**`secrets: inherit` only crosses repositories inside one organization.** A repository owned by a
personal account inherits nothing from this workflow's organization: every secret arrives as an
empty string, with no error, and the `steam` job fails on `STEAM_USERNAME is required`. Those
callers pass the four secrets by name instead:

```yaml
    secrets:
      STEAM_USERNAME: ${{ secrets.STEAM_USERNAME }}
      STEAM_PASSWORD: ${{ secrets.STEAM_PASSWORD }}
      STEAM_CONFIG_VDF_B64: ${{ secrets.STEAM_CONFIG_VDF_B64 }}
      DISCORD_WEBHOOK_URL: ${{ secrets.DISCORD_WEBHOOK_URL }}
```

All four are optional, because a caller with no Workshop item or no announcement needs neither
pair.

| Input | Job it turns on |
| --- | --- |
| `zip-artifact` | `steam`. Empty means the repo has no Workshop item |
| `zip-artifact-pattern` | `steam`, for a repo that uploads one artifact per mod |
| `zip-cache-key` | `steam`, for a repo that keeps its zips in the Actions cache |
| `discord-mod-name` | `discord`. Empty means no announcement |

**A NuGet push cannot run from here.** NuGet trusted publishing matches the OIDC
`job_workflow_ref` claim against the package repository's own path, and that claim names the
innermost reusable workflow, so a push called through this one fails with
`Token exchange failed (HTTP 401)`. Keep the push as a job in the repo that owns the package,
between `release` and `publish`, so a failed push still blocks the Discord announcement:

```yaml
  nuget:
    needs: release
    if: needs.release.outputs.published == 'true'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/setup-dotnet@v6
        with:
          dotnet-version: 10.0.x
      - uses: actions/download-artifact@v8
        with:
          name: release-nupkgs
          path: nupkgs
      - uses: NuGet/login@v1
        id: nuget-login
        with:
          user: ${{ secrets.NUGET_USER }}
      - run: |
          dotnet nuget push "nupkgs/*.nupkg" \
            --api-key "${{ steps.nuget-login.outputs.NUGET_API_KEY }}" \
            --source https://api.nuget.org/v3/index.json \
            --timeout 1200 --skip-duplicate
```

`--timeout 1200` matters. The `dotnet nuget push` default of 300 seconds is shorter than
nuget.org takes to answer a retry, which is how a published package can still fail the run.

The `steam` job never builds. It unpacks the zips in `zip-artifact`, which already hold the
built and stamped mod content, and publishes from those. So it needs no game assemblies and no
.NET SDK.

Every zip has to open into a folder named after the mod, which is what `package-mod` writes and
what the Steam plugin looks for. A repo that uploads one artifact per mod sets
`zip-artifact-pattern` instead of `zip-artifact`, and the job merges them into one directory.

**The zips can come from the Actions cache instead of an artifact.** Put every zip in a directory named `zips` at the workspace root. Save that directory with `actions/cache/save`, and set `zip-cache-key` to the same key:

```yaml
      - uses: actions/cache/save@v6
        with:
          path: zips
          key: release-zips-${{ github.run_id }}
```

```yaml
    with:
      zip-cache-key: release-zips-${{ github.run_id }}
```

The path has to be `zips`, because a cache entry restores only to the path the caller saved it from. Leave the run attempt out of the key. A re-run of the `steam` job then finds the zips that the first attempt saved. The job fails when no cache entry has the key.

## `prose`

Runs Vale and reports findings on the pull request. Pass `extra-command` to run one more check
after it, such as a docs catalogue check.

```yaml
  prose:
    uses: RimWorks/mod-ci/.github/workflows/prose.yml@v5
```

A multi-version mod runs the `verify-ship-list` CLI in `prepareCmd`, after the last
`dotnet build`. There is no workflow for it: a bare checkout cannot see the version folders a
build produces, so a job that only checks out has nothing to compare.

## `sonar`

Runs the `dotnet-sonar` action as a whole job, for a mod whose build does not need extra steps. It
checks out with full history, can install Node or pnpm, and can run a `pre-scan-command` for a
frontend build that produces lcov. Use the action instead when your job has to stage
something first.

```yaml
  sonar:
    needs: image
    uses: RimWorks/mod-ci/.github/workflows/sonar.yml@v5
    with:
      solution: RimWorks.RimLogging.sln
      project-key: RimWorks_rimworld-logging-framework
      game-image: ${{ needs.image.outputs.image-ref }}
    secrets:
      SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}
```

`game-image` is required. The scan runs a plain `dotnet build`, the real game assemblies are the
only reference set, and one version is enough for a scan. Call `game-image.yml` first and pass its
`image-ref`. `game-version` picks the `RW_*` constant and defaults to `1.6`.

**Dependabot pull requests.** A dependabot run reads the Dependabot secret store, not the Actions
one. Put the token in both stores, or the scan authenticates with an empty string:
`gh secret set SONAR_TOKEN --app dependabot`.

**Self-hosted SonarQube.** Set `host-url` to your server, for example
`https://sonarqube.example.com`, and put a token from that server in `SONAR_TOKEN`. The
`organization` input is sent only to SonarCloud. Pull request analysis needs a server that
supports it, such as Community Build with the community branch plugin.

**Pull requests from forks.** A `pull_request` run from a fork does not get secrets. The
scan dies on an empty token. Trigger the caller on `pull_request_target` instead. The job then
runs with the base repo's secrets. Both `sonar` and `sonar-scan` check out the PR head and
pass the PR number, branch and base to the scanner themselves. You do not have to change anything
else in the caller. Be aware of what that means: the fork's code is built with `SONAR_TOKEN` in the
environment. Key the caller's `concurrency` group on `github.event.pull_request.number`, not
`github.ref`, which is the base branch under `pull_request_target`.

```yaml
on:
  pull_request_target:
    types: [opened, synchronize, reopened]

concurrency:
  group: sonar-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true
```

## `sonar-scan`

Runs SonarCloud analysis on a repo with no .NET solution. This is for the JS and shell repos,
where a scanner run does not need a build.

```yaml
  scan:
    uses: RimWorks/mod-ci/.github/workflows/sonar-scan.yml@v5
    with:
      project-key: RimWorks_your-repo
    secrets:
      SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}
```

**Check Automatic Analysis first.** SonarCloud refuses a CI analysis outright when autoscan is
enabled, with `You are running CI analysis while Automatic Analysis is enabled`. Read
`sonar.autoscan.enabled` for the project before wiring this up, and only add it where autoscan is
off. A project with autoscan off and no CI analysis does not report anything at all, which is how
several of these repos sat twelve days stale with a green badge.

`host-url` works the same as in `sonar`. Set it to report to a self-hosted SonarQube.

## `test`

Installs Node 22 and runs `npm test`. It suits a plain Node repo with no build step.

```yaml
  test:
    uses: RimWorks/mod-ci/.github/workflows/test.yml@v5
```
