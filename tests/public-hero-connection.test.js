#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const index = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
assert.doesNotMatch(index, /i\.ytimg\.com|youtube-nocookie/, 'No video origin is needed for the photo hero');

const hint = index.match(/<link rel="preload" as="image" [^>]+>/g) || [];
assert.equal(hint.length, 1);
const lead = index.match(/<img class="hero-article-image"[^>]*>/)[0];
for (const [source, preload] of [['src', 'href'], ['srcset', 'imagesrcset'], ['sizes', 'imagesizes']]) {
  const value = lead.match(new RegExp(' ' + source + '="([^"]+)"'))[1];
  assert.ok(hint[0].includes(' ' + preload + '="' + value + '"'), 'Use the same responsive ' + source);
}
assert.ok(index.indexOf(hint[0]) < index.indexOf('rel="stylesheet"'));

// A title character must not request both the title subset and an extra font.
const css = fs.readFileSync(path.join(__dirname, '..', 'assets/css/styles.css'), 'utf8');
const titleFont = 'taejang-serif-titles-v1.woff2';
const font = fs.readFileSync(path.join(__dirname, '..', 'assets/fonts', titleFont));
assert.equal(font.toString('ascii', 0, 4), 'wOF2');
assert.ok(font.length < 80 * 1024);
const titleCodes = new Set();
const extras = new Set();
for (const [, name, ranges] of css.matchAll(/(taejang-serif-(?:titles-v1|extra-\d+)\.woff2)[^}]*unicode-range:\s*([^;]+)/g)) {
  for (const range of ranges.split(',')) {
    const [start, end = start] = range.trim().slice(2).split('-').map(v => parseInt(v, 16));
    for (let code = start; code <= end; code++) (name === titleFont ? titleCodes : extras).add(code);
  }
}
assert.equal(titleCodes.size, 276);
assert.ok(extras.size > 0);
for (const code of titleCodes) assert.ok(!extras.has(code), 'Duplicate title character ' + String.fromCodePoint(code));
