#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const read = name => readFileSync(path.join(root, name), 'utf8');

// Do not publish a telephone contact link or phone number in a public page.
// This deliberately does not remove disclosure about employee phone data processed by the app.
const publicTelephone = /tel:|["']telephone["']\s*:|(?<!\d)0(?:1[016789]|2|[3-6]\d|70)[\s.-]?\d{3,4}[\s.-]?\d{4}(?!\d)/i;
for (const value of ['010-1234-5678', '0551234567', 'tel:01012345678', '"telephone":"hidden"']) assert.match(value, publicTelephone);
assert.doesNotMatch('https://www.yna.co.kr/view/AKR20260812048100052', publicTelephone, 'an article identifier is not a telephone contact');
const pages = readdirSync(root).filter(name => name.endsWith('.html'));

test('all root public HTML pages are free of published phone numbers and telephone actions', () => {
  assert.ok(pages.length >= 20, 'every public root HTML file should be checked');
  for (const name of pages) {
    const html = read(name);
    assert.doesNotMatch(html, publicTelephone, name + ': no published phone number, tel: link or telephone schema');
  }
});

test('the shared public inquiry keeps email as the required reply channel', () => {
  const home = read('index.html');
  const partnership = read('partnership.html');
  assert.match(home, /href="\/partnership#inquiry"/);
  assert.doesNotMatch(home, /name="taejang-inquiry"|data-home-inquiry-open/);
  for (const html of [home, partnership]) {
    assert.match(html, /href="mailto:taejang2025@naver\.com/);
    assert.match(html, /href="location\.html"/);
  }
  assert.match(partnership, /name="email"[^>]*required/);
  assert.match(partnership, /type="tel" name="phone"/);
  assert.doesNotMatch(partnership, /name="phone"[^>]*required/);
  for (const field of ['inquiry-type', 'name', 'message', 'privacy-consent']) {
    assert.match(partnership, new RegExp('name="' + field + '"'));
  }
  assert.match(home, /"@type":"Organization"[\s\S]*"email":"taejang2025@naver\.com"/);
  assert.doesNotMatch(home, /"telephone":/);
});

test('public privacy, account deletion, and visitor guidance remain reachable by email', () => {
  for (const page of [
    'privacy.html', 'employee-app-privacy.html', 'account-deletion.html',
    'terms.html', 'thanks.html', 'location.html'
  ]) {
    assert.match(read(page), /href="mailto:taejang2025@naver\.com/,
      page + ': email contact remains available');
  }
  const location = read('location.html');
  assert.match(location, /경남 창원시 의창구 평산로 33/);
  assert.match(location, /네이버지도에서 위치 보기/);
  assert.doesNotMatch(location, /<dt>전화<\/dt>/);

  const privacy = read('privacy.html');
  assert.match(privacy, /시행일: 2026년 10월 20일/);
  assert.match(privacy, /변경 시행일: 2026년 12월 27일/);
  assert.match(privacy, /클래스·상품 신청폼의 필수 항목은 이름, 연락처\(전화번호\), 신청한 클래스·상품명, 인원 또는 수량/);
  assert.match(privacy, /회사·기관명과 연락처는 선택 항목입니다/);
  assert.match(privacy, /홈페이지 문의폼과 이메일을 통해 수집합니다/);
  assert.doesNotMatch(privacy, /전화 또는 이메일|전화, 이메일/);

  const appPrivacy = read('employee-app-privacy.html');
  assert.match(appPrivacy, /전화번호, 입사일/, 'description of actual employee data processing must not be erased');
  assert.match(read('thanks.html'), /입력하신 연락처나 이메일로 회신드리겠습니다/);
});

test('terrarium and minhwa have independent inquiry dialogs', () => {
  for (const [page, anchor, name] of [
    ['terrarium.html', 'th-contact', 'taejang-terrarium-inquiry'],
    ['minhwa-gallery.html', 'mh-contact', 'taejang-minhwa-inquiry']
  ]) {
    const html = read(page);
    assert.match(html, new RegExp('href="#' + anchor + '"'));
    const section = html.match(new RegExp('<section[^>]+id="' + anchor + '"[\\s\\S]*?</section>'))?.[0];
    assert.ok(section, page + ': inquiry section is present');
    assert.doesNotMatch(section, /partnership\.html/);
    assert.match(section, /class="btn home-inquiry-trigger"[^>]*data-home-inquiry-open[^>]*aria-controls="home-inquiry-dialog"/);
    assert.match(section, /<dialog[^>]*id="home-inquiry-dialog"[^>]* open>/);
    assert.match(html, /src="assets\/js\/home-inquiry.js"/);
    assert.match(section, new RegExp('<form[^>]*name="' + name + '"[^>]*method="POST" action="/thanks" data-netlify="true" netlify-honeypot="bot-field"'));
    assert.match(section, new RegExp('name="form-name" value="' + name + '"'));
    for (const field of ['contact', 'email', 'inquiry-topic', 'privacy-consent']) {
      assert.match(section, new RegExp('name="' + field + '"[^>]*required'));
    }
    assert.match(section, /<textarea[^>]+name="message"/);
    assert.doesNotMatch(section, /<textarea[^>]+name="message"[^>]+required/);
    assert.match(section, /href="privacy\.html"/);
  }
  assert.match(read('minhwa-gallery.html'), /data-inquiry-only-for="초급반"[\s\S]*?name="preferred-session"/);
  assert.doesNotMatch(read('minhwa-gallery.html'), /class="mh-text-link" href="partnership\.html"/);
});
