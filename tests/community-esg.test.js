const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const contentSource = read('assets/js/content.js');
const communityPage = read('community-esg.html');
const communityScript = read('assets/js/community-esg.js');
const hubScript = read('assets/js/content-hub.js');
const index = read('index.html');
const business = read('business.html');
const partnership = read('partnership.html');

const runtime = { window: {} };
vm.runInNewContext(contentSource, runtime);
const activities = runtime.window.TAEJANG_CONTENT.activities;
const firstRecord = activities.find((item) => item.id === 'environment-cleanup-first');
const secondRecord = activities.find((item) => item.id === 'environment-cleanup-second');
const thirdRecord = activities.find((item) => item.id === 'environment-cleanup-third');

assert.deepEqual(Array.from(activities.filter((item) => item.series === 'community-esg'), (item) => item.id), ['environment-cleanup-first', 'environment-cleanup-second', 'environment-cleanup-third', 'environment-cleanup-fourth', 'environment-cleanup-fifth', 'environment-cleanup-sixth']);
assert.equal(firstRecord.date, '2026.07.24');
assert.equal(firstRecord.series, 'community-esg');
assert.equal(firstRecord.hub.category, 'ESG·사회공헌');
assert.match(firstRecord.thumbnail, /archive\/environment-cleanup-first-bright-v2\.webp$/);
assert.equal(secondRecord.date, '2026.08.24');
assert.equal(secondRecord.series, 'community-esg');
assert.equal(secondRecord.hub.category, 'ESG·사회공헌');
assert.match(secondRecord.thumbnail, /business\/environment-cleanup-group\.webp$/);
assert.notEqual(firstRecord.id, secondRecord.id);
assert.equal(thirdRecord.date, '2026.09.22');
assert.equal(thirdRecord.series, 'community-esg');
assert.equal(thirdRecord.hub.category, 'ESG·사회공헌');
assert.equal(thirdRecord.thumbnail, 'assets/images/archive/environment-cleanup-third.webp');
assert.equal(thirdRecord.thumbnailDetail, 'natural', '상세 사진은 원본 비율로 전체 인물과 현수막을 표시합니다');
const publicStyles = read('assets/css/styles.css');
assert.match(publicStyles, /\.card-media img\[src\$="environment-cleanup-third\.webp"\],\s*\.community-esg-record-media img\[src\$="environment-cleanup-third\.webp"\]\{object-fit:contain\}/, '동적 목록과 JS 비활성 폴백에서 단체사진 양끝을 보존합니다');
assert.doesNotMatch(publicStyles, /\.card:hover \.card-media img[^\n]*transform:scale/, '카드 hover 확대도 가장자리 참여자를 자르지 않습니다');
assert.equal(runtime.window.TAEJANG_CONTENT.hub.length, 0, '내부 활동 허브 객체를 수동으로 중복하지 않습니다');
assert.match(hubScript, /internalActivityItems/);
assert.match(hubScript, /activity\.hub/);
assert.ok(hubScript.includes('activities/${encodeURIComponent(activity.id)}'));

