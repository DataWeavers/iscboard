import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanTitle, displayTitle, postKey, tagMessages } from '../scripts/ai-tags.mjs';
import { ruleTags } from '../scripts/fetch-feed.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const { rules } = read('../config/categories.json');
const { topics } = read('../config/topics.json');
const ai = { url: 'https://ai.example/{account_id}/chat', model: 'test-model', options: {} };
const post = (subject, snippet = '') => ({ subject, snippet, typeTags: [], topicTags: [], eventTags: [] });
// Answers every post in the request with the same tags.
const reply = (tags, init) => {
  const posts = JSON.parse(JSON.parse(init.body).messages[1].content).map(p => ({ id: p.id, ...tags }));
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ posts }) } }] }));
};
const run = (messages, fetchImpl, extra = {}) => tagMessages(messages, {
  ai, rules, topics, results: {}, ruleTags: m => ruleTags(m, rules, topics), apiKey: 'test', accountId: 'acct', fetchImpl, retryDelayMs: 0, ...extra,
});

test('applies AI tags, dropping unknown labels and events the post does not name', async () => {
  const m = post('MobileHCI 2027: call for papers');
  await run([m], async (_, init) => reply({
    types: ['Conference & Workshop', 'General Discussion', 'Nonsense'],
    topics: ['Human-Computer Interaction', 'Nonsense'],
    events: ['MobileHCI 2027', 'ICIS'],
  }, init));
  assert.deepEqual(m.typeTags, ['Conference & Workshop']);
  assert.deepEqual(m.topicTags, ['Human-Computer Interaction']);
  assert.deepEqual(m.eventTags, ['MobileHCI']);
});

test('asks once per post, and again only if its text changes', async () => {
  let calls = 0;
  const answer = async (_, init) => { calls++; return reply({ types: ['Job Posting'], topics: [], events: [] }, init); };
  const m = post('Lecturer');
  const results = {};
  await run([m], answer, { results });
  await run([m, post('Lecturer')], answer, { results });
  assert.equal(calls, 1);
  m.snippet = 'New text';
  await run([m], answer, { results });
  assert.equal(calls, 2);
});

test('falls back to rules without a key, and the AI takes over later', async () => {
  const m = post('Tenure-track faculty position');
  const result = await run([m], async () => assert.fail('should not call'), { apiKey: undefined });
  assert.match(result.error, /not set/);
  assert.deepEqual(m.typeTags, ['Job Posting']);
  await run([m], async (_, init) => reply({ types: ['PhD & Funding'], topics: [], events: [] }, init));
  assert.deepEqual(m.typeTags, ['PhD & Funding']);
});

test('retries a temporary error', async () => {
  let calls = 0;
  const m = post('Hello');
  const result = await run([m], async (_, init) => ++calls === 1
    ? new Response('busy', { status: 429 })
    : reply({ types: ['Job Posting'], topics: [], events: [] }, init));
  assert.equal(result.tagged, 1);
});

test('stops at once on a bad key or a used-up daily limit, leaving rule tags', async () => {
  for (const [status, body] of [[401, 'bad key'], [429, 'you have used up your daily free allocation of 10,000 neurons']]) {
    let calls = 0;
    const messages = Array.from({ length: 50 }, (_, i) => post(`Workshop ${i}`));
    const result = await run(messages, async () => { calls++; return new Response(body, { status }); });
    assert.ok(calls <= 4); // only the requests already under way
    assert.equal(result.tagged, 0);
    assert.ok(messages.every(m => m.typeTags[0] === 'Conference & Workshop'));
  }
});

test('keeps a summary only if its numbers are in the post', async () => {
  const m = post('Call for papers', 'Submit by March 5, 2027.');
  const other = post('Another call', 'Submit by March 5, 2027.');
  await run([m], async (_, init) => reply({ types: [], summary: 'Papers due March 5, 2027.' }, init));
  await run([other], async (_, init) => reply({ types: [], summary: 'Papers due March 15, 2027.' }, init));
  assert.equal(m.summary, 'Papers due March 5, 2027.');
  assert.equal(other.summary, undefined);
});

