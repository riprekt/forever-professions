import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const failures = new Set([
  'deployment_failed', 'deployment_content_failed', 'deployment_cancelled', 'deployment_lost',
]);

// https://docs.github.com/en/rest/pages/pages#create-a-github-pages-deployment
export async function deployPages(env, { request = fetch, wait = sleep, signal } = {}) {
  const artifactId = Number(env.PAGES_ARTIFACT_ID);
  if (!Number.isSafeInteger(artifactId) || artifactId <= 0) throw new Error('Invalid Pages artifact ID.');
  const endpoint = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}/pages/deployments`;
  const headers = {
    Authorization: `Bearer ${env.GH_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2026-03-10',
  };
  const deadline = AbortSignal.timeout(600_000);
  const active = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const requestTimeout = () => AbortSignal.any([active, AbortSignal.timeout(30_000)]);

  // Only the Actions token service receives the job's identity request token.
  const identity = await request(env.ACTIONS_ID_TOKEN_REQUEST_URL, {
    headers: { Authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
    redirect: 'error',
    signal: requestTimeout(),
  });
  if (!identity.ok) throw new Error(`Pages identity request failed (HTTP ${identity.status}).`);
  const { value: oidcToken } = await identity.json();
  if (!oidcToken) throw new Error('GitHub Actions returned no identity token.');
  if (env.GITHUB_ACTIONS === 'true') console.log(`::add-mask::${oidcToken}`);

  const created = await request(endpoint, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifact_id: artifactId, pages_build_version: env.GITHUB_SHA, oidc_token: oidcToken }),
    redirect: 'error',
    signal: requestTimeout(),
  });
  if (!created.ok) throw new Error(`Could not create Pages deployment (HTTP ${created.status}).`);
  const { id, page_url: pageUrl } = await created.json();
  const statusUrl = `${endpoint}/${encodeURIComponent(id || env.GITHUB_SHA)}`;
  let interval = 5_000;
  let errors = 0;
  let status;
  try {
    do {
      await wait(interval, undefined, { signal: active });
      interval = Math.min(interval * 1.5, 30_000);
      try {
        const response = await request(statusUrl, { headers, redirect: 'error', signal: requestTimeout() });
        if (!response.ok) throw new Error(`Pages status request failed (HTTP ${response.status}).`);
        status = (await response.json()).status;
        console.log(`Pages deployment status: ${status}`);
      } catch (error) {
        if (active.aborted || ++errors >= 10) throw error;
        console.log('Could not read the Pages status. Retrying.');
      }
    } while (status !== 'succeed' && !failures.has(status));
  } catch (error) {
    // Cancel only a pending deployment, even if the polling signal has expired.
    const cancelled = await request(`${statusUrl}/cancel`, {
      method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(5_000),
    }).catch(() => null);
    if (!cancelled?.ok) console.error('Could not confirm cancellation of the Pages deployment.');
    throw error;
  }
  if (status !== 'succeed') throw new Error(`GitHub Pages reported ${status}.`);
  if (!pageUrl) throw new Error('GitHub Pages returned no site URL.');
  return new URL(pageUrl.includes('://') ? pageUrl : `https://${pageUrl}`).href;
}

if (import.meta.main) {
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  process.once('SIGTERM', () => controller.abort());
  const pageUrl = await deployPages(process.env, { signal: controller.signal });
  appendFileSync(process.env.GITHUB_OUTPUT, `page_url=${pageUrl}\n`);
}