assert.doesNotMatch(communityPage, /COMMUNITY &amp; ESG/);
assert.match(communityPage, /기업·기관과 함께 창원의 공원과 산책로를 가꿉니다/);
assert.match(communityPage, /지역에서 필요한 일을,<br>꾸준히 이어갑니다/);
assert.match(communityPage, /지역사회공헌 활동 기록/);
assert.match(communityPage, /\/partnership#inquiry/);
assert.match(communityPage, /canonical" href="https:\/\/taejang\.co\.kr\/community-esg\.html/);
assert.match(communityPage, /data-static-fallback="community-esg"/, '지역사회공헌 기록은 JS 없이도 정적 fallback을 제공합니다');
assert.equal((communityPage.match(/data-static-fallback-card/g) || []).length, 3, '환경정화 기록 3건을 정적 fallback으로 유지합니다');
const archivePage = read('community-esg-records.html');
const previewIds = [...communityPage.matchAll(/<article class="community-esg-record"[\s\S]*?href="activities\/([^"/]+)\.html"/g)].map(match => match[1]);
const archiveIds = [...archivePage.matchAll(/<article class="community-esg-record"[\s\S]*?href="activities\/([^"/]+)\.html"/g)].map(match => match[1]);
assert.deepEqual(previewIds, ['environment-cleanup-sixth', 'environment-cleanup-fifth', 'environment-cleanup-fourth']);
assert.deepEqual(archiveIds, [...previewIds, 'environment-cleanup-third', 'environment-cleanup-second', 'environment-cleanup-first']);
assert.equal((communityPage.match(/href="community-esg-records\.html"/g)||[]).length, 2, 'top and bottom links open the full archive');
assert.match(communityPage, /data-community-esg-limit="3"/);
assert.match(communityPage, /전체 6건 중 최근 3건/);
assert.match(archivePage, /현재 공개된 활동 6건/);
assert.match(archivePage, /canonical" href="https:\/\/taejang\.co\.kr\/community-esg-records\.html/);
for (const [word,date] of [['fourth','2026.10.14'],['fifth','2026.10.23'],['sixth','2026.11.20']]) {
  const item = activities.find(item => item.id === 'environment-cleanup-'+word);
  assert.equal(item.date, date);
  assert.equal(item.thumbnailDetail,'natural');
  assert.ok(fs.existsSync(path.join(root,item.thumbnail)));
}
assert.match(read('scripts/build-netlify-publish.mjs'), /'community-esg-records\.html'/);
assert.match(read('sitemap.xml'), /community-esg-records/);

assert.match(communityScript, /activity\.series === 'community-esg'/);
assert.ok(communityScript.includes('activities/${encodeURIComponent(activity.id)}'));
assert.match(communityScript, /const staticFallbackCount = list\.querySelectorAll\('\[data-static-fallback-card\]'\)\.length/);
assert.match(communityScript, /if \(!records\.length\) \{[\s\S]*?staticFallbackCount[\s\S]*?return;/, '동적 데이터가 없으면 정적 fallback을 지우지 않습니다');
assert.match(communityScript, /list\.replaceChildren\(\.\.\.visibleRecords\.map/, '동적 데이터가 있으면 정적 fallback을 최신 데이터로 교체합니다');
assert.doesNotMatch(communityScript, /list\.hidden = true/, '동적 데이터 누락을 이유로 승인된 정적 기록을 숨기지 않습니다');
assert.match(communityScript, /const imageSource = activity\.thumbnail \|\| activity\.hero \|\| activity\.thumb \|\| ''/);
assert.match(communityScript, /if \(imageSource\)/);
assert.match(communityScript, /community-esg-record-placeholder/);
assert.doesNotMatch(communityScript, /image\.src = activity\.thumbnail \|\| activity\.hero \|\| activity\.thumb \|\| ''/);
assert.match(read('assets/css/community-esg.css'), /\.community-esg-record-placeholder/);
assert.match(index, /class="business-card-link" href="community-esg\.html"[^>]*>[\s\S]*?활동과 협력 이야기/);
assert.match(business, /class="business-card-link" href="community-esg\.html"[^>]*>[\s\S]*?환경정화 활동 보기/);
assert.match(partnership, /href="community-esg\.html">지역사회공헌 활동 자세히 보기/);
assert.match(read('sitemap.xml'), /community-esg/);

console.log('community ESG tests: all cases passed');

// Both static/JS detail paths must publish the same safe, readable resource cards.
function resourceRenderer(source, indent) {
  const start = source.indexOf('function renderResources(item) {');
  assert.ok(start >= 0, 'resource renderer present');
  const end = source.indexOf('\n' + indent + '}', start) + indent.length + 2;
  return vm.runInNewContext('(' + source.slice(start, end) + ')');
}
const staticResources = resourceRenderer(read('scripts/generate-public-articles.mjs'), '');
const browserResources = resourceRenderer(read('assets/js/listing.js'), '  ');
const resourcePairs = [
  ['second', '224388330726', 'mIb0wN_Wi8w'],
  ['third', '224419679827', 'P5L1XvxFA_Q'],
  ['fourth', '224446386346', 'AyF2Qjmir_c'],
  ['fifth', '224451351676', '6igM9R9rE-I'],
  ['sixth', '224484930992', 'RroJCP5UYLE']
];
for (const [name, blog, video] of resourcePairs) {
  const record = activities.find(item => item.id === 'environment-cleanup-' + name);
  const html = staticResources(record);
  assert.equal(html, browserResources(record), 'static/legacy resource parity: ' + name);
  assert.ok(html.includes('https://blog.naver.com/taejang-official/' + blog));
  assert.ok(html.includes('https://www.youtube.com/watch?v=' + video));
  assert.equal((html.match(/target="_blank" rel="noopener noreferrer"/g) || []).length, 2);
  assert.match(html, /사진과 이야기 보기/);
  assert.match(html, /활동 영상 보기/);
  assert.doesNotMatch(html, /<iframe|<img/, 'links add no media downloads');
}
assert.equal(staticResources(firstRecord), '', 'first activity is preserved');
for (const render of [staticResources, browserResources]) {
  assert.equal(render({resources: {blogPost: 'javascript:alert(1)', youtubeId: '"><img src=x>'}}), '');
  assert.equal(render({resources: {blogPost: 'https://evil.example/', youtubeId: 'video?x=bad'}}), '');
}