test('drops a year the post does not give for that date', async () => {
  const m = post('Award (2025), deadline October 26', 'Dinner on 3 May 2027 and talks June 5-6, 2027.');
  await run([m], async (_, init) => reply({ types: [], summary: 'Due October 26, 2025. Dinner May 3, 2027; talks June 5-6, 2027.' }, init));
  assert.equal(m.summary, 'Due October 26. Dinner May 3, 2027; talks June 5-6, 2027.');
});

test('drops remarks about the post, and shows the post when nothing is left', async () => {
  const text = 'Papers on trust are welcome, says the long text of this post.';
  const [a, b, c] = [post('A', text), post('B', text), post('C', '(Apologies for cross-posts)')];
  await run([a], async (_, init) => reply({ types: [], summary: 'Seeks papers on trust. No submission deadline is mentioned in the text.' }, init));
  await run([b, c], async (_, init) => reply({ types: [], summary: '' }, init));
  assert.equal(a.summary, 'Seeks papers on trust.');
  assert.equal(b.summary, undefined);
  assert.equal(c.summary, '');
});

test('keeps an overused topic only with a keyword, and one name per event', async () => {
  const [a, b] = [post('Pre-ICIS workshop on enterprise systems'), post('Lecturer, business school')];
  await run([a, b], async (_, init) => reply({ types: [], topics: ['Business & Enterprise'], events: ['Pre-ICIS'] }, init));
  assert.deepEqual([a.topicTags, a.eventTags], [['Business & Enterprise'], ['ICIS']]);
  assert.deepEqual(b.topicTags, []);
});

test('starts every call for papers with "CFP: ", once', () => {
  const show = (subject, stored) => displayTitle({ subject }, stored);
  assert.equal(show('2nd CFP - ISD 2027'), 'CFP: ISD 2027');
  assert.equal(show('Call for Papers | ISD 2027'), 'CFP: ISD 2027');
  assert.equal(show('CHItaly 2027 - First Call for Papers'), 'CFP: CHItaly 2027');
  assert.equal(show('Call for Papers', { title: 'KMIS 2027: Call for Papers', cfp: false }), 'CFP: KMIS 2027');
  assert.equal(show('Last chance to submit!', { title: 'ISD 2027', cfp: true }), 'CFP: ISD 2027');
  assert.equal(show('AI and the environment (ISJ call for papers)'), 'CFP: AI and the environment (ISJ call for papers)');
  assert.equal(show('IWSEC 2026 Call for Participation', { title: 'IWSEC 2026', cfp: true }), 'IWSEC 2026');
  assert.equal(show('We are hiring!', { title: 'Lecturer, Oslo', cfp: false }), 'Lecturer, Oslo');
});

test('keeps the original title when the new one is unsafe or no summary holds the deadlines', () => {
  const m = post('ISD’27 in Oslo', 'Papers for ISD 2027 are due May 1.');
  assert.equal(cleanTitle('ISD 2027, Oslo', 'Papers due May 1.', m), 'ISD 2027, Oslo');
  assert.equal(cleanTitle('ISD 2028, Oslo', 'Papers due May 1.', m), '');
  assert.equal(cleanTitle('ECIS 2027, Oslo', 'Papers due May 1.', m), '');
  assert.equal(cleanTitle('ISD 2027, Oslo', '', m), '');
});

test('fills in the account and reads JSON wrapped in other text', async () => {
  const m = post('Lecturer');
  await run([m], async (url) => {
    assert.equal(url, 'https://ai.example/acct/chat');
    const content = 'Here you go:\n```json\n{"posts":[{"id":1,"types":["Job Posting"]}]}\n```';
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  assert.deepEqual(m.typeTags, ['Job Posting']);
});

test('sends posts in batches and leaves skipped posts for the next run', async () => {
  let calls = 0;
  const messages = Array.from({ length: 25 }, (_, i) => post(`Workshop ${i}`));
  const results = {};
  const result = await run(messages, async (_, init) => {
    calls++;
    const answers = JSON.parse(JSON.parse(init.body).messages[1].content)
      .filter(p => p.subject !== 'Workshop 7')
      .map(p => ({ id: p.id, types: ['Conference & Workshop'], topics: [], events: [p.subject] }))
      .reverse();
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ posts: answers }) } }] }));
  }, { results });
  assert.equal(calls, 5);
  assert.equal(result.tagged, 24);
  assert.equal(results[postKey(messages[7])], undefined);
  assert.deepEqual(messages[24].eventTags, ['Workshop 24']);
});
