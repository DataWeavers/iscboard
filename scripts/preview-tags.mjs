// preview-tags.mjs
// Tags every post in data.json from scratch and prints old and new tags side
// by side. Changes no files. Needs AI_API_KEY and AI_ACCOUNT_ID.

import { appendFile, readFile } from 'node:fs/promises';
import { tagMessages } from './ai-tags.mjs';
import { ruleTags } from './fetch-feed.mjs';

const read = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf-8'));
const [{ messages }, { rules }, { topics }, ai] = await Promise.all([
  read('../public/data.json'), read('../config/categories.json'), read('../config/topics.json'), read('../config/ai.json'),
]);

const KEYS = ['typeTags', 'topicTags', 'eventTags'];
const before = messages.map(m => KEYS.map(k => m[k]));
messages.forEach(m => delete m.tagKey);
const tagging = await tagMessages(messages, {
  ai, rules, topics, ruleTags: m => ruleTags(m, rules, topics), apiKey: process.env.AI_API_KEY,
  accountId: process.env.AI_ACCOUNT_ID,
});

const cell = (str) => str.replace(/[\\|`<>[\]*_@]/g, c => `&#${c.charCodeAt(0)};`).replace(/\s+/g, ' ');
const same = (a, b) => [...a].sort().join('|') === [...b].sort().join('|');
const rows = messages.flatMap((m, i) => {
  const after = KEYS.map(k => m[k]);
  if (after.every((tags, k) => same(tags, before[i][k]))) return [];
  const pairs = after.map((tags, k) => same(tags, before[i][k])
    ? cell(tags.join(', ') || '–')
    : `${cell(before[i][k].join(', ') || '–')} → **${cell(tags.join(', ') || '–')}**`);
  return [`| ${cell(m.subject.slice(0, 110))} | ${pairs.join(' | ')} |`];
});

const report = [
  '# Tag preview',
  `The AI tagged ${tagging.tagged} of ${messages.length} posts. ${rows.length} posts would change. Tokens used: ${tagging.tokensIn} in, ${tagging.tokensOut} out.`,
  ...(tagging.error ? [`Problem: ${cell(tagging.error)}`] : []),
  '',
  '| Post | Type | Topic | Event |',
  '| --- | --- | --- | --- |',
  ...rows,
  '',
].join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report);
if (tagging.tagged < messages.length) process.exitCode = 1;
