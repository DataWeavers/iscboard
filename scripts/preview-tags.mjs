// preview-tags.mjs
// Runs the AI over the posts in data.json that it has not handled yet, saves its
// answers to data/ai-results.json so the daily update can reuse them, and prints
// each post's text next to its summary, and old and new tags.
// Needs AI_API_KEY and AI_ACCOUNT_ID. Set SAMPLE to a number to try only that
// many posts, spread over the whole board.

import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { tagMessages } from './ai-tags.mjs';
import { ruleTags } from './fetch-feed.mjs';

const read = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf-8'));
const [{ messages: all }, { rules }, { topics }, ai, results] = await Promise.all([
  read('../public/data.json'), read('../config/categories.json'), read('../config/topics.json'), read('../config/ai.json'), read('../data/ai-results.json'),
]);

const sample = Math.min(Number(process.env.SAMPLE) || all.length, all.length);
const messages = Array.from({ length: sample }, (_, i) => all[Math.floor(i * all.length / sample)]);

const KEYS = ['typeTags', 'topicTags', 'eventTags'];
const before = messages.map(m => KEYS.map(k => m[k]));
const tagging = await tagMessages(messages, {
  ai, rules, topics, results, ruleTags: m => ruleTags(m, rules, topics), apiKey: process.env.AI_API_KEY,
  accountId: process.env.AI_ACCOUNT_ID,
});

const cell = (str) => str.replace(/[\\|`<>[\]*_@]/g, c => `&#${c.charCodeAt(0)};`).replace(/\s+/g, ' ');
const same = (a, b) => [...a].sort().join('|') === [...b].sort().join('|');
const change = (before, after) => same(before, after)
  ? cell(after.join(', ') || '–')
  : `${cell(before.join(', ') || '–')} → **${cell(after.join(', ') || '–')}**`;

const report = [
  '# AI preview',
  `${messages.length} posts: ${messages.length - tagging.needed} already done, ${tagging.tagged} handled by the AI now. Tokens used: ${tagging.tokensIn} in, ${tagging.tokensOut} out.`,
  ...(tagging.error ? [`Problem: ${cell(tagging.error)}`] : []),
  ...messages.flatMap((m, i) => [
    '',
    `### ${cell(m.subject)}`,
    `- Title: ${cell(m.title)}`,
    `- Type: ${change(before[i][0], m.typeTags)}`,
    `- Topic: ${change(before[i][1], m.topicTags)}`,
    `- Event: ${change(before[i][2], m.eventTags)}`,
    `- Summary: ${m.summary === undefined ? '(none)' : cell(m.summary) || '(title only)'}`,
    `- Post text: ${cell(m.snippet)}`,
  ]),
  '',
].join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report);
await writeFile(new URL('../data/ai-results.json', import.meta.url), JSON.stringify(results, null, 2) + '\n');
if (tagging.tagged < tagging.needed) process.exitCode = 1;
