// 구글 시트에서 복사한 14열을 읽는다. 중복과 최종 검사는 baro_seller_import RPC가 책임진다.
export const KINDS = Object.freeze({ subscription:'구독·정기', preorder:'예약·공구', funding:'펀딩', overseas:'해외 병행', other:'기타' });
export const STAGES = Object.freeze({ candidate:'후보', checked:'확인', contact:'접촉', reply:'답장', quote:'견적', first_shipment:'첫 발송', regular:'단골' });
const COLUMNS = 14;

export const urlOk = value => value.length <= 2000
  && /^https?:\/\/([^\s/?#@\\:<>".]+\.)+[^\s/?#@\\:<>".]+(:[0-9]{1,5})?([/?#][^\s<>"\\]*)?$/i.test(value);

// 따옴표로 감싼 셀은 줄바꿈과 탭을 포함할 수 있다. 닫는 따옴표가 셀 끝이 아니면 따옴표도 내용이다.
export function parseCells(text) {
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const rows = [];
  let row = [], at = 0;
  while (at < source.length) {
    let value = null;
    if (source[at] === '"') {
      const quoted = /"((?:[^"]|"")*)"(?=\t|\n|$)/y;
      quoted.lastIndex = at;
      const match = quoted.exec(source);
      if (match) { value = match[1].replaceAll('""', '"'); at = quoted.lastIndex; }
    }
    if (value === null) {
      const length = source.slice(at).search(/[\t\n]/);
      value = length < 0 ? source.slice(at) : source.slice(at, at + length);
      at += value.length;
    }
    row.push(value.trim());
    if (source[at++] === '\t') {
      if (at < source.length) continue;
      row.push('');
    }
    rows.push(row);
    row = [];
  }
  return rows.filter(cells => cells.some(Boolean));
}

const plain = value => value.replace(/[\s·・ㆍ/]/g, '');
const codeOf = (labels, value) => Object.keys(labels).find(key => plain(labels[key]) === plain(value));
const known = value => !/^미확인/.test(value) && value;

function day(value) {
  if (!known(value)) return null;
  const match = value.match(/^(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})\.?$/);
  const text = match && [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
  const time = Date.parse(text);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text) ? text : undefined;
}

function readRow(cells) {
  if (cells.length < COLUMNS || cells.slice(COLUMNS).some(Boolean)) {
    return { error:`열이 ${COLUMNS}개여야 합니다. 번호부터 확인일까지 복사했는지 확인해 주세요.` };
  }
  const [, priority, kind, name, store, products, fit, evidence, label, inquiry, checked, pitch, contact, checkedOn] = cells;
  const data = { name, kind:codeOf(KINDS, kind), priority:priority.toUpperCase(),
    stage:['','미접촉'].includes(plain(contact)) ? 'candidate' : codeOf(STAGES, contact),
    store_url:known(store) || '', products, fit_reason:fit, evidence_urls:evidence.split(/\s+/).filter(known),
    inquiry_label:label, inquiry_url:known(inquiry) || '', pitch, verified:plain(checked) === '확인됨', verified_on:day(checkedOn) };
  const error = !name ? '스토어명이 비어 있습니다.'
    : !['A','B','C'].includes(data.priority) ? '우선순위는 A, B, C 중 하나여야 합니다.'
    : !data.kind ? '유형을 알 수 없습니다: ' + (kind || '빈칸')
    : !data.stage ? '접촉 상태를 알 수 없습니다: ' + contact
    : !['','확인됨','확인필요'].includes(plain(checked)) ? '확인 상태를 알 수 없습니다: ' + checked
    : data.verified_on === undefined ? '확인일을 읽을 수 없습니다: ' + checkedOn
    : ![data.store_url, data.inquiry_url, ...data.evidence_urls].every(value => !value || urlOk(value)) ? 'http 또는 https 주소만 넣을 수 있습니다.' : '';
  return error ? { error } : { data };
}

export function readSheet(text) {
  const rows = parseCells(text);
  if (rows[0]?.[0] === '번호') rows.shift();
  return rows.map((cells, index) => ({ number:cells[0] || String(index + 1), name:cells[3] || '(이름 없음)', ...readRow(cells) }));
}
