const header = '사업장명,국민연금가입자수,사업장주소,업종,명칭기반검토구분,자료생성년월,공개일,출처,원문URL';
const compact = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
const nameKey = value => compact(value || '').replace(/주식회사|\(주\)|유한회사|\(유\)|[^\p{L}\p{N}]/gu, '');

function candidates(text) {
  const results = [];
  let row = [], field = '', quoted = false, closed = false, hasHeader = false;
  const invalid = () => { throw new Error('CSV 형식 오류'); };
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',' || c === '\r' || c === '\n') {
      row.push(field.trim());
      field = '';
      closed = false;
      if (c === ',') continue;
      const cells = row;
      row = [];
      if (cells.length === 1 && !cells[0]) continue;
      if (cells.length !== 9) invalid();
      if (!hasHeader) {
        if (cells.join(',') !== header) invalid();
        hasHeader = true;
        continue;
      }
      const [name, raw, address, industry, , month, , source] = cells;
      if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) continue;
      const count = Number(raw.replaceAll(',', ''));
      if (!nameKey(name) || !Number.isSafeInteger(count) || count < 100) continue;
      if (!/^\d{4}-?(0[1-9]|1[0-2])$/.test(month)) invalid();
      results.push({ name, address, industry, count, month, source,
        search: compact([name, address, industry].join(' ')) + nameKey(name) });
    } else if (closed) invalid();
    else if (c === '"') {
      if (field) invalid();
      quoted = true;
    } else field += c;
  }
  if (quoted || !hasHeader) invalid();
  return results;
}

export function openDiscovery(items, onPick) {
  const known = new Set(items.map(item => nameKey(item.name)));
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', '국민연금 가입사업장 찾기');
  dialog.style.cssText = 'width:min(620px,94vw);max-height:90dvh;box-sizing:border-box;border:0;border-radius:16px;padding:16px;overflow:auto';
  const add = (parent, tag, text = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  };
  const button = (parent, label, action) => {
    const node = add(parent, 'button', label);
    node.type = 'button';
    node.style.cssText = 'min-height:44px;padding:8px 12px;cursor:pointer';
    node.onclick = action;
    return node;
  };
  const top = add(dialog, 'div');
  top.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px';
  add(top, 'strong', '국민연금 가입사업장 · 100인 이상');
  button(top, '닫기', () => dialog.close());
  add(dialog, 'p', 'UTF-8 검토용 CSV를 이 기기에서만 읽습니다. 선택해도 자동 저장되지 않습니다.');
  const file = add(dialog, 'input');
  file.type = 'file';
  file.accept = '.csv,text/csv';
  file.setAttribute('aria-label', '검토용 CSV 선택');
  file.style.maxWidth = '100%';
  add(dialog, 'p', '가입자 수는 실제 직원 수와 다를 수 있습니다. 본사·지점 여부와 실제 인원을 다시 확인하세요.');
  const query = add(dialog, 'input');
  query.type = 'search';
  query.placeholder = '사업장명, 지역, 업종 검색';
  query.setAttribute('aria-label', query.placeholder);
  query.style.cssText = 'width:100%;box-sizing:border-box;padding:10px;font-size:16px';
  query.disabled = true;
  const status = add(dialog, 'p');
  status.setAttribute('role', 'status');
  const list = add(dialog, 'div');
  list.style.cssText = 'max-height:42dvh;overflow:auto;overflow-wrap:anywhere';
  let rows = [];

  function render() {
    const terms = query.value.trim().split(/\s+/).map(compact);
    const matches = rows.filter(row => terms.every(term => row.search.includes(term)));
    status.textContent = '검색 결과 ' + matches.length.toLocaleString('ko-KR') + '곳';
    list.replaceChildren();
    list.scrollTop = 0;
    let offset = 0;
    function more() {
      for (const row of matches.slice(offset, offset + 40)) {
        const { name, address, industry, count, month, source } = row;
        const detail = [address || '주소 미상', industry || '업종 미상', month + ' 기준',
          '국민연금 가입자 ' + count.toLocaleString('ko-KR') + '명'].join(' · ');
        const entry = add(list, 'div');
        entry.style.cssText = 'padding:12px 0;border-top:1px solid #ddd;display:grid;gap:6px';
        add(entry, 'strong', name);
        add(entry, 'div', detail);
        if (known.has(nameKey(name))) add(entry, 'strong', 'CRM 등록됨');
        else button(entry, '선택', () => {
          if (!dialog.open) return;
          dialog.close();
          onPick({ name, info_source: (source || '국민연금 가입 사업장 내역') + ' (' + month + ')',
            memo: detail + '\n본사·지점 여부 및 실제 인원 재확인 필요' });
        });
      }
      offset += 40;
      if (offset < matches.length) {
        const next = button(list, '더 보기', () => { next.remove(); more(); });
      }
    }
    more();
  }
  query.oninput = render;
  file.onchange = async () => {
    const selected = file.files[0];
    rows = [];
    list.replaceChildren();
    query.value = '';
    query.disabled = true;
    status.textContent = selected ? '읽는 중…' : '';
    if (!selected) return;
    try {
      const buffer = await selected.arrayBuffer();
      if (!dialog.open || selected !== file.files[0]) return;
      rows = candidates(new TextDecoder('utf-8', { fatal:true }).decode(buffer));
      query.disabled = false;
      render();
    } catch {
      if (selected === file.files[0]) status.textContent = 'UTF-8 검토용 CSV의 열 이름과 형식을 확인하세요.';
    }
  };
  dialog.addEventListener('close', () => dialog.remove(), { once:true });
  document.body.append(dialog);
  dialog.showModal();
}
