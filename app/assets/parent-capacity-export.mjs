// 대표 보고서와 엑셀은 동일한 주식 수와 거래 기준을 사용한다. 출력은 계획을 변경하지 않는다.
import {PAR} from './parent-capacity-core.mjs';

const esc = v => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const num = n => n.toLocaleString('ko-KR');
const pct = ratio => (ratio * 100).toFixed(3) + '%';
const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);

function allocation(vm) {
  const {main, record, settings, state, month} = vm, {plan} = main;
  const before = record || {rows: main.now, issued: main.issued};
  const old = before.issued, total = plan.total, price = Number(settings.issuePrice) || PAR;
  const rows = plan.rows.map(r => {
    const held = before.rows.find(h => h.id === r.id)?.shares ?? 0;
    const delta = r.planned - held, kind = !r.parent ? '개인·기타' : held ? '기존사' : '후보';
    return {name: r.name, kind, need: r.parent ? r.need || 0 : null, held, planned: r.planned,
      delta, paid: Math.max(0, delta) * price};
  }).filter(r => r.held || r.planned || r.need).sort((a, b) => Number(a.need === null) - Number(b.need === null));
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  if (!plan.feasible || vm.broken || vm.duplicates?.length || old <= 0 || total < old || price <= 0 ||
      !valid(total * PAR) || !valid(price) || !valid(sum(rows, 'paid')) ||
      rows.some(r => !valid(r.held) || !valid(r.planned) || !valid(r.need ?? 0)) ||
      sum(rows, 'held') !== old || sum(rows, 'planned') !== total) throw Error('주식 수와 배정 조건을 확인하세요.');
  const issue = total - old, transfer = rows.some(r => r.delta < 0);
  const status = record && !vm.pending ? '확정' : '미확정';
  const title = month.slice(0, 4) + '년 ' + Number(month.slice(5)) + '월　' + (issue ? '유상증자 전후 주주별 배분안' : '주주별 지분 배분안');
  const credit = main.credit + main.hires * main.perHire;
  const summary = '산정 ' + num(credit) + '명　·　배정 목표 ' + num(main.demand) + '명　·　액면가 ' + num(PAR) + '원　·　' +
    (transfer ? '거래 단가 ' : '신주 발행가 ') + num(price) + '원';
  const notes = vm.warnings.map(w => w.text);
  for (const c of main.contracts) notes.push(c.name + ' 계약 상한 ' + c.cap + '명 → ' + c.need + '명 변경 협의 필요');
  const taker = state.holders.find(r => !r.parent && r.id === state.common.taker);
  if (transfer) notes.push('양수 금액은 구주 대금 포함 추정치입니다. 구주 대금은 양도인에게 지급하며 거래 가격은 별도 협의가 필요합니다.');
  else if (taker && issue) notes.push('잔여 주식 인수자　' + taker.name);
  const candidates = rows.filter(r => r.kind === '후보');
  if (candidates.length && !record) notes.push('참여 가정　' + candidates.map(r => r.name + ' ' + r.need + '명').join(' · '));
  const columns = ['주주', '목표', '기존 주식', '기존 지분', '계획 주식', '계획 지분', transfer ? '증감 주식' : '신주', transfer ? '매입액 추정' : '추가 납입액'];
  if (issue) columns.splice(3, 3, '증자 전', '증자 후 주식', '증자 후');
  return {title, status, summary, columns, old, total, issue, transfer, price, rows, notes, paid: sum(rows, 'paid')};
}

