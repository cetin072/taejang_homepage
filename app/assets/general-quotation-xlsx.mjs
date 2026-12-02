import {escapeDocumentText, quotationSections, totalTaxLabel} from './general-quotation-document.mjs';

const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACK='http://schemas.openxmlformats.org/package/2006';
const COLUMN_WIDTHS=[6,21,15,8,10,13,16,11];
const FONTS=[
  [12,'172921'],[27,'172921',true],[15,'172921',true],[11,'475E54'],
  [13,'172921',true],[11,'284A3C',true],[17,'244637',true]
];
const TONES={
  text:{}, title:{font:1,bottom:'heading'}, date:{font:3,align:'right',bottom:'heading'},
  subject:{font:2}, party:{font:3,top:'rule'}, name:{font:4},
  header:{font:5,fill:2,top:'table',bottom:'table'}, headerCenter:{font:5,fill:2,align:'center',top:'table',bottom:'table'},
  headerMoney:{font:5,fill:2,align:'right',top:'table',bottom:'table'},
  headerMemo:{font:5,fill:2,indent:1,top:'table',bottom:'table'},
  item:{bottom:'line'}, memo:{indent:1,bottom:'line'},
  center:{align:'center',bottom:'line'}, quantity:{align:'right',number:true,bottom:'line'},
  itemMoney:{format:3,align:'right',bottom:'line'},
  summaryLabel:{font:3}, money:{format:3,align:'right'}, grandLabel:{font:5,fill:2,top:'grand'},
  grand:{font:6,fill:2,format:164,align:'right',top:'grand'}, tax:{font:3,fill:2}, note:{font:5,top:'rule'}
};
const RULES={heading:['medium','2F5A49'],rule:['thin','D1DED7'],table:['thin','BACDC3'],
  line:['thin','DCE5E0'],grand:['thin','98B3A6']};
const col=index=>String.fromCharCode(66+index);
const xml=value=>escapeDocumentText(String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,''));
const out=markup=>'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+markup;
const displayUnits=line=>Array.from(line).reduce((sum,ch)=>sum+(ch.charCodeAt(0)>127?2:1),0);

function quotationRows(quote) {
  const cell=(value,tone='text',span=1,formula)=>({value,tone,span,formula});
  const sections=quotationSections(quote);
  const pair=(left,right,tone='text')=>[cell(left,tone,4),cell(right,tone,4)];
  const detail=entry=>entry?entry.join('  '):'';
  const rows=[
    {cells:[cell('견적서','title',5),cell('견적일  '+quote.date,'date',3)],minimum:48},
    ...(quote.subject?[{cells:[cell(quote.subject,'subject',8)],minimum:40}]:[]),
    {cells:pair('수신','공급자','party')},
    {cells:pair(quote.customer+' 귀하',quote.supplier,'name')},
    ...Array.from({length:Math.max(sections.recipient.length,sections.supplier.length)},(_,i)=>({
      cells:pair(detail(sections.recipient[i]),detail(sections.supplier[i]))
    })),
    {cells:[],minimum:17}
  ];
  const header=rows.length+2;
  const firstItem=header+1;
  rows.push({cells:[
    cell('번호','headerCenter'),cell('품명 · 규격','header',2),cell('단위','headerCenter'),
    cell('수량','headerMoney'),cell('단가 (원)','headerMoney'),cell('금액 (원)','headerMoney'),cell('비고','headerMemo')
  ],minimum:25});
  quote.items.forEach((item,index)=>{
    const row=firstItem+index;
    rows.push({cells:[cell(index+1,'center'),cell([item.name,item.spec].filter(Boolean),'item',2),cell(item.unit,'center'),
      cell(item.quantity,'quantity'),cell(item.unitPrice,'itemMoney'),
      cell(item.amount,'itemMoney',1,'ROUND(ROUND(F'+row+'*1000,0)*G'+row+'/1000,0)'),cell(item.memo,'memo')
    ],minimum:32});
  });
  rows.push({cells:[],minimum:34});
  const subtotal=rows.length+2;
  const discount=subtotal+1;
  const supply=subtotal+2;
  const vat=subtotal+3;
  const net='(H'+subtotal+'-ABS(H'+discount+'))';
  const notes=sections.notes.flatMap(([label,value])=>[cell(label,'note',5),cell(value,'text',5)]);
  const summary=(label,value,formula)=>[cell(label,'summaryLabel'),cell(value,'money',2,formula)];
  rows.push(
    {cells:[notes[0]??cell('', 'text',5),...summary('품목 합계',quote.subtotal,'SUM(H'+firstItem+':H'+(subtotal-2)+')')]},
    {cells:[cell('', 'text',5),...summary('할인·절사',-quote.discount)],hidden:!quote.discount},
    {cells:[notes[1]??cell('', 'text',5),...summary('공급가액',quote.supply,quote.taxMode==='included'?'ROUND('+net+'/1.1,0)':net)]},
    {cells:[notes[2]??cell('', 'text',5),...summary('부가세',quote.vat,quote.taxMode==='included'?net+'-H'+supply:quote.taxMode==='separate'?'ROUND(H'+supply+'/10,0)':'0')]},
    {cells:[notes[3]??cell('', 'text',5),cell('합계금액','grandLabel'),cell(quote.total,'grand',2,'SUM(H'+supply+':H'+vat+')')],minimum:27},
    {cells:[cell('', 'text',5),cell(totalTaxLabel(quote.taxMode),'tax',3)]}
  );
  return {rows,header};
}

