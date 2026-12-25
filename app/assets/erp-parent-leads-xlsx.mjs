// 발굴 명단을 엑셀(.xlsx) 한 장으로 만든다. 값과 권한은 erp_sales_parent_leads가 준 그대로 쓴다.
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
  ['순위', 6, l => l.grade > 0 ? l.grade : null, 1], ['회사명', 34, l => l.name], ['지역', 9, l => l.region], ['시군구', 10, l => l.city],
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
