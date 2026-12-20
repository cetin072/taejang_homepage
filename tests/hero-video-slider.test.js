#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const index = read('index.html');
const script = read('assets/js/hero-video.js');
const styles = read('assets/css/engagement-polish.css');

assert.doesNotMatch(index, /data-hero-video|data-youtube-video/);
assert.match(index, /경남공감에 소개된 태장 이야기/);
assert.doesNotMatch(index.match(/<figcaption>[\s\S]*?<\/figcaption>/)[0], /출처|기사 읽기|새 탭/);
assert.match(index, /class="hero-article-image"[^>]*src="assets\/images\/home\/gonggam-taejang-team\.webp"[^>]*width="2048" height="1035"/);
const articleLink = index.match(/<a class="hero-article-link"[\s\S]*?<\/a>/)?.[0];
assert.ok(articleLink, '사진과 캡션을 하나의 링크로 묶습니다');
assert.equal((articleLink.match(/<a\b/g) || []).length, 1);
assert.match(articleLink, /ggSeq=41900/);
assert.match(articleLink, /rel="noopener noreferrer"/);
assert.match(articleLink, /새 탭에서 열림/);
assert.match(styles, /\.hero-article-image\s*\{[^}]*height: auto/);
assert.match(styles, /\.hero-article-link:focus-visible/);
// Keep testing the reusable player separately from the photo-only homepage.
assert.match(script, /youtube-nocookie\.com\/embed/, 'YouTube nocookie iframe을 사용합니다');
assert.match(script, /function restorePoster/, '비활성 영상은 poster 상태로 초기화합니다');
assert.match(script, /if \(!isActive\) restorePoster\(slide\)/, '슬라이드 전환 시 숨겨진 iframe 재생을 중지합니다');
assert.match(script, /touchstart[\s\S]*?touchend/, '모바일 스와이프를 처리합니다');
assert.match(script, /ArrowLeft[\s\S]*?ArrowRight/, '키보드 방향키 조작을 지원합니다');
assert.doesNotMatch(script, /setInterval|setTimeout/, '자동 전환 타이머를 사용하지 않습니다');
assert.match(styles, /\.hero-video-slider:not\(\[data-hero-video-active\]\) \.hero-video-toolbar \{[\s\S]*?display: none/, '자바스크립트가 없으면 작동하지 않는 슬라이드 조작부를 숨깁니다');
assert.match(styles, /\.hero-video-slider\s*\{[\s\S]*?touch-action:\s*pan-y/, '세로 스크롤과 가로 스와이프를 구분합니다');
assert.match(styles, /prefers-reduced-motion/, '감소된 모션 환경을 고려합니다');
