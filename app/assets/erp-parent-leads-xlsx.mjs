// 발굴 명단을 엑셀(.xlsx) 한 장으로 만든다. 값과 권한은 erp_sales_parent_leads가 준 그대로 쓴다.
import { regionOf, REPRESENTATIVE_STATUS } from './erp-parent-leads.mjs';
import { rosterFacts, phoneParts } from './erp-parent-quick.mjs';
import { obligation } from './parent-capacity-cost.mjs';
import { dutyRate } from './parent-capacity-core.mjs';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACK = 'http://schemas.openxmlformats.org/package/2006';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const xml = value => String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' })[c]);
const column = index => (index >= 26 ? column(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + index % 26);

const STATUS = { active:'협의 진행', hold:'보류', closed:'종료' };
const PHONE_STATUS = { unknown:'미확인', public:'공개자료', review:'재확인 필요', confirmed:'직접 확인' };
const PHONE_KIND = { unknown:'미확인', main:'대표전화', site:'사업장', department:'부서', direct:'직통', fax:'팩스' };
function state(lead) {
  if (lead.linked) return lead.linked.existing ? '기존 모회사' : '후보 · ' + (lead.place === 'fulfilled' ? '고용 충족' : STATUS[lead.linked.status]);
  return lead.place === 'fulfilled' ? '고용 충족' : lead.place === 'excluded' ? '제외' : '새로 볼 곳';
}
// [칸 이름, 너비, 값, 숫자 모양(1: 정수, 2: 소수 둘째 자리)]. 0과 모름(빈칸)을 구분한다.
const COLUMNS = [
  ['순위', 6, l => l.grade > 0 ? l.grade : null, 1], ['회사명', 34, l => l.name], ['대표자명', 18, l => l.representative_name], ['대표자확인', 13, l => REPRESENTATIVE_STATUS[l.representative_status]], ['전화번호', 18, l => l.phone], ['지역', 9, l => l.region], ['시군구', 10, l => l.city],
  ['업종', 17, l => l.industry], ['세부업종', 17, l => l.industry_detail], ['구분', 15, l => l.public_body ? '공공·학교·병원' : '기업'],
  ['직원수', 9, l => l.employee_count, 1], ['인원기준', 11, l => l.employee_basis && (l.employee_basis === 'pension' ? '국민연금' : '상시근로자')],
  ['의무인원', 9, l => l.duty_count, 1], ['장애인근로자', 12, l => l.disabled_count, 1], ['부족인원', 9, l => l.shortage, 1],
  ['고용률(%)', 9, l => l.rate, 2], ['연속공표', 9, l => l.repeat_years, 1], ['부담금납부액', 16, l => l.levy_paid, 1],
  ['부담금추정(연)', 16, l => l.estimate || null, 1], ['상태', 16, state], ['정리 메모', 30, l => l.disposition_note],
  ['재확인일', 12, l => l.recheck_on], ['주소', 40, l => l.address], ['출처', 60, l => l.source],
  ['공표일', 14, l => l.publication_date], ['고용기준', 14, l => l.employment_basis_period],
  ['전화번호확인', 14, l => PHONE_STATUS[l.phone_status]], ['전화번호구분', 14, l => PHONE_KIND[l.phone_kind]],
  ['전화확인일', 14, l => l.phone_checked_on], ['전화출처', 42, l => l.phone_source],
  ['신규영업대상', 15, l => l.call_eligible == null ? '' : l.call_eligible ? '대상' : '제외'], ['발신제외사유', 24, l => l.call_block_reason]
];

export async function leadsXlsx(leads, JSZip) {
  const cell = (value, ref, style) => value == null || value === '' ? ''
    : typeof value === 'number' ? `<c r="${ref}" s="${style}"><v>${value}</v></c>`
      // 글자는 inlineStr로만 넣어 '='로 시작해도 수식이 되지 않는다.
      : `<c r="${ref}" t="inlineStr"${style === 3 ? ' s="3"' : ''}><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  const rows = [`<row r="1">${COLUMNS.map(([label], i) => cell(label, column(i) + 1, 3)).join('')}</row>`,
    ...leads.map((lead, n) => `<row r="${n + 2}">${COLUMNS.map(([, , value, style = 0], i) => cell(value(lead), column(i) + (n + 2), style)).join('')}</row>`)];
  const range = `A1:${column(COLUMNS.length - 1)}${leads.length + 1}`;
  const zip = new JSZip();
  const add = (name, markup) => zip.file(name, HEAD + markup);
  add('[Content_Types].xml', `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
  add('_rels/.rels', `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add('xl/workbook.xml', `<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets><sheet name="기업 명단" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'기업 명단'!$A$1:$${column(COLUMNS.length - 1)}$${leads.length + 1}</definedName></definedNames></workbook>`);
  add('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  add('xl/styles.xml', `<styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/></font></fonts>${BLACK_WHITE}<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf borderId="1" applyBorder="1"/><xf numFmtId="3" applyNumberFormat="1" borderId="1" applyBorder="1"/><xf numFmtId="4" applyNumberFormat="1" borderId="1" applyBorder="1"/><xf fontId="1" applyFont="1" borderId="1" applyBorder="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  add('xl/worksheets/sheet1.xml', `<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>${COLUMNS.map(([, width], i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData><autoFilter ref="${range}"/></worksheet>`);
  return zip.generateAsync({ type:'uint8array', compression:'DEFLATE' });
}

// 경남에서 가까운 지역부터(대략의 거리 순).
const NEAR = ['경남','부산','대구','울산','경북','전북','전남광주','전남','광주','대전','세종','충북','충남','경기','서울','인천','강원','제주'];
const BLACK_WHITE = `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border/><border>${['left','right','top','bottom'].map(side => `<${side} style="thin"><color rgb="FF000000"/></${side}>`).join('')}</border></borders>`;
const regionOrder = region => NEAR.includes(region) ? NEAR.indexOf(region) : NEAR.length;
const padMonth = n => String(n).padStart(2, '0');

// 새 서버의 날짜를 사용하고, 배포 전 서버에서는 고용노동부 공표 표식만 읽는다.
// 단순한 공개자료 전화번호 조사는 고용 명단 공표로 보지 않는다.
function employmentFacts(lead) {
  const match = lead?.source?.match(/고용노동부\s+(\d{4})\.(\d{1,2})\.(\d{1,2})\s+공표(?:\((\d{4})\.(\d{1,2})\s*기준\))?/);
  const published = lead && Object.hasOwn(lead, 'publication_date') ? (lead.publication_date || '') : (match ? `${match[1]}-${padMonth(match[2])}-${padMonth(match[3])}` : '');
  const period = lead && Object.hasOwn(lead, 'employment_basis_period') ? (lead.employment_basis_period || '') : (match?.[4] ? `${match[4]}-${padMonth(match[5])}` : '');
  const notice = Boolean(published || period || match || lead?.repeat_years);
  const paid = lead?.levy_paid > 0;
  const periodLabel = period.endsWith('-AVG') ? `${period.slice(0,4)}년 평균` : period.replace('-', '.');
  const label = [notice && ('공표' + (published ? ' ' + published.slice(2).replaceAll('-', '.') : '')),
    notice && ('기준 ' + (periodLabel || '미확인')), paid && '과거 납부', paid && '귀속 미확인'].filter(Boolean).join('\n');
  return { published, period, notice, paid, basis:label || (lead ? '자료 미확인' : '후보 명단') };
}

const DNC = /연락\s*금지|수신\s*거부|재연락\s*금지|전화\s*거부/;
const BLOCKS = new Set(['공공','기존','보류','종료','제외','충족','연락 금지','거절','후보 등록']);

// 발굴 명단과 후보 원장을 한 줄에 한 회사로 합친다. 어느 쪽도 빼지 않는다.
export function salesRows(leads, companies, today, mailed) {
  const rate = dutyRate(today.slice(0, 7));
  const byId = new Map(companies.map(item => [item.id, item]));
  const linked = new Set(leads.map(lead => lead.linked?.id));
  const row = (lead, item) => {
    const roster = rosterFacts(item?.memo || '');
    const address = lead?.address || (roster.address === '미기재' ? '' : roster.address);
    const staff = lead?.employee_count ?? item?.employee_count ?? null;
    // 공공은 의무고용률이 달라 공표된 값이 없으면 셈하지 않는다.
    const need = lead?.duty_count ?? (staff == null || lead?.public_body ? null : obligation(staff, 0, 0, rate).before);
    const { published, period, notice, paid, basis } = employmentFacts(lead);
    const known = lead?.shortage != null, needKnown = lead?.duty_count != null;
    const phone = item?.phone || lead?.phone || '';
    const leadPhone = phone === lead?.phone;
    const phoneStatus = leadPhone && lead?.phone_status || 'unknown';
    const phoneKind = leadPhone && lead?.phone_kind || 'unknown';
    const parts = phoneParts(phone, phoneKind);
    const phonePrinted = phoneKind === 'fax' ? '' : parts.filter(part => part.tel).map(part => part.text).join('\n');
    const contactBlocked = DNC.test([lead?.disposition_note, lead?.call_block_reason, item?.status_note, item?.next_action].filter(Boolean).join(' '));
    const status = item?.status || lead?.linked?.status;
    const note = [lead?.public_body && '공공', (lead?.linked?.existing || item?.status_note?.startsWith('기존 모회사')) && '기존',
      status === 'hold' && '보류', status === 'closed' && '종료', lead?.place === 'excluded' && '제외',
      (lead?.place === 'fulfilled' || item?.employment_status === 'fulfilled' || (known && lead.shortage === 0)) && '충족',
      lead?.linked && !lead.linked.existing && !['hold','closed'].includes(status) && lead.place !== 'fulfilled' && '후보 등록',
      contactBlocked && '연락 금지', item?.calls?.last?.result === 'refused' && '거절', item && mailed(item) && '우편',
      lead?.representative_status === 'review' && '대표자 재확인', (phoneStatus === 'review' || (phone && !phonePrinted && !parts.some(part => part.kind === 'fax'))) && '번호 재확인',
      (phoneKind === 'fax' || parts.some(part => part.kind === 'fax')) && '팩스번호'].filter(Boolean);
    const callEligible = Boolean(lead && lead.call_eligible !== false && !note.some(word => BLOCKS.has(word)));
    if (lead?.call_eligible === false && lead.call_block_reason && !note.some(word => BLOCKS.has(word))) note.push(lead.call_block_reason);
    return { region:lead?.region || (address ? regionOf(address) : '미확인'), name:lead?.name || item.name, person:lead?.representative_name || roster.name, phone,
      levy:paid ? Math.round(lead.levy_paid / 10000) : lead?.estimate > 0 ? Math.round(lead.estimate / 10000) : null, paid, need, known,
      needKnown, short:known ? lead.shortage : null, note, callEligible, notice, basis, published, period, phoneStatus, phoneKind, phonePrinted,
      leadPhone:lead?.phone || '', leadPhoneStatus:lead?.phone_status, leadPhoneKind:lead?.phone_kind, phoneCheckedOn:lead?.phone_checked_on, phoneSource:lead?.phone_source,
      representativeStatus:lead?.representative_status, callBlockReason:lead?.call_block_reason, staff, city:lead?.city || '', industry:lead?.industry || '', address, source:lead ? lead.source : '모회사 후보' };
  };
  return [...leads.map(lead => row(lead, byId.get(lead.linked?.id))), ...companies.filter(item => !linked.has(item.id)).map(item => row(null, item))]
    .sort((a, b) => regionOrder(a.region) - regionOrder(b.region) || a.name.localeCompare(b.name, 'ko'));
}
// 첫 탭: 지금 연락할 경남 회사만.
export const callRows = rows => rows.filter(r => r.region === '경남' && r.callEligible && (r.notice || r.paid || r.short > 0));

// 칸 모양 번호는 아래 cellXfs 순서와 같다.
const S = { title:1, hint:2, head:3, text:4, name:5, money:6, count:7, sure:8, about:9, aboutMoney:10, small:11 };
const PRINT = {
  번호:[4, (r, i) => [i + 1, S.text]], 지역:[7, r => [r.region, S.text]], 회사명:[19, r => [r.name, S.name]], 대표자명:[9, r => [r.person, S.text]],
  전화번호:[14.5, r => [r.phonePrinted, S.text]], '의무\n인원':[6.5, r => [r.need, r.needKnown ? S.count : S.about]],
  '미고용\n인원':[6.5, r => [r.short, S.sure]], '자료구분\n·기준':[13, r => [r.basis, S.text]], 비고:[9, r => [r.note.join('\n'), S.text]]
};
const { 지역:_region, ...CALL } = PRINT;
const EVERY = { ...PRINT, '부담금\n(만원)':[10, r => [r.levy, r.paid ? S.money : S.aboutMoney]],
  직원수:[8, r => [r.staff, S.money]], 시군구:[10, r => [r.city, S.text]], 업종:[16, r => [r.industry, S.text]], 주소:[48, r => [r.address, S.small]], 자료:[60, r => [r.source, S.small]],
  공표일:[14, r => [r.published, S.small]], 고용기준:[14, r => [r.period, S.small]], 대표자확인:[14, r => [REPRESENTATIVE_STATUS[r.representativeStatus], S.small]],
  전화번호원문:[22, r => [r.phone, S.small]], 발굴전화번호:[22, r => [r.leadPhone, S.small]], 발굴번호확인:[14, r => [PHONE_STATUS[r.leadPhoneStatus], S.small]],
  발굴번호구분:[14, r => [PHONE_KIND[r.leadPhoneKind], S.small]], 발굴번호확인일:[14, r => [r.phoneCheckedOn, S.small]], 발굴번호출처:[42, r => [r.phoneSource, S.small]],
  발신제외사유:[24, r => [r.callBlockReason, S.small]] };

// 인쇄용 영업 명단. A4 세로, 큰 글씨, 쪽마다 제목 줄. '전국 전체'는 비고까지만 인쇄하고 나머지는 화면에서 본다.
export async function salesXlsx(rows, JSZip) {
  const call = callRows(rows);
  const sheets = [
    { name:'영업 명단', title:'태장 모회사 영업 명단', columns:CALL, rows:call, print:Object.keys(CALL).length,
      hint:`경남 신규 영업 ${call.length}곳 · 가나다순 · 후보 등록·보류·충족 등 제외\n'약'은 의무인원 추정, 빈칸은 미확인. 현재 고용은 전화로 확인. 내부용.` },
    { name:'전국 전체', title:'태장 모회사 영업 명단 (전국 전체)', columns:EVERY, rows, print:Object.keys(PRINT).length, filter:true,
      hint:`전체 ${rows.length}곳 · 가까운 지역부터 · 제목의 ▼로 선택 · 비고 확인\n'약'은 의무인원 추정, 빈칸은 미확인. 주소·원자료는 오른쪽. 내부용.` }
  ];
  const cell = (ref, [value, style]) => value == null || value === '' ? `<c r="${ref}" s="${style}"/>`
    : typeof value === 'number' ? `<c r="${ref}" s="${style}"><v>${value}</v></c>`
      : `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  const line = (n, height, cells) => `<row r="${n}" ht="${height}" customHeight="1">${cells.map((value, i) => cell(column(i) + n, value)).join('')}</row>`;
  const zip = new JSZip();
  const add = (name, markup) => zip.file(name, HEAD + markup);
  const names = [];
  sheets.forEach((sheet, k) => {
    const columns = Object.entries(sheet.columns), end = sheet.rows.length + 3, wide = column(columns.length - 1), print = column(sheet.print - 1);
    const body = [line(1, 30, [[sheet.title, S.title]]), line(2, 44, [[sheet.hint, S.hint]]), line(3, 40, columns.map(([label]) => [label, S.head])),
      ...sheet.rows.map((r, i) => line(i + 4, Math.max(48, Math.min(96, 18 * Math.max(r.basis.split('\n').length + 1, r.note.length + 1, r.phonePrinted.split('\n').length + 1))), columns.map(([, [, value]]) => value(r, i))))];
    if (sheet.filter) names.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${k}" hidden="1">'${sheet.name}'!$A$3:$${wide}$${end}</definedName>`);
    names.push(`<definedName name="_xlnm.Print_Area" localSheetId="${k}">'${sheet.name}'!$A$1:$${print}$${end}</definedName>`,
      `<definedName name="_xlnm.Print_Titles" localSheetId="${k}">'${sheet.name}'!$3:$3</definedName>`);
    add(`xl/worksheets/sheet${k + 1}.xml`, `<worksheet xmlns="${NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns.map(([, [width]], i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')}</cols><sheetData>${body.join('')}</sheetData>${sheet.filter ? `<autoFilter ref="A3:${wide}${end}"/>` : ''}<mergeCells count="2"><mergeCell ref="A1:${print}1"/><mergeCell ref="A2:${print}2"/></mergeCells><printOptions horizontalCentered="1"/><pageMargins left="0.25" right="0.25" top="0.4" bottom="0.5" header="0.2" footer="0.25"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0" blackAndWhite="1"/><headerFooter><oddFooter>&amp;C&amp;P / &amp;N</oddFooter></headerFooter></worksheet>`);
  });
  const part = (name, type) => `<Override PartName="${name}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;
  add('[Content_Types].xml', `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${part('/xl/workbook.xml', 'sheet.main')}${part('/xl/styles.xml', 'styles')}${sheets.map((_, k) => part(`/xl/worksheets/sheet${k + 1}.xml`, 'worksheet')).join('')}</Types>`);
  add('_rels/.rels', `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add('xl/workbook.xml', `<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheets.map((sheet, k) => `<sheet name="${sheet.name}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('')}</sheets><definedNames>${names.join('')}</definedNames></workbook>`);
  add('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${PACK}/relationships">${sheets.map((_, k) => `<Relationship Id="rId${k + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${k + 1}.xml"/>`).join('')}<Relationship Id="rId9" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  const font = (size, bold) => `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><name val="맑은 고딕"/></font>`;
  const xf = (fontId, fmt = 0, h = 'center', fill = 0, border = 1) => `<xf numFmtId="${fmt}" fontId="${fontId}" fillId="${fill}" borderId="${border}" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${h}" vertical="center" wrapText="1"/></xf>`;
  const xfs = ['<xf/>', xf(1, 0, 'center', 0, 0), xf(2, 0, 'left', 0, 0), xf(3), xf(0), xf(3, 0, 'left'), xf(0, 3, 'right'), xf(0, 164), xf(3, 164), xf(0, 165), xf(0, 166, 'right'), xf(2, 0, 'left')];
  add('xl/styles.xml', `<styleSheet xmlns="${NS}"><numFmts count="3"><numFmt numFmtId="164" formatCode="0&quot;명&quot;"/><numFmt numFmtId="165" formatCode="&quot;약 &quot;0&quot;명&quot;"/><numFmt numFmtId="166" formatCode="&quot;약 &quot;#,##0"/></numFmts><fonts count="4">${font(14)}${font(20, true)}${font(11)}${font(14, true)}</fonts>${BLACK_WHITE}<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  return zip.generateAsync({ type:'uint8array', compression:'DEFLATE' });
}
