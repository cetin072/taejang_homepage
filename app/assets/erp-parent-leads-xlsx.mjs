// 발굴 명단을 엑셀(.xlsx) 한 장으로 만든다. 값과 권한은 erp_sales_parent_leads가 준 그대로 쓴다.
import { regionOf, REPRESENTATIVE_STATUS } from './erp-parent-leads.mjs';
import { rosterFacts } from './erp-parent-quick.mjs';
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
  ['재확인일', 12, l => l.recheck_on], ['주소', 40, l => l.address], ['출처', 60, l => l.source]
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
  add('xl/styles.xml', `<styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE5E0"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="4" applyNumberFormat="1"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  add('xl/worksheets/sheet1.xml', `<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>${COLUMNS.map(([, width], i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData><autoFilter ref="${range}"/></worksheet>`);
  return zip.generateAsync({ type:'uint8array', compression:'DEFLATE' });
}

// 경남에서 가까운 지역부터(대략의 거리 순).
const NEAR = ['경남','부산','대구','울산','경북','전북','전남광주','전남','광주','대전','세종','충북','충남','경기','서울','인천','강원','제주'];
// shortcut: 납부액만 아는 곳의 미고용은 2025년 부담기초액으로 나눈 어림값이다. 귀속연도가 있는 자료를 받으면 그 해 기준으로 바꾼다.
const LEVY_YEAR = 1258000 * 12;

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
    const paid = lead?.levy_paid > 0, known = lead?.shortage != null;
    return { region:lead?.region || regionOf(address), name:lead?.name || item.name, person:lead?.representative_name || roster.name, phone:item?.phone || lead?.phone || '',
      levy:paid ? Math.round(lead.levy_paid / 10000) : lead?.estimate > 0 ? Math.round(lead.estimate / 10000) : null, paid, need, known,
      short:known ? lead.shortage : paid && need ? Math.min(Math.max(Math.round(lead.levy_paid / LEVY_YEAR), 1), need) : null,
      note:[lead?.public_body && '공공', (lead?.linked?.existing || item?.status_note?.startsWith('기존 모회사')) && '기존',
        item?.status === 'hold' && '보류', item?.status === 'closed' && '종료', lead?.place === 'excluded' && '제외',
        (lead?.place === 'fulfilled' || item?.employment_status === 'fulfilled') && '충족', item && mailed(item) && '우편', lead?.representative_status === 'review' && '대표자 재확인'].filter(Boolean),
      staff, city:lead?.city || '', industry:lead?.industry || '', address, source:lead ? lead.source : '모회사 후보' };
  };
  return [...leads.map(lead => row(lead, byId.get(lead.linked?.id))), ...companies.filter(item => !linked.has(item.id)).map(item => row(null, item))]
    .sort((a, b) => NEAR.indexOf(a.region) - NEAR.indexOf(b.region) || (b.levy || 0) - (a.levy || 0) || (b.staff || 0) - (a.staff || 0) || a.name.localeCompare(b.name, 'ko'));
}
// 첫 탭: 지금 연락할 경남 회사만.
export const callRows = rows => rows.filter(r => r.region === '경남' && r.levy != null && !r.note.some(word => ['공공','기존','종료','제외','충족'].includes(word)));

// 칸 모양 번호는 아래 cellXfs 순서와 같다.
const S = { title:1, hint:2, head:3, text:4, name:5, money:6, count:7, sure:8, about:9, aboutMoney:10, small:11 };
const PRINT = {
  번호:[5, (r, i) => [i + 1, S.text]], 지역:[8, r => [r.region, S.text]], 대표자:[9, r => [r.person, S.text]], 전화번호:[14.5, r => [r.phone, S.text]],
  '의무\n인원':[6, r => [r.need, S.count]], '미고용\n인원':[8, r => [r.short, r.known ? S.sure : S.about]]
};
const CALL = { 번호:PRINT.번호, 회사명:[21, r => [r.name + (r.note.includes('보류') ? ' (보류)' : ''), S.name]], 대표자:PRINT.대표자, 전화번호:PRINT.전화번호,
  '낸 부담금\n(만원)':[10.5, r => r.paid ? [r.levy, S.money] : ['기록 없음', S.text]], '의무\n인원':PRINT['의무\n인원'], '미고용\n인원':PRINT['미고용\n인원'] };
const EVERY = { 번호:PRINT.번호, 지역:PRINT.지역, 회사명:[20, r => [r.name, S.name]], 대표자:PRINT.대표자, 전화번호:PRINT.전화번호,
  '부담금\n(만원)':[10, r => [r.levy, r.paid ? S.money : S.aboutMoney]], '의무\n인원':PRINT['의무\n인원'], '미고용\n인원':PRINT['미고용\n인원'], 비고:[7, r => [r.note.join(' '), S.text]],
  직원수:[8, r => [r.staff, S.money]], 시군구:[10, r => [r.city, S.text]], 업종:[16, r => [r.industry, S.text]], 주소:[48, r => [r.address, S.small]], 자료:[30, r => [r.source, S.small]] };

// 인쇄용 영업 명단. A4 세로, 큰 글씨, 쪽마다 제목 줄. '전국 전체'는 비고까지만 인쇄하고 나머지는 화면에서 본다.
export async function salesXlsx(rows, JSZip) {
  const call = callRows(rows);
  const sheets = [
    { name:'영업 명단', title:'태장 모회사 영업 명단', columns:CALL, rows:call, print:7,
      hint:`경남 · 공공·종료·제외 빼고 ${call.length}곳 · 낸 금액 큰 순\n'약'은 낸 금액으로 어림한 인원이라 확인이 필요합니다. 내부 자료입니다.` },
    { name:'전국 전체', title:'태장 모회사 영업 명단 (전국 전체)', columns:EVERY, rows, print:9, filter:true,
      hint:`전체 ${rows.length}곳 · 경남에서 가까운 지역부터 · 제목의 ▼ 단추로 골라 보세요\n'약'은 어림값, 빈칸은 모르는 값입니다. 비고의 우편은 1차 우편 보냄입니다. 내부 자료입니다.` }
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
    const body = [line(1, 30, [[sheet.title, S.title]]), line(2, 38, [[sheet.hint, S.hint]]), line(3, 40, columns.map(([label]) => [label, S.head])),
      ...sheet.rows.map((r, i) => line(i + 4, 36, columns.map(([, [, value]]) => value(r, i))))];
    if (sheet.filter) names.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${k}" hidden="1">'${sheet.name}'!$A$3:$${wide}$${end}</definedName>`);
    names.push(`<definedName name="_xlnm.Print_Area" localSheetId="${k}">'${sheet.name}'!$A$1:$${print}$${end}</definedName>`,
      `<definedName name="_xlnm.Print_Titles" localSheetId="${k}">'${sheet.name}'!$3:$3</definedName>`);
    add(`xl/worksheets/sheet${k + 1}.xml`, `<worksheet xmlns="${NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns.map(([, [width]], i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')}</cols><sheetData>${body.join('')}</sheetData>${sheet.filter ? `<autoFilter ref="A3:${wide}${end}"/>` : ''}<mergeCells count="2"><mergeCell ref="A1:${print}1"/><mergeCell ref="A2:${print}2"/></mergeCells><printOptions horizontalCentered="1"/><pageMargins left="0.25" right="0.25" top="0.4" bottom="0.5" header="0.2" footer="0.25"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;C&amp;P / &amp;N</oddFooter></headerFooter></worksheet>`);
  });
  const part = (name, type) => `<Override PartName="${name}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml"/>`;
  add('[Content_Types].xml', `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${part('/xl/workbook.xml', 'sheet.main')}${part('/xl/styles.xml', 'styles')}${sheets.map((_, k) => part(`/xl/worksheets/sheet${k + 1}.xml`, 'worksheet')).join('')}</Types>`);
  add('_rels/.rels', `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add('xl/workbook.xml', `<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${sheets.map((sheet, k) => `<sheet name="${sheet.name}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('')}</sheets><definedNames>${names.join('')}</definedNames></workbook>`);
  add('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${PACK}/relationships">${sheets.map((_, k) => `<Relationship Id="rId${k + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${k + 1}.xml"/>`).join('')}<Relationship Id="rId9" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  const font = (size, bold) => `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><name val="맑은 고딕"/></font>`;
  const xf = (fontId, fmt = 0, h = 'center', fill = 0, border = 1) => `<xf numFmtId="${fmt}" fontId="${fontId}" fillId="${fill}" borderId="${border}" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${h}" vertical="center" wrapText="1"/></xf>`;
  const xfs = ['<xf/>', xf(1, 0, 'center', 0, 0), xf(2, 0, 'left', 0, 0), xf(3, 0, 'center', 2), xf(0), xf(3, 0, 'left'), xf(0, 3, 'right'), xf(0, 164), xf(3, 164), xf(0, 165), xf(0, 166, 'right'), xf(2, 0, 'left')];
  add('xl/styles.xml', `<styleSheet xmlns="${NS}"><numFmts count="3"><numFmt numFmtId="164" formatCode="0&quot;명&quot;"/><numFmt numFmtId="165" formatCode="&quot;약 &quot;0&quot;명&quot;"/><numFmt numFmtId="166" formatCode="&quot;약 &quot;#,##0"/></numFmts><fonts count="4">${font(14)}${font(20, true)}${font(11)}${font(14, true)}</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE3E8EF"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  return zip.generateAsync({ type:'uint8array', compression:'DEFLATE' });
}
