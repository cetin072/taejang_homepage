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

const heroPreload = index.match(/<link rel="preload" as="image"[^>]*>/)?.[0];
const articleImage = index.match(/<img class="hero-article-image"[^>]*>/)?.[0];
assert.ok(heroPreload && articleImage, '첫 화면 기사 이미지와 preload가 있어야 합니다');
assert.ok(index.indexOf(heroPreload) < index.indexOf('</head>'), '이미지 preload는 head에 있어야 합니다');
for (const attribute of ['srcset', 'sizes']) {
  const imageValue = articleImage.match(new RegExp(`\\s${attribute}="([^"]+)"`))?.[1];
  const preloadValue = heroPreload.match(new RegExp(`\\simage${attribute}="([^"]+)"`))?.[1];
  assert.ok(imageValue, `기사 이미지의 ${attribute}가 있어야 합니다`);
  assert.equal(preloadValue, imageValue, 'preload와 실제 이미지가 같은 파일을 선택해야 합니다');
}

console.log('public-hero-connection tests: responsive image preload and YouTube connection hints passed');
