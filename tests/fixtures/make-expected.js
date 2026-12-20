#!/usr/bin/env node
'use strict';

// Writes the expected-results file of an extractor fixture from what the extractor reads today.
//
//   node tests/fixtures/make-expected.js tests/fixtures/extractor/<name>.html <pageType> [pathname]
//
// Review the written <name>.json before committing it: it becomes the reference the tests
// compare against, so a wrong value in it would hide a real bug.

const fs = require('node:fs');
const path = require('node:path');
const { runFixture } = require('./run-extractor.js');

const [htmlPath, pageType, pathname] = process.argv.slice(2);
if (!htmlPath || !pageType) {
  console.error('Usage: node tests/fixtures/make-expected.js <fixture.html> <pageType> [pathname]');
  console.error('pageType: subscriptions | home | search | watch | channel');
  process.exit(1);
}

const html = fs.readFileSync(htmlPath, 'utf8');
const result = runFixture(html, { pageType, pathname: pathname || '/' });
const jsonPath = htmlPath.replace(/\.html?$/i, '.json');
const existing = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, 'utf8')) : {};

const out = {
  description: existing.description || '',
  pageType,
  ...(pathname ? { pathname } : {}),
  expectedIssues: result.issueCodes,
  videos: result.videos
};
fs.writeFileSync(jsonPath, `${JSON.stringify(out, null, 2)}\n`);
console.log(`Wrote ${path.relative(process.cwd(), jsonPath)}: ${result.videos.length} cards, issues: ${result.issueCodes.join(', ') || 'none'}`);
