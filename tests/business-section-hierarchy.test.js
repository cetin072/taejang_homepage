#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const index = read('index.html');
const styles = read('assets/css/styles.css');
const workplace = read('workplace.html');
const businessPage = read('business.html');

const business = index.match(/<section class="section beige" id="business"[\s\S]*?<\/section>/)?.[0] || '';

assert.match(business, /태장이 하는 일/);
assert.equal((business.match(/<article class="business-card">/g) || []).length, 4, '현재 운영은 동일한 카드 네 개로 구성합니다');
assert.deepEqual(Array.from(business.matchAll(/<article class="business-card">[\s\S]*?<h3>([^<]+)<\/h3>/g), match => match[1]), ['태장 민화', '지역사회공헌·ESG 협력', '기업 업무 협력', '태장 테라리움']);
assert.doesNotMatch(business, /class="business-status"/, '동일한 운영 상태를 카드마다 반복하지 않습니다');
assert.doesNotMatch(business, /기업·기관 협력 가능/, '협력 가능 여부를 상태 배지로 사용하지 않습니다');
assert.match(business, /assets\/images\/workplace\/packing-tape-work\.webp/, '기업 업무 협력 카드에 새 포장 테이프 작업 사진을 사용합니다');
assert.match(businessPage, /assets\/images\/business\/environment-cleanup-group\.webp/, '하는 일의 ESG 카드는 새 환경정비 단체사진을 사용합니다');
assert.match(businessPage, /환경정비 활동에 참여한 태장 작업자와 협력 참여자들의 단체 사진/, '하는 일 ESG 카드의 대체 텍스트가 새 단체사진을 설명합니다');
assert.match(index, /assets\/images\/business\/environment-cleanup-group\.webp/, '메인 현재 운영 ESG 카드도 같은 새 단체사진을 사용합니다');
const environmentGroup = fs.readFileSync(path.join(root, 'assets/images/business/environment-cleanup-group.webp'));
assert.equal(environmentGroup.subarray(0, 4).toString('ascii'), 'RIFF', '새 환경정비 단체사진은 WebP 컨테이너입니다');
assert.equal(environmentGroup.subarray(8, 12).toString('ascii'), 'WEBP', '새 환경정비 단체사진은 WebP 형식입니다');
assert.match(businessPage, /class="business-card-link" href="minhwa-gallery\.html#mh-gallery"[\s\S]*?minhwa-goods-concept-800\.webp[\s\S]*?콘셉트 이미지/, '굿즈 예시를 명시하고 작품 갤러리로 연결합니다');
assert.match(businessPage, /images\/homepage\/photo-05\.webp/, '하는 일의 기업 업무 협력 카드는 넓은 작업환경이 보이는 다른 포장 사진을 사용합니다');
assert.doesNotMatch(businessPage, /assets\/images\/workplace\/(?:minhwa-fish-scale-painting|packing-tape-work)\.webp/, '하는 일 카드는 메인과 일터 이야기의 대표 사진을 반복하지 않습니다');
assert.doesNotMatch(businessPage, /business-card-media--summary|BUSINESS<br>PARTNERSHIP/, '하는 일은 텍스트 그래픽 카드 미디어를 사용하지 않습니다');
assert.equal((businessPage.match(/<article class="business-card">/g) || []).length, 4, '하는 일의 네 가지 사업과 활동을 유지합니다');
assert.doesNotMatch(businessPage, /class="business-status"/, '하는 일에서는 카드마다 같은 운영 배지를 반복하지 않습니다');
assert.match(businessPage, /기업·기관용 문화 굿즈[\s\S]*지역사회공헌·ESG 협력[\s\S]*기업 물품 포장·검수/, '하는 일은 기업·발주 관점의 사업과 협력 업무를 보여 줍니다');
assert.match(businessPage, /<h2>테라리움 제작<\/h2>[\s\S]*법을 익힙니다\.[\s\S]*주문 제작 상품과 만들기 키트를 준비하고 있습니다\./, '현재 교육과 준비 중인 상품을 구분합니다');
assert.doesNotMatch(workplace, /workplace-packing-watercolor\.webp/, '포장 수채화는 상세에만 배치합니다');
assert.doesNotMatch(workplace, /packing-tape\.webp|packing-inspection\.webp/, '우리의 일터 일러스트 타일에는 이전 포장 사진을 남기지 않습니다');
assert.equal((business.match(/data-photo-slot=/g) || []).length, 2, '기존 PHOTO 02와 03만 유지하고 새 슬롯을 추가하지 않습니다');
assert.match(business, /태장이 하는 일[\s\S]*?태장 테라리움/);
assert.doesNotMatch(business, /BUSINESS IN DEVELOPMENT|개발 중인 사업/);
assert.doesNotMatch(businessPage, /BUSINESS IN DEVELOPMENT|개발 중인 사업/);
assert.match(business, /class="business-card-link" href="terrarium\.html"[^>]*>[\s\S]*?태장 테라리움 알아보기/);
assert.doesNotMatch(business, /href="terrarium-custom\.html"/);
assert.match(styles, /\.business-cards\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:24px\}/, '현재 운영 카드는 데스크톱 2열 그리드입니다');
assert.match(styles, /\.business-card-media--image\{position:relative;aspect-ratio:4\/3/, '재사용 업무 사진도 카드 이미지와 4:3 비율을 공유합니다');
assert.match(styles, /@media \(max-width:1000px\)\{[\s\S]*?\.business-cards\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/, '태블릿에서는 2열로 전환합니다');
assert.match(styles, /@media \(max-width:760px\)\{[\s\S]*?\.business-cards[\s\S]*?grid-template-columns:1fr/, '모바일에서는 1열로 전환합니다');
assert.match(styles, /\.desktop-nav a\[aria-current="page"\]:not\(\.nav-cta\)\{color:var\(--green\);font-weight:800\}/, '현재 페이지 표시가 CTA 색상을 덮어쓰지 않습니다');
assert.match(styles, /\.desktop-nav \.nav-cta:visited,\.desktop-nav \.nav-cta\[aria-current="page"\]\{color:#fff\}/, '협력·문의 CTA는 방문 및 현재 페이지 상태에서도 흰색 글자를 유지합니다');

const resources = read('resources.html');
const terrariumResource = resources.match(/<a class="resource-card resource-card--link" href="terrarium.html"[\s\S]*?<\/a>/)?.[0] || '';
assert.match(terrariumResource, /태장 테라리움/);
assert.match(terrariumResource, /활동 소개/);
assert.match(business, /class="business-card-link" href="terrarium\.html"[^>]*>[\s\S]*?태장 테라리움 알아보기/);
assert.match(businessPage, /class="business-card-link" href="terrarium\.html"[^>]*>[\s\S]*?테라리움 작품과 제작 과정 보기/);
assert.doesNotMatch(resources, /href="terrarium-custom\.html"/);
