import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { carriedNotes } from '../lib/unpublished-notes.mjs';

const run = promisify(execFile);
const BIN = fileURLToPath(new URL('../bin/release-notes.mjs', import.meta.url));

const RELEASES = [
  ['v1.9.1', '## 1.9.1\n\n* readme fix'],
  ['v1.9.0', '# 1.9.0\n\n* gravship support'],
  ['v1.8.2', '## 1.8.2\n\n* workshop fix'],
  ['v1.8.1', '## 1.8.1\n\n* guard fix'],
];

const failed = (channel) => [{ name: `publish / ${channel}`, conclusion: 'failure' }];
const skipped = (channel) => [{ name: `publish / ${channel}`, conclusion: 'skipped' }];
const succeeded = (channel) => [{ name: `publish / ${channel}`, conclusion: 'success' }];

function fakeGithub({ releases = RELEASES, jobs = {}, deny } = {}) {
  const asked = [];
  return {
    asked,
    releases: async () => releases.map(([tag, body]) => ({ tag, body, draft: false })),
    commitSha: async (tag) => `sha-${tag}`,
    jobs: async (sha) => {
      asked.push(sha);
      if (deny) throw Object.assign(new Error(`GitHub answered ${deny}`), { status: deny });
      return jobs[sha] ?? [];
    },
  };
}

test('a release after a failed upload carries the failed release notes, newest first', async () => {
  const github = fakeGithub({ jobs: { 'sha-v1.9.0': failed('steam'), 'sha-v1.8.2': succeeded('steam') } });

  const notes = await carriedNotes({ tag: 'v1.9.1', channel: 'steam', github });

  assert.equal(notes, '## 1.9.1\n\n* readme fix\n\n# 1.9.0\n\n* gravship support');
});

test('a release after a good upload has its own notes alone', async () => {
  const github = fakeGithub({ jobs: { 'sha-v1.9.0': succeeded('steam') } });

  const notes = await carriedNotes({ tag: 'v1.9.1', channel: 'steam', github });

  assert.equal(notes, '## 1.9.1\n\n* readme fix');
  assert.deepEqual(github.asked, ['sha-v1.9.0']);
});

test('each channel is read by its own job, and a skipped post counts as not posted', async () => {
  const jobs = {
    'sha-v1.9.0': [...succeeded('steam'), ...skipped('discord')],
    'sha-v1.8.2': [...succeeded('steam'), ...succeeded('discord')],
  };

  const steam = await carriedNotes({ tag: 'v1.9.1', channel: 'steam', github: fakeGithub({ jobs }) });
  const discord = await carriedNotes({ tag: 'v1.9.1', channel: 'discord', github: fakeGithub({ jobs }) });

  assert.equal(steam, '## 1.9.1\n\n* readme fix');
  assert.equal(discord, '## 1.9.1\n\n* readme fix\n\n# 1.9.0\n\n* gravship support');
});

test('a job that failed once and passed on a later run counts as published', async () => {
  const jobs = { 'sha-v1.9.0': [...failed('steam'), ...succeeded('steam')] };

  const notes = await carriedNotes({ tag: 'v1.9.1', channel: 'steam', github: fakeGithub({ jobs }) });

  assert.equal(notes, '## 1.9.1\n\n* readme fix');
});

test('the walk ends at a release with no job for the channel', async () => {
  const github = fakeGithub({ jobs: { 'sha-v1.9.0': failed('steam'), 'sha-v1.8.1': failed('steam') } });

  const notes = await carriedNotes({ tag: 'v1.9.1', channel: 'steam', github });

  assert.equal(notes, '## 1.9.1\n\n* readme fix\n\n# 1.9.0\n\n* gravship support');
  assert.deepEqual(github.asked, ['sha-v1.9.0', 'sha-v1.8.2']);
});

test('the walk ends after the limit of earlier releases', async () => {
  const jobs = { 'sha-v1.9.0': failed('steam'), 'sha-v1.8.2': failed('steam'), 'sha-v1.8.1': failed('steam') };
  const github = fakeGithub({ jobs });

  const notes = await carriedNotes({ tag: 'v1.9.1', channel: 'steam', github, limit: 2 });

  assert.equal(notes, '## 1.9.1\n\n* readme fix\n\n# 1.9.0\n\n* gravship support\n\n## 1.8.2\n\n* workshop fix');
  assert.deepEqual(github.asked, ['sha-v1.9.0', 'sha-v1.8.2']);
});

test('a token that cannot read the run history gives the release its own notes and a warning', async () => {
  const warnings = [];

  const notes = await carriedNotes({
    tag: 'v1.9.1',
    channel: 'steam',
    github: fakeGithub({ deny: 403 }),
    warn: (message) => warnings.push(message),
  });

  assert.equal(notes, '## 1.9.1\n\n* readme fix');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /actions: read/);
});

test('with the carry turned off the run history is never asked', async () => {
  const github = fakeGithub({ jobs: { 'sha-v1.9.0': failed('steam') } });

  const notes = await carriedNotes({ tag: 'v1.9.1', channel: 'steam', github, carry: false });

  assert.equal(notes, '## 1.9.1\n\n* readme fix');
  assert.deepEqual(github.asked, []);
});

test('earlier notes past the byte budget are left out and listed by tag', async () => {
  const jobs = { 'sha-v1.9.0': failed('steam'), 'sha-v1.8.2': failed('steam'), 'sha-v1.8.1': succeeded('steam') };
  const releases = RELEASES.map(([tag, body]) => [tag, tag === 'v1.9.0' ? 'x'.repeat(200) : body]);
  const own = Buffer.byteLength('## 1.9.1\n\n* readme fix');

  const notes = await carriedNotes({
    tag: 'v1.9.1',
    channel: 'steam',
    github: fakeGithub({ releases, jobs }),
    maxBytes: own + 100,
  });

  assert.equal(notes, '## 1.9.1\n\n* readme fix\n\nAlso in this update: v1.9.0, v1.8.2');
});

