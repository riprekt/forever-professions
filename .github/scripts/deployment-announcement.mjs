import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const DEPLOYMENTS_PER_PAGE = 100;
const MAX_CHANGES = 5;
const MAX_SUBJECT_LENGTH = 140;

export async function findPreviousDeployment(getJson) {
  for (let page = 1; ; page++) {
    const deployments = await getJson(`/deployments?environment=github-pages&per_page=${DEPLOYMENTS_PER_PAGE}&page=${page}`);
    for (const deployment of deployments) {
      const statuses = await getJson(`/deployments/${deployment.id}/statuses`);
      if (statuses.some(status => status.state === 'success')) return deployment.sha;
    }
    if (deployments.length < DEPLOYMENTS_PER_PAGE) return null;
  }
}

function runGit(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function escapeSubject(subject) {
  const characters = [...subject.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()];
  const text = characters.length > MAX_SUBJECT_LENGTH
    ? `${characters.slice(0, MAX_SUBJECT_LENGTH - 1).join('')}…`
    : characters.join('');
  return text.replace(/[\\`*_~|<>\[\]()]/g, '\\$&');
}

export function summarizeChanges(previous, current, git = runGit) {
  if (!previous) return 'Change summary unavailable.';
  if (previous === 'none') return 'First deployment.';
  if (previous === current) return 'No changes since the previous deployment.';

  const [previousTree, currentTree] = git(['rev-parse', `${previous}^{tree}`, `${current}^{tree}`]).split(/\r?\n/);
  if (previousTree === currentTree) return 'No changes since the previous deployment.';

  const range = `${previous}..${current}`;
  const fields = ['--format=%s', `--max-count=${MAX_CHANGES + 1}`, range];
  const log = git(['log', '--no-merges', ...fields]) || git(['log', ...fields]);
  if (!log) return 'Restored an earlier version.';

  const subjects = log.split(/\r?\n/).filter(Boolean);
  const lines = subjects.slice(0, MAX_CHANGES).map(subject => `• ${escapeSubject(subject)}`);
  if (subjects.length > MAX_CHANGES) lines.push('…and more.');
  return lines.join('\n');
}

async function prepareAnnouncement() {
  if (process.env.DISCORD_ANNOUNCEMENTS_ENABLED !== 'true') return;
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_OUTPUT, GH_TOKEN } = process.env;
  try {
    // Capture the baseline before publishing. The current deployment is still in progress.
    const previous = await findPreviousDeployment(async path => {
      const response = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}${path}`, {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${GH_TOKEN}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}.`);
      return response.json();
    });
    if (previous !== null && !/^[0-9a-f]{40}$/i.test(previous)) throw new Error('Invalid deployment revision.');
    appendFileSync(GITHUB_OUTPUT, `sha=${previous ?? 'none'}\n`);
    console.log(`Previous successful Pages deployment ${previous ?? 'none'}`);
  } catch {
    console.error('::warning::Could not identify the previous successful Pages deployment.');
    process.exitCode = 1;
  }
}

async function postAnnouncement() {
  const { DISCORD_DEPLOY_WEBHOOK_URL, PREVIOUS_DEPLOYMENT_SHA, GITHUB_SHA, DEPLOYMENT_URL } = process.env;
  if (!DISCORD_DEPLOY_WEBHOOK_URL) {
    console.log('Discord announcement skipped. Set DISCORD_DEPLOY_WEBHOOK_URL to enable it.');
    return;
  }

  let summary;
  try {
    summary = summarizeChanges(PREVIOUS_DEPLOYMENT_SHA, GITHUB_SHA);
  } catch {
    summary = 'Change summary unavailable.';
    console.warn('::warning::Could not compare the two revisions.');
  }

  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  const runUrl = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
  const embed = {
    title: 'The Craft Ledger is live',
    description: `**What changed**\n${summary}\n\n[Open the site](<${DEPLOYMENT_URL}>) · [Deployment run](<${runUrl}>)`,
    color: 0xecc08a,
    timestamp: new Date().toISOString(),
  };

  try {
    const endpoint = new URL(DISCORD_DEPLOY_WEBHOOK_URL);
    endpoint.searchParams.set('wait', 'true');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.error(`::warning::Discord rejected the deployment announcement (HTTP ${response.status}).`);
      process.exitCode = 1;
      return;
    }

    const message = await response.json();
    const delivered = message.embeds?.[0];
    if (delivered?.title !== embed.title || delivered.description !== embed.description || delivered.color !== embed.color) {
      console.error('::warning::Discord did not confirm the expected deployment embed.');
      process.exitCode = 1;
      return;
    }
    console.log(`Discord confirmed the deployment embed with summary ${JSON.stringify(summary)}`);
  } catch {
    console.error('::warning::Discord delivery could not be confirmed. Check the webhook URL and channel.');
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  if (process.argv[2] === 'prepare') await prepareAnnouncement();
  else if (process.argv[2] === 'post') await postAnnouncement();
  else throw new Error('Expected prepare or post.');
}
