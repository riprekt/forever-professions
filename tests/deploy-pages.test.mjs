import assert from 'node:assert/strict';
import test from 'node:test';
import { deployPages } from '../.github/scripts/deploy-pages.mjs';

const env = {
  PAGES_ARTIFACT_ID: '16796454464',
  GITHUB_API_URL: 'https://api.github.test',
  GITHUB_REPOSITORY: 'owner/site',
  GITHUB_SHA: 'a'.repeat(40),
  GH_TOKEN: 'pages-token',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://identity.test/token',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
};
const endpoint = 'https://api.github.test/repos/owner/site/pages/deployments';
const identity = { value: 'identity-token' };
const deployment = { id: 21, page_url: 'https://owner.github.io/site/' };

function simulate(...responses) {
  const calls = [];
  const options = {
    wait: async () => {},
    request: async (url, options) => {
      calls.push({ url, ...options });
      const body = responses.shift();
      return body instanceof Response ? body : Response.json(body);
    },
  };
  return { calls, options };
}

test('deploys the exact uploaded artifact and waits for publication before returning the site URL', async () => {
  const { calls, options } = simulate(identity, deployment, { status: 'queued' }, { status: 'succeed' });
  assert.equal(await deployPages(env, options), deployment.page_url);
  assert.deepEqual(calls.map(call => call.url), [
    env.ACTIONS_ID_TOKEN_REQUEST_URL, endpoint, endpoint + '/21', endpoint + '/21',
  ]);
  assert.equal(calls[0].headers.Authorization, 'Bearer request-token');
  assert.ok(calls.slice(1).every(call => call.headers.Authorization === 'Bearer pages-token'));
  assert.ok(calls.every(call => call.redirect === 'error'));
  assert.equal(calls[1].method, 'POST');
  assert.deepEqual(JSON.parse(calls[1].body), {
    artifact_id: 16796454464, pages_build_version: env.GITHUB_SHA, oidc_token: 'identity-token',
  });
});

test('retries transient status failures without creating a second deployment', async () => {
  const { calls, options } = simulate(identity, { page_url: 'owner.github.io/site/' },
    new Response(null, { status: 503 }), { status: 'deployment_attempt_error' }, { status: 'succeed' });
  assert.equal(await deployPages(env, options), deployment.page_url);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(calls.at(-1).url, endpoint + '/' + env.GITHUB_SHA);
});

test('a failed or cancelled deployment never returns a success URL', async () => {
  for (const status of ['deployment_failed', 'deployment_content_failed', 'deployment_cancelled', 'deployment_lost']) {
    const { calls, options } = simulate(identity, deployment, { status });
    await assert.rejects(deployPages(env, options), new RegExp(status));
    assert.equal(calls.length, 3);
  }
});

test('cancels a pending deployment when polling is interrupted', async () => {
  const { calls, options } = simulate(identity, deployment, new Response(null, { status: 204 }));
  const controller = new AbortController();
  options.signal = controller.signal;
  options.wait = async (_, __, { signal }) => {
    controller.abort();
    signal.throwIfAborted();
  };
  await assert.rejects(deployPages(env, options), { name: 'AbortError' });
  assert.equal(calls.at(-1).url, endpoint + '/21/cancel');
  assert.equal(calls.at(-1).method, 'POST');
  assert.equal(calls.at(-1).signal.aborted, false);
});

test('rejects invalid uploads and stops on identity or creation errors', async () => {
  const { calls, options } = simulate({}, identity, new Response('private response', { status: 403 }));
  await assert.rejects(deployPages({ ...env, PAGES_ARTIFACT_ID: '' }, options), /artifact ID/);
  assert.equal(calls.length, 0);
  await assert.rejects(deployPages(env, options), /identity token/);
  assert.equal(calls.length, 1);
  await assert.rejects(deployPages(env, options), { message: 'Could not create Pages deployment (HTTP 403).' });
  assert.equal(calls.length, 3);
});