test('the release its own notes are never cut to the byte budget', async () => {
  const github = fakeGithub({ jobs: { 'sha-v1.9.0': succeeded('steam') } });

  const notes = await carriedNotes({ tag: 'v1.9.1', channel: 'steam', github, maxBytes: 5 });

  assert.equal(notes, '## 1.9.1\n\n* readme fix');
});

test('a tag with no release has no notes', async () => {
  const notes = await carriedNotes({ tag: 'v2.0.0', channel: 'steam', github: fakeGithub() });

  assert.equal(notes, '');
});

test('a draft release is not carried', async () => {
  const github = fakeGithub({ jobs: { 'sha-v1.9.0': failed('steam'), 'sha-v1.8.2': succeeded('steam') } });
  const releases = github.releases;
  github.releases = async () => (await releases()).map((release) => ({ ...release, draft: release.tag === 'v1.9.0' }));

  const notes = await carriedNotes({ tag: 'v1.9.1', channel: 'steam', github });

  assert.equal(notes, '## 1.9.1\n\n* readme fix');
});

const release = (tag, body, day) => ({
  tag_name: tag,
  body,
  draft: false,
  created_at: `2026-12-0${day}T10:00:00Z`,
  published_at: `2026-12-0${day}T10:05:00Z`,
});

const API = {
  '/repos/acme/mod/releases?per_page=30': [
    release('v1.8.2', '## 1.8.2\n\n* workshop fix', 1),
    release('v1.9.1', '## 1.9.1\n\n* readme fix', 8),
    release('v1.9.0', '# 1.9.0\n\n* gravship voyage, fleet and raids support', 7),
  ],
  '/repos/acme/mod/commits/v1.9.0': { sha: 'aaa' },
  '/repos/acme/mod/commits/v1.8.2': { sha: 'bbb' },
  '/repos/acme/mod/actions/runs?head_sha=aaa&per_page=100': { workflow_runs: [{ id: 11 }, { id: 12 }] },
  '/repos/acme/mod/actions/runs/11/jobs?per_page=100': { jobs: [{ name: 'ci / build', conclusion: 'success' }] },
  '/repos/acme/mod/actions/runs/12/jobs?per_page=100': {
    jobs: [
      { name: 'publish / steam', conclusion: 'failure' },
      { name: 'publish / discord', conclusion: 'skipped' },
    ],
  },
  '/repos/acme/mod/actions/runs?head_sha=bbb&per_page=100': { workflow_runs: [{ id: 21 }] },
  '/repos/acme/mod/actions/runs/21/jobs?per_page=100': {
    jobs: [
      { name: 'publish / steam', conclusion: 'success' },
      { name: 'publish / discord', conclusion: 'success' },
    ],
  },
};

async function fakeGithubApi(t, { denyRunHistory = false } = {}) {
  const seen = [];
  const server = createServer((request, response) => {
    seen.push({ url: request.url, authorization: request.headers.authorization });

    const denied = denyRunHistory && request.url.includes('/actions/');
    const body = denied ? undefined : API[request.url];
    response.writeHead(denied ? 403 : body ? 200 : 404, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body ?? { message: 'Resource not accessible by integration' }));
  });
  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
  t.after(() => server.close());

  const env = {
    ...process.env,
    GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
    GITHUB_REPOSITORY: 'acme/mod',
    GH_TOKEN: 'test-token',
  };

  return { seen, releaseNotes: (...args) => run(process.execPath, [BIN, ...args], { env }) };
}

test('the release-notes command prints a release and the failed release before it', async (t) => {
  const api = await fakeGithubApi(t);

  const { stdout } = await api.releaseNotes('--tag', 'v1.9.1', '--channel', 'steam', '--carry', 'true', '--max-bytes', '');

  assert.equal(stdout, '## 1.9.1\n\n* readme fix\n\n# 1.9.0\n\n* gravship voyage, fleet and raids support');
  assert.ok(api.seen.every((request) => request.authorization === 'Bearer test-token'));
});

test('the release-notes command warns and prints the release alone when the run history is denied', async (t) => {
  const api = await fakeGithubApi(t, { denyRunHistory: true });

  const { stdout, stderr } = await api.releaseNotes('--tag', 'v1.9.1', '--channel', 'discord');

  assert.equal(stdout, '## 1.9.1\n\n* readme fix');
  assert.match(stderr, /^::warning::release-notes: .*actions: read/);
});

test('the release-notes command with --carry false reads the releases alone', async (t) => {
  const api = await fakeGithubApi(t);

  const { stdout } = await api.releaseNotes('--tag', 'v1.9.1', '--channel', 'steam', '--carry', 'false');

  assert.equal(stdout, '## 1.9.1\n\n* readme fix');
  assert.deepEqual(
    api.seen.map((request) => request.url),
    ['/repos/acme/mod/releases?per_page=30'],
  );
});

test('the release-notes command names the failed release by tag when --max-bytes leaves it out', async (t) => {
  const api = await fakeGithubApi(t);

  const { stdout } = await api.releaseNotes('--tag', 'v1.9.1', '--channel', 'steam', '--max-bytes', '55');

  assert.equal(stdout, '## 1.9.1\n\n* readme fix\n\nAlso in this update: v1.9.0');
});

test('the release-notes command exits 2 without a tag', async () => {
  await assert.rejects(run(process.execPath, [BIN, '--channel', 'steam']), { code: 2 });
});