export function executiveReport(vm) {
  const {title, status, summary, columns, old, total, issue, price, rows, notes, paid} = allocation(vm);
  const line = (name, need, held, planned, amount) => '<tr>' +
    [name, need == null ? '–' : num(need), num(held), pct(held / old), num(planned), pct(planned / total), num(planned - held), num(amount)]
      .map(v => '<td>' + v + '</td>').join('') + '</tr>';
  const groups = [['기존사', '#295880'], ['후보', '#ad5406'], ['개인·기타', '#007961']];
  const bar = (label, key, count) => {
    const values = groups.map(([kind, color]) => [kind, color, sum(rows.filter(r => r.kind === kind), key) / count]);
    return '<div class="line"><strong>' + label + '</strong><div class="bar">' +
      values.map(([, color, v]) => '<i style="background:' + color + ';width:' + v * 100 + '%"></i>').join('') +
      '</div>' + values.map(([kind, color, v]) => '<span style="color:' + color + '">' + kind + ' ' + pct(v) + '</span>').join('') + '</div>';
  };
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><title>${esc(title)}</title>
  <link rel="stylesheet" href="/app/assets/taejang-ui.css"><style>
    @page{size:A4 portrait;margin:12mm}
    *{box-sizing:border-box;print-color-adjust:exact;-webkit-print-color-adjust:exact}
    body{margin:0;background:#edf2f3;font:10pt/1.55 "Taejang UI","Malgun Gothic","Noto Sans CJK KR",sans-serif;color:#18334a;font-variant-numeric:tabular-nums}
    section{margin:12px auto;width:210mm;padding:12mm;background:white}
    header,footer,.stats,.line{display:flex;justify-content:space-between;align-items:center}
    header{border-top:3pt solid #18334a;padding-top:3mm;font-weight:bold}
    h1{font-size:19pt;margin:7mm 0 1mm}h2{font-size:12pt;margin:7mm 0 2mm}small{font-size:9pt;font-weight:normal}
    .stats,aside{background:#edf5f6;padding:4mm;margin-top:5mm;break-inside:avoid}
    .stats strong{display:block;font-size:14pt}b,td:nth-child(6){color:#00725c;font-weight:bold}
    table{border-collapse:collapse;width:100%;font-size:9.5pt}
    tr,.chart{break-inside:avoid}th,td{text-align:right;border-bottom:1px solid #d4e2e5;padding:2.4mm 1.2mm;white-space:nowrap}
    th{background:#18334a;color:white}td:first-child,th:first-child{text-align:left;white-space:normal;overflow-wrap:anywhere}
    td:last-child{font-weight:bold}tfoot{display:table-row-group;background:#dff4ed;font-weight:bold}
    .bar{display:flex;width:38%;height:4mm}.line{margin-top:2mm;font-size:9pt}.line span{min-width:17%;text-align:right}
    aside{line-height:1.9;overflow-wrap:anywhere}footer{margin-top:6mm;border-top:1px solid #b3c7ca;padding-top:3mm;font-size:9pt}
    @media print{body{background:white}section{margin:0;padding:0;width:auto}}
  </style><body><section>
    <header>농업회사법인 태장 주식회사<b>${status}　/　내부 검토용</b></header>
    <h1>${esc(title)}</h1>${esc(summary)}
    <div class="stats"><div>기존 자본금<strong>${num(old * PAR)}원</strong></div>
    <div>회사 유입액 (신주)<strong><b>${num(issue * price)}원</b></strong></div><div>계획 자본금<strong>${num(total * PAR)}원</strong></div></div>
    <h2>주주별 배분 내역　<small>단위　명 · 주 · 원</small></h2>
    <table><thead><tr>${columns.map(c => '<th>' + c + '</th>').join('')}</tr></thead>
    <tbody>${rows.map(r => line(esc(r.name.replace(/^주식회사\s*|\s*주식회사$/g, '') || r.name) +
      (r.kind === '후보' ? ' <small>후보</small>' : ''), r.need, r.held, r.planned, r.paid)).join('')}</tbody>
    <tfoot>${line('합계', sum(rows, 'need'), old, total, paid)}</tfoot></table>
    <div class="chart"><h2>주주 구성 변화</h2>${bar('기존', 'held', old)}${bar('계획', 'planned', total)}</div>
    ${notes.length ? '<aside><b>배분 조건과 협의 사항</b><br>' + notes.map(esc).join('<br>') + '</aside>' : ''}
    <footer>태장 ERP　/　주주·지분 관리<span>${esc(vm.saveState)}</span></footer>
  </section></body></html>`;
}

// 내장 JSZip만 사용한다. 회사명 등 외부 텍스트는 항상 문자열 셀로 저장한다.
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const text = (ref, value, style = 0) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${esc(value).replace(/_x([a-fA-F0-9]{4})_/g, '_x005F_x$1_')}</t></is></c>`;
const cell = (ref, value, style = 2, formula) => `<c r="${ref}" s="${style}">${formula ? '<f>' + formula + '</f>' : ''}<v>${value}</v></c>`;
const styles = `<styleSheet xmlns="${ns}">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="0.000%"/></numFmts>
  <fonts count="3">${['19334A','FFFFFF','00634F'].map((color, i) => '<font>' + (i ? '<b/>' : '') + '<sz val="11"/><color rgb="FF' + color + '"/><name val="맑은 고딕"/></font>').join('')}</fonts>
  <fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
    ${['193C53','E3F5EF'].map(color => '<fill><patternFill patternType="solid"><fgColor rgb="FF' + color + '"/></patternFill></fill>').join('')}</fills>
  <borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="7">${[0,0,3,164,0,3,164].map((fmt, i) => {
    const font = i === 1 ? 1 : i >= 4 ? 2 : 0;
    return `<xf numFmtId="${fmt}" fontId="${font}" fillId="${font ? font + 1 : 0}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" horizontal="${i === 1 ? 'center' : fmt ? 'right' : 'left'}" wrapText="${fmt ? 0 : 1}"/></xf>`;
  }).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

export async function workbook(vm) {
  const {title, status, summary, columns, old, total, issue, price, rows, notes, paid} = allocation(vm);
  const letters = 'ABCDEFGH', sheet = [], merges = [];
  const add = (content, height = 26) => sheet.push(`<row r="${sheet.length + 1}" ht="${height}" customHeight="1">${content}</row>`);
  const caption = (v, style = 0) => {
    const i = sheet.length + 1;
    merges.push('A' + i + ':H' + i);
    add(text('A' + i, v, style), Math.ceil(v.length / 52) * 19 + 10);
  };
  caption('태장 주식회사　/　' + title + '　·　' + status + '　·　내부 검토용', 1);
  caption(summary + '　·　' + (vm.saveState || '주식 수와 단가 기준'));
  const end = rows.length + 5;
  add(text('A3', '1주당 단가 (원)', 4) + cell('B3', price, 5) + text('C3', '액면가 (원)', 4) + cell('D3', PAR, 5) +
    text('E3', '회사 유입액 (원)', 4) + cell('F3', issue * price, 5, 'G' + end + '*B3') +
    text('G3', '자본금 (원)', 4) + cell('H3', total * PAR, 5, 'E' + end + '*D3'));
  add(columns.map((c, i) => text(letters[i] + '4', c, 1)).join(''));
  rows.forEach((r, j) => {
    const i = j + 5, name = r.name + (r.kind === '후보' ? ' (후보)' : '');
    add(text('A' + i, name) + (r.need === null ? '' : cell('B' + i, r.need)) +
      cell('C' + i, r.held) + cell('D' + i, r.held / old, 3, `IFERROR(C${i}/C$${end},0)`) +
      cell('E' + i, r.planned) + cell('F' + i, r.planned / total, 3, `IFERROR(E${i}/E$${end},0)`) +
      cell('G' + i, r.delta, 2, `E${i}-C${i}`) + cell('H' + i, r.paid, 2, `MAX(G${i},0)*$B$3`),
      Math.ceil(name.length / 15) * 19 + 9);
  });
  add(text('A' + end, '합계', 4) + [sum(rows, 'need'), old, 1, total, 1, issue, paid].map((v, i) => {
    const col = letters[i + 1];
    return cell(col + end, v, 'DF'.includes(col) ? 6 : 5, `SUM(${col}5:${col}${end - 1})`);
  }).join(''));
  caption('단위　명 · 주 · 원　/　지분율과 주식 증감, 매입 금액은 주식 수로 계산합니다. 인원과 협의 사항은 내보낸 시점 기준입니다.');
  notes.forEach(v => caption(v));
  const zipModule = globalThis.JSZip ? null : await import('./vendor/jszip-3.10.1.min.js');
  const Zip = globalThis.JSZip || zipModule.default, zip = new Zip();
  const file = (path, xml) => zip.file(path, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + xml);
  const book = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${book}sheet.main+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${book}styles+xml"/>
    <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${book}worksheet+xml"/></Types>`);
  const relationships = items => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    items.map(([type, target], i) => `<Relationship Id="rId${i+1}" Type="${rel}/${type}" Target="${target}"/>`).join('') + '</Relationships>';
  file('_rels/.rels', relationships([['officeDocument', 'xl/workbook.xml']]));
  file('xl/_rels/workbook.xml.rels', relationships([['worksheet','worksheets/sheet1.xml'], ['styles','styles.xml']]));
  file('xl/workbook.xml', `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="주주별 배분" sheetId="1" r:id="rId1"/></sheets>
    <definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'주주별 배분'!$1:$4</definedName></definedNames>
    <calcPr calcMode="auto" fullCalcOnLoad="1"/></workbook>`);
  file('xl/styles.xml', styles);
  file('xl/worksheets/sheet1.xml', `<worksheet xmlns="${ns}">
    <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    <sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
    <cols>${[34,14,15,15,19,18,15,21].map((w,i) => `<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>
    <sheetData>${sheet.join('')}</sheetData>
    <mergeCells count="${merges.length}">${merges.map(m => '<mergeCell ref="' + m + '"/>').join('')}</mergeCells>
    <printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.45" bottom="0.45" header="0.2" footer="0.2"/>
    <pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="${rows.length > 12 ? 0 : 1}"/>
  </worksheet>`);
  return zip.generateAsync({type:'uint8array', compression:'DEFLATE'});
}
