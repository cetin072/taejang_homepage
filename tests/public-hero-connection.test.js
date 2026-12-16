#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const index = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const preconnect = index.indexOf('<link rel="preconnect" href="https://i.ytimg.com" crossorigin>');
const hero = index.indexOf('https://i.ytimg.com/vi/FbEOcteBSJ4/hqdefault.jpg');

assert.ok(preconnect >= 0, 'LCP 후보 YouTube poster origin은 head에서 미리 연결합니다');
assert.ok(hero >= 0 && preconnect < hero, 'poster 요청 전에 연결 힌트가 파싱되어야 합니다');
assert.match(index, /<link rel="dns-prefetch" href="https:\/\/i\.ytimg\.com">/);

console.log('public-hero-connection tests: YouTube poster connection hint passed');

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