function styleCatalog() {
  const borders=['<border/>'];
  const formats=[];
  const borderIds=new Map();
  const formatIds=new Map();
  function styleId(tone){
    if(formatIds.has(tone))return formatIds.get(tone);
    const {font=0,fill=0,align='left',format=0,number=false,indent=0,top='',bottom=''}=TONES[tone];
    const key=top+':'+bottom;
    if(!borderIds.has(key)){
      const edge=(side,rule)=>{
        if(!rule)return '<'+side+'/>';
        const [weight,color]=RULES[rule];
        return `<${side} style="${weight}"><color rgb="FF${color}"/></${side}>`;
      };
      borderIds.set(key,borders.length);
      borders.push('<border><left/><right/>'+edge('top',top)+edge('bottom',bottom)+'</border>');
    }
    const wrapping=format||number?'shrinkToFit="1"':'wrapText="1"';
    formatIds.set(tone,formats.length);
    formats.push(`<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${borderIds.get(key)}" xfId="0" applyNumberFormat="1" applyFill="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${align}" vertical="center" indent="${indent}" ${wrapping}/></xf>`);
    return formatIds.get(tone);
  }
  styleId('text');
  function serialize(){
    const fonts=FONTS.map(([size,color,bold])=>`<font>${bold?'<b/>':''}<sz val="${size}"/><color rgb="FF${color}"/><name val="맑은 고딕"/></font>`).join('');
    return out(`<styleSheet xmlns="${NS}">
<numFmts count="1"><numFmt numFmtId="164" formatCode='#,##0"원"'/></numFmts>
<fonts count="${FONTS.length}">${fonts}</fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFEBF2EE"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="${borders.length}">${borders.join('')}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${formats.length}">${formats.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`);
  }
  return {styleId,serialize};
}

function richItemText(values){
  return values.map((value,index)=>{
    const size=index?11:12;
    const color=index?'475E54':'172921';
    return `<r><rPr><rFont val="맑은 고딕"/>${index?'':'<b/>'}<color rgb="FF${color}"/><sz val="${size}"/></rPr><t xml:space="preserve">${xml((index?'\n':'')+value)}</t></r>`;
  }).join('');
}

export async function quotationXlsx(quote, JSZip) {
  const zip=new JSZip();
  const merges=[];
  const styles=styleCatalog();
  const {rows:layout,header}=quotationRows(quote);
  const lastRow=layout.length+1;
  const rows=layout.map(({cells,minimum=20,hidden},index)=>{
    const rowNumber=index+2;
    let column=0, contentHeight=0;
    const markup=cells.map(({value,tone,span,formula})=>{
      const ref=col(column)+rowNumber;
      const width=COLUMN_WIDTHS.slice(column,column+span).reduce((sum,size)=>sum+size,0);
      const display=Array.isArray(value)?value.join('\n'):value;
      if(typeof display==='string'){
        const [fontSize]=FONTS[TONES[tone].font??0];
        const available=Math.max(4,(width-2-2*(TONES[tone].indent??0))*10/fontSize);
        const lines=display.split('\n').reduce((total,line)=>total+Math.max(1,Math.ceil(displayUnits(line)/available)),0);
        contentHeight=Math.max(contentHeight,lines*(fontSize+4)+5);
      }
      if(span>1)merges.push(ref+':'+col(column+span-1)+rowNumber);
      const style=styles.styleId(tone);
      const content=Array.from({length:span},(_,i)=>{
        const prefix=`<c r="${col(column+i)+rowNumber}" s="${style}"`;
        if(i)return prefix+'/>';
        if(formula)return `${prefix}><f>${formula}</f><v>${value}</v></c>`;
        if(typeof value==='number')return `${prefix}><v>${value}</v></c>`;
        const text=Array.isArray(value)?richItemText(value):`<t xml:space="preserve">${xml(value)}</t>`;
        return `${prefix} t="inlineStr"><is>${text}</is></c>`;
      }).join('');
      column+=span;
      return content;
    }).join('');
    const height=Math.min(400,Math.max(minimum,contentHeight));
    return `<row r="${rowNumber}" ht="${height}" customHeight="1"${hidden?' hidden="1"':''}>${markup}</row>`;
  });
  const sheet=out(`<worksheet xmlns="${NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    <sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>
    <cols><col min="1" max="1" width="2.5703125" customWidth="1"/>${COLUMN_WIDTHS.map((width,i)=>`<col min="${i+2}" max="${i+2}" width="${width}" customWidth="1"/>`).join('')}</cols>
    <sheetData><row r="1" ht="6.75" customHeight="1"><c r="A1"/></row>${rows.join('')}</sheetData>
    <mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join('')}</mergeCells>
    <pageMargins left="0.47" right="0.47" top="0.51" bottom="0.51" header="0" footer="0"/>
    <pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>
  </worksheet>`);
  zip.file('[Content_Types].xml',out(`<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`));
  zip.file('_rels/.rels',out(`<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`));
  zip.file('xl/workbook.xml',out(`<workbook xmlns="${NS}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets><sheet name="견적서" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">'견적서'!$A$1:$I$${lastRow}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">'견적서'!$${header}:$${header}</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`));
  zip.file('xl/_rels/workbook.xml.rels',out(`<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`));
  zip.file('xl/styles.xml',styles.serialize());
  zip.file('xl/worksheets/sheet1.xml',sheet);
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
}
