import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tagMessages } from '../scripts/ai-tags.mjs';
import { ruleTags } from '../scripts/fetch-feed.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const { rules } = read('../config/categories.json');
const { topics } = read('../config/topics.json');
const ai = { url: 'https://ai.example/chat', model: 'test-model', options: {} };
const post = (subject, snippet = '') => ({ subject, snippet, typeTags: [], topicTags: [], eventTags: [] });
const reply = (answer) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }));
const run = (messages, fetchImpl, extra = {}) => tagMessages(messages, {
  ai, rules, topics, ruleTags: m => ruleTags(m, rules, topics), apiKey: 'test', fetchImpl, retryDelayMs: 0, ...extra,
});

test('applies AI tags, dropping unknown labels and events the post does not name', async () => {
  const m = post('MobileHCI 2027: call for papers');
  await run([m], async () => reply({
    types: ['Conference & Workshop', 'General Discussion', 'Nonsense'],
    topics: ['Human-Computer Interaction', 'Nonsense'],
    events: ['MobileHCI 2027', 'ICIS'],
  }));
  assert.deepEqual(m.typeTags, ['Conference & Workshop']);
  assert.deepEqual(m.topicTags, ['Human-Computer Interaction']);
  assert.deepEqual(m.eventTags, ['MobileHCI']);
});

test('does not ask again until the text changes', async () => {
  let calls = 0;
  const ai = async () => { calls++; return reply({ types: ['Job Posting'], topics: [], events: [] }); };
  const m = post('Lecturer');
  await run([m], ai);
  await run([m], ai);
  assert.equal(calls, 1);
  m.snippet = 'New text';
  await run([m], ai);
  assert.equal(calls, 2);
});

test('falls back to rules without a key, and the AI takes over later', async () => {
  const m = post('Tenure-track faculty position');
  const result = await run([m], async () => assert.fail('should not call'), { apiKey: undefined });
  assert.match(result.error, /not set/);
  assert.deepEqual(m.typeTags, ['Job Posting']);
  await run([m], async () => reply({ types: ['PhD & Funding'], topics: [], events: [] }));
  assert.deepEqual(m.typeTags, ['PhD & Funding']);
});

test('retries a temporary error', async () => {
  let calls = 0;
  const m = post('Hello');
  const result = await run([m], async () => ++calls === 1
    ? new Response('busy', { status: 429 })
    : reply({ types: ['Job Posting'], topics: [], events: [] }));
  assert.equal(result.tagged, 1);
});

test('stops early on a bad key, leaving rule tags', async () => {
  let calls = 0;
  const messages = Array.from({ length: 50 }, (_, i) => post(`Workshop ${i}`));
  const result = await run(messages, async () => { calls++; return new Response('bad key', { status: 401 }); });
  assert.ok(calls <= 5);
  assert.equal(result.tagged, 0);
  assert.ok(messages.every(m => m.typeTags[0] === 'Conference & Workshop' && !m.tagKey));
});
