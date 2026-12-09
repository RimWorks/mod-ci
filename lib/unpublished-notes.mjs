const HISTORY_DENIED = [403, 404];

function published(jobs, channel) {
  const mine = jobs.filter((job) => job.name === channel || job.name.endsWith(` / ${channel}`));
  return mine.length === 0 || mine.some((job) => job.conclusion === 'success');
}

function joinWithin(own, carried, maxBytes) {
  const parts = [own];
  let used = Buffer.byteLength(own);
  let kept = 0;

  for (const release of carried) {
    const size = 2 + Buffer.byteLength(release.body);
    if (used + size > maxBytes) break;

    parts.push(release.body);
    used += size;
    kept++;
  }

  const leftOut = carried.slice(kept).map((release) => release.tag);
  const also = `Also in this update: ${leftOut.join(', ')}`;
  if (leftOut.length > 0 && used + 2 + Buffer.byteLength(also) <= maxBytes) parts.push(also);

  return parts.join('\n\n');
}

export async function carriedNotes({
  tag,
  channel,
  github,
  carry = true,
  limit = 10,
  maxBytes = Infinity,
  warn = () => {},
}) {
  const releases = (await github.releases()).filter((release) => !release.draft);
  const at = releases.findIndex((release) => release.tag === tag);
  if (at < 0) return '';

  const own = releases[at].body;
  if (!carry) return own;

  const carried = [];
  for (const release of releases.slice(at + 1, at + 1 + limit)) {
    const sha = await github.commitSha(release.tag);

    let jobs;
    try {
      jobs = await github.jobs(sha);
    } catch (error) {
      if (!HISTORY_DENIED.includes(error.status)) throw error;

      warn(
        `the token cannot read the run history (${error.status}), so the notes are ${tag} alone. ` +
          'Grant `actions: read` to the calling job to carry the notes of a release that never published.',
      );
      return own;
    }

    if (published(jobs, channel)) break;
    carried.push(release);
  }

  return joinWithin(own, carried, maxBytes);
}

/** The GitHub REST reads `carriedNotes` takes as `github`, for `repository` with `token`. */
export function githubClient({
  repository = process.env.GITHUB_REPOSITORY,
  token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN,
  apiUrl = process.env.GITHUB_API_URL ?? 'https://api.github.com',
  fetchImpl = fetch,
} = {}) {
  async function get(path) {
    const response = await fetchImpl(`${apiUrl}/repos/${repository}${path}`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
      },
    });
    if (!response.ok) {
      throw Object.assign(new Error(`GitHub answered ${response.status} for ${path}`), { status: response.status });
    }

    return response.json();
  }

  return {
    async releases() {
      const list = await get('/releases?per_page=30');
      const at = (release) => release.published_at ?? release.created_at;
      return list
        .sort((a, b) => at(b).localeCompare(at(a)))
        .map((release) => ({ tag: release.tag_name, body: release.body ?? '', draft: release.draft }));
    },

    async commitSha(tag) {
      return (await get(`/commits/${tag}`)).sha;
    },

    async jobs(sha) {
      const { workflow_runs: runs } = await get(`/actions/runs?head_sha=${sha}&per_page=100`);
      const jobs = [];
      for (const run of runs) {
        const page = await get(`/actions/runs/${run.id}/jobs?per_page=100`);
        jobs.push(...page.jobs.map((job) => ({ name: job.name, conclusion: job.conclusion })));
      }

      return jobs;
    },
  };
}
