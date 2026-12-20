const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync('new-zealand-salt.html','utf8');
assert.match(html,/name="robots" content="index, follow"/);
assert.match(html, /<a class="resources-nav" href="resources\.html" aria-current="page">서비스·상품<\/a>/, "salt header uses the single-line public navigation label");
assert.match(html,/5kg · 10kg · 25kg/);
assert.match(html,/5kg·10kg·25kg/);
assert.match(html,/제조원[\s\S]{0,40}Dominion Salt/);
assert.match(html,/판매원[\s\S]{0,40}태장/);
assert.match(html,/href="#salt-contact"/);
assert.doesNotMatch(html,/partnership\.html\?source=new-zealand-salt/);
assert.match(html,/dominionsalt.co.nz/);
assert.match(html,/images\/salt\/lake-grassmere-aerial.jpg/);
// 판매 용량 3종, 실제 포장 참고 사진은 10kg·25kg만 유지
assert.match(html,/Grade 27/);
assert.match(html,/Solar Salt/);
assert.match(html,/images\/salt\/solar-salt-10kg.jpg/);
assert.match(html,/images\/salt\/solar-salt-25kg.jpg/);
assert.doesNotMatch(html,/tel:|010-4015-3567/);
assert.ok(html.indexOf('class="salt-story"') < html.indexOf('id="salt-product"'), 'origin story precedes the offer');
assert.ok(html.indexOf('id="salt-product"') < html.indexOf('id="salt-contact"'), 'product precedes the inquiry');
assert.equal((html.match(/class="salt-proof"/g)||[]).length,1);
assert.equal((html.match(/class="salt-hero"/g)||[]).length,1);
assert.match(html,/National Programme Level 3/);
assert.match(html,/사본/);
assert.match(html,/제2026-049호/);
assert.match(html,/25kg 참고 라벨의 원재료 표기는 Salt/);
assert.match(html,/사진은 10kg·25kg 포장 예시/);
assert.match(html,/제품 표시사항/);
// 확인되지 않은 주장·범위 밖 표현은 넣지 않는다. (Natural Sea Salt 분석표 수치는 이 상품에 해당하지 않음)
assert.doesNotMatch(html,/₩|\$\d|장바구니|중금속|HACCP|도미니언|코셔|Kosher|우선구매|수입원|준비 중|무첨가|Additive Free|청정|불검출|풍부|안전한 소금|Natural Sea Salt|98\.2|1,400 mg|3,000 mg/);
assert.doesNotMatch(html,/dominion-certificate|\.pdf/i);
for (const m of html.matchAll(/(?:href|src)="([^"#?]+)(?:[?#][^"]*)?"/g)) {
 if (/^(https?:|mailto:|tel:)/.test(m[1])) continue;
 const target = m[1].replace(/^\//, '');
 assert.ok(fs.existsSync(target) || fs.existsSync(target + '.html'), m[1]);
}
assert.match(fs.readFileSync('scripts/build-netlify-publish.mjs','utf8'),/'new-zealand-salt.html'/);
console.log('PASS: salt page content, Grade 27 solar salt packs, seller/maker split, links, no unverified claims, build inclusion');

const privacy = fs.readFileSync('privacy.html','utf8');
const partnership = fs.readFileSync('assets/js/partnership.js','utf8');
const thanks = fs.readFileSync('thanks.html','utf8');
const form = html.match(/<form\b[^>]*name="taejang-salt-inquiry"[\s\S]*?<\/form>/)?.[0];
assert.ok(form, 'dedicated salt inquiry form is present in built static HTML');
assert.equal((html.match(/<form\b/g)||[]).length,1,'one inquiry form on salt page');
assert.match(form,/method="POST"/);
assert.match(form,/data-netlify="true"/);
assert.match(form,/netlify-honeypot="bot-field"/);
assert.match(form,/action="\/thanks"/);
assert.match(form,/name="form-name" value="taejang-salt-inquiry"/);
for (const field of ['contact','email','message','privacy-consent','pack-size','quantity-bags','delivery-region']) {
  assert.match(form, new RegExp('name="'+field+'"'),field+' must be submitted');
}
assert.match(form,/name="contact"[^>]+type="tel"[^>]+required/);
assert.match(form,/name="email"[^>]+type="email"[^>]+required/);
assert.match(form,/<select[^>]+name="pack-size"[^>]+required/);
assert.deepEqual([...form.matchAll(/<option value="([^"]*)"/g)].map(match=>match[1]),['','5kg','10kg','25kg','여러 규격','미정']);
assert.match(form,/name="quantity-bags"[^>]+type="number"[^>]+min="1"[^>]+step="1"/);
assert.match(form,/name="delivery-region"[^>]+type="text"[^>]+required/);
assert.match(form,/<textarea[^>]+name="message"/);
assert.doesNotMatch(form,/<textarea[^>]+name="message"[^>]+required/);
assert.match(html,/<a class="salt-button" href="#salt-contact">이 상품 납품 견적 문의<\/a>/);
assert.match(form,/name="privacy-consent"[^>]+required/);
assert.match(form,/name="bot-field"/);
assert.equal((form.match(/<textarea\b/g)||[]).length,1,'only message text area');
assert.equal((form.match(/<input\b[^>]*type="(?:tel|email)"/g)||[]).length,2,'the existing two tel/email inputs remain');
assert.match(form,/href="privacy.html"/);
assert.match(privacy,/뉴질랜드 천일염 상품 문의폼/);
assert.match(privacy,/연락처.*이메일.*문의 내용/);
assert.match(thanks,/문의가 접수되었습니다/);
assert.doesNotMatch(partnership,/new URLSearchParams\(window\.location\.search\)/,'unused cross-page prefill removed');
console.log('PASS: standalone static Netlify salt quote and contact fields, consent, honeypot, privacy and thank-you');

const hero = html.match(/<section class="salt-hero"[\s\S]*?<\/section>/)[0];
const product = html.match(/<section class="salt-product"[\s\S]*?<\/section>/)[0];
assert.match(hero, /class="salt-origin-visual"/);
assert.match(hero, /<source media="\(max-width: 600px\)" srcset="images\/salt\/dominion-lake-grassmere.jpg"/);
assert.match(hero, /images\/salt\/grassmere-hero.webp[^>]+fetchpriority="high"/);
assert.match(hero, /Dominion Salt \/ JTP©/);
assert.doesNotMatch(hero, /solar-salt-(10|25)kg.jpg/);
for (const size of ['10','25']) assert.ok(product.includes('solar-salt-'+size+'kg.jpg'), 'pack retained in product section');
const css = fs.readFileSync('assets/css/new-zealand-salt.css','utf8');
assert.match(css, /\.salt-origin-visual img\{object-fit:cover/);
assert.match(css, /\.salt-chapter-split,\.salt-chapter--harvest \.salt-chapter-split\{grid-template-columns:1fr/);
assert.match(html, /id="salt-finishing"[\s\S]*class="salt-refinery"/);
assert.match(html, /id="salt-heritage"[\s\S]*grassmere-harvest-archive\.webp[\s\S]*class="salt-timeline"/);
assert.match(html,/class="salt-proof"[\s\S]*?<details>[\s\S]*?제품 라벨과 규격/);
for (const [,source] of html.matchAll(/srcset="([^"]+)"/g)) {
  assert.ok(fs.existsSync(source),source);
}
console.log('PASS: responsive attributed hero, origin story before product, both packs and expandable product details');
