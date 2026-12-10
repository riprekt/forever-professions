import assert from 'node:assert/strict';
import test from 'node:test';
import { findPreviousDeployment, summarizeChanges } from '../.github/scripts/deployment-announcement.mjs';

const firstPage = '/deployments?environment=github-pages&per_page=100&page=1';
const secondPage = '/deployments?environment=github-pages&per_page=100&page=2';
const previous = 'a'.repeat(40);
const current = 'b'.repeat(40);
const revisionRange = previous + '..' + current;

test('uses the latest successful Pages deployment even after GitHub marks it inactive', async () => {
  const responses = new Map([
    [firstPage, [
      { id: 4, sha: current },
      { id: 3, sha: current },
      { id: 2, sha: previous },
      { id: 1, sha: 'c'.repeat(40) },
    ]],
    ['/deployments/4/statuses', [{ state: 'in_progress' }]],
    ['/deployments/3/statuses', [{ state: 'failure' }]],
    ['/deployments/2/statuses', [{ state: 'inactive' }, { state: 'success' }]],
  ]);
  const result = await findPreviousDeployment(async path => {
    assert.ok(responses.has(path), 'Unexpected GitHub request ' + path);
    return responses.get(path);
  });
  assert.equal(result, previous);
});

test('finds a same-commit publication after a full page of failed deployments', async () => {
  const result = await findPreviousDeployment(async path => {
    if (path === firstPage) {
      return Array.from({ length: 100 }, (_, index) => ({ id: 101 - index, sha: previous }));
    }
    if (path === secondPage) return [{ id: 1, sha: current }];
    if (path === '/deployments/1/statuses') return [{ state: 'success' }];
    assert.match(path, /^\/deployments\/\d+\/statuses$/);
    return [{ state: 'failure' }];
  });
  assert.equal(result, current);
});

test('distinguishes no prior deployment from a GitHub API failure', async () => {
  assert.equal(await findPreviousDeployment(async () => []), null);
  const unavailable = new Error('GitHub API unavailable');
  await assert.rejects(findPreviousDeployment(async path => {
    if (path === firstPage) return [{ id: 1, sha: previous }];
    throw unavailable;
  }), unavailable);
});

test('summarizes first deployments, unavailable baselines, and repeated commits without running Git', () => {
  const git = () => assert.fail('Unexpected Git command');
  assert.equal(summarizeChanges('', current, git), 'Change summary unavailable.');
  assert.equal(summarizeChanges('none', current, git), 'First deployment.');
  assert.equal(summarizeChanges(current, current, git), 'No changes since the previous deployment.');
});

test('reports no changes when different commits have the same tree', () => {
  const tree = 'd'.repeat(40);
  const summary = summarizeChanges(previous, current, args => {
    assert.deepEqual(args, ['rev-parse', previous + '^{tree}', current + '^{tree}']);
    return [tree, tree].join('\n');
  });
  assert.equal(summary, 'No changes since the previous deployment.');
});

test('shows at most five escaped non-merge subjects and indicates an omitted subject', () => {
  const subjects = ['Add *Alchemy*', 'Escape snake_case', 'Improve pricing', 'Update buttons', 'Refresh visuals', 'Sixth subject'];
  const summary = summarizeChanges(previous, current, args => {
    if (args[0] === 'rev-parse') return [previous, current].join('\n');
    assert.equal(args[0], 'log');
    assert.deepEqual(new Set(args.slice(1)), new Set(['--format=%s', '--no-merges', '--max-count=6', revisionRange]));
    return subjects.join('\n');
  });
  const lines = summary.split('\n');
  assert.equal(lines.length, 6);
  assert.match(lines[0], /^[-•] Add \\\*Alchemy\\\*$/);
  assert.match(lines[1], /^[-•] Escape snake\\_case$/);
  assert.match(lines[4], /^[-•] Refresh visuals$/);
  assert.equal(lines[5], '…and more.');
  assert.doesNotMatch(summary, /Sixth subject/);
});

test('uses a merge subject when no non-merge subject is available', () => {
  const summary = summarizeChanges(previous, current, args => {
    if (args[0] === 'rev-parse') return [previous, current].join('\n');
    if (args.includes('--no-merges')) return '';
    assert.equal(args[0], 'log');
    assert.deepEqual(new Set(args.slice(1)), new Set(['--format=%s', '--max-count=6', revisionRange]));
    return 'Merge release branch';
  });
  assert.match(summary, /^[-•] Merge release branch$/);
});

test('recognizes a rollback to an earlier commit with a different tree', () => {
  const summary = summarizeChanges(previous, current, args => {
    if (args[0] === 'rev-parse') return [previous, current].join('\n');
    assert.equal(args[0], 'log');
    return '';
  });
  assert.equal(summary, 'Restored an earlier version.');
});
