import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCells, readSheet, urlOk } from '../app/assets/erp-baro-import.mjs';
import { inGroup, matches, sortSellers } from '../app/assets/erp-baro-sellers.mjs';

const cells = (changes = {}) => Object.values({ no:'1', priority:'A', kind:'예약·공구', name:'가상 상점', store:'https://m.smartstore.naver.com/fake-shop',
  products:'문구', fit:'예약 판매', evidence:'https://example.com/a', label:'네이버 톡톡', inquiry:'https://example.com/talk', checked:'확인됨',
  pitch:'일괄 발송', contact:'미접촉', on:'2026-12-24', ...changes });
const line = changes => cells(changes).join('\t');
const header = '번호\t우선순위\t유형\t스토어명\t스토어 URL\t주요 상품\t맞는 이유\t확인 근거 URL\t공개 문의 경로(종류)\t문의 페이지 URL\t확인 상태\t제안 포인트\t접촉 상태\t확인일';

test('quoted cells keep line breaks, tabs and quotes', () => {
  assert.deepEqual(parseCells('a\t"b\nc"\t"say ""hi"""\r\nd\t"x\ty"\t'), [['a', 'b\nc', 'say "hi"'], ['d', 'x\ty', '']]);
  assert.deepEqual(parseCells('"인용" 뒤 글\t"닫히지 않음\n다음\t값'), [['"인용" 뒤 글', '"닫히지 않음'], ['다음', '값']], 'unescaped quotes are content');
  assert.deepEqual(parseCells('\n\t\t\n'), []);
});

test('a sheet row maps to the RPC payload', () => {
  const [row] = readSheet(`${header}\n${line({ evidence:'"https://example.com/a\nhttps://example.com/b"', inquiry:'미확인', fit:'"안내 ""예약"" 문구"' })}`);
  assert.equal(row.error, undefined);
  assert.deepEqual(row.data, { name:'가상 상점', kind:'preorder', priority:'A', stage:'candidate', store_url:'https://m.smartstore.naver.com/fake-shop',
    products:'문구', fit_reason:'안내 "예약" 문구', evidence_urls:['https://example.com/a', 'https://example.com/b'], inquiry_label:'네이버 톡톡',
    inquiry_url:'', pitch:'일괄 발송', verified:true, verified_on:'2026-12-24' });
  assert.equal(readSheet(line({ store:'미확인', evidence:'미확인' }))[0].data.store_url, '');
  assert.deepEqual(readSheet(line({ evidence:'미확인' }))[0].data.evidence_urls, []);
  assert.equal(readSheet(line({ contact:'첫 발송' }))[0].data.stage, 'first_shipment');
  assert.equal(readSheet(line({ checked:'확인 필요' }))[0].data.verified, false);
  assert.equal(readSheet(line({ on:'2026. 1. 5' }))[0].data.verified_on, '2026-01-05');
  assert.equal(readSheet(line({ on:'' }))[0].data.verified_on, null);
  for (const [kind, code] of [['구독·정기','subscription'], ['펀딩','funding'], ['해외 병행','overseas'], ['기타','other']]) {
    assert.equal(readSheet(line({ kind }))[0].data.kind, code);
  }
});

test('unreadable rows are reported instead of guessed', () => {
  for (const change of [{ name:'' }, { priority:'D' }, { kind:'모름' }, { checked:'아마도' }, { contact:'통화함' }, { on:'2026-02-30' }, { on:'어제' },
    { store:'javascript:alert(1)' }, { inquiry:'ftp://example.com' }, { evidence:'https://example.com notaurl' }]) {
    assert.ok(readSheet(line(change))[0].error, JSON.stringify(change));
  }
  assert.match(readSheet('1\tA\t펀딩')[0].error, /14개/);
  assert.match(readSheet(line() + '\t남는 값')[0].error, /14개/);
});

test('only web addresses are linkable', () => {
  for (const url of ['https://example.com', 'http://sub.example.com:8080/a?b=c#d', 'https://example.com/한글']) assert.equal(urlOk(url), true, url);
  for (const url of ['', 'javascript:alert(1)', 'data:text/html,x', '//example.com', 'https://a@example.com', 'https://example.com/"x', ' https://example.com']) {
    assert.equal(urlOk(url), false, url);
  }
});

test('contact summaries use Korean dates and leave out refusals and paused stores', () => {
  const item = { name:'가', status:'active', stage:'candidate', priority:'B', opt_out:false, next_on:'2026-12-24' };
  assert.equal(inGroup(item, 'due', '2026-12-24'), true);
  assert.equal(inGroup(item, 'due', '2026-12-25'), true);
  assert.equal(inGroup(item, 'due', '2026-12-23'), false);
  assert.equal(inGroup({ ...item, next_on:null }, 'due', '2026-12-24'), false);
  assert.equal(inGroup(item, 'fresh', '2026-12-24'), true);
  assert.equal(inGroup({ ...item, stage:'reply' }, 'reply', '2026-12-24'), true);
  for (const change of [{ opt_out:true }, { status:'hold' }, { status:'excluded' }]) {
    for (const group of ['due', 'fresh']) assert.equal(inGroup({ ...item, ...change }, group, '2026-12-24'), false);
    assert.equal(inGroup({ ...item, ...change, stage:'reply' }, 'reply', '2026-12-24'), false);
  }
  const rows = [{ ...item, name:'나중', next_on:'2027-01-02' }, { ...item, name:'미정', next_on:null, priority:'A' }, { ...item, name:'지남', next_on:'2026-12-01' },
    { ...item, name:'거부', next_on:'2026-11-01', opt_out:true }];
  assert.deepEqual(sortSellers(rows, '2026-12-24').map(row => row.name), ['지남', '나중', '미정', '거부']);
  assert.equal(matches({ ...item, products:'가상 Pen', kind:'funding', verified:true }, { search:'pen', kind:'funding', verified:'yes' }), true);
  assert.equal(matches({ ...item, kind:'funding', verified:true }, { verified:'no' }), false);
});
