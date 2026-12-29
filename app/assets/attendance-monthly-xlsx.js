// Packaging adapted from TaejangPayrollLedgerXlsx. General attendance is independent of payroll/HR exports.
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;if(root)root.TaejangAttendanceMonthlyXlsx=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const encoder=new TextEncoder();
  function xml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function columnName(index) {
    let number = index + 1;
    let name = '';
    while (number > 0) {
      const remainder = (number - 1) % 26;
      name = String.fromCharCode(65 + remainder) + name;
      number = Math.floor((number - 1) / 26);
    }
    return name;
  }

  function cellXml(value, ref, style = 0) {
    if (value === null || value === undefined || value === '') {
      return `<c r="${ref}" s="${style}"/>`;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
    }
    return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  }

  const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="3"><font><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="15"/><name val="맑은 고딕"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font></fonts>
  <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2F6B57"/><bgColor indexed="64"/></patternFill></fill></fills>
  <borders count="2"><border/><border><left style="thin"><color rgb="FFD9E1DD"/></left><right style="thin"><color rgb="FFD9E1DD"/></right><top style="thin"><color rgb="FFD9E1DD"/></top><bottom style="thin"><color rgb="FFD9E1DD"/></bottom></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFill="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function push16(target, value) {
    target.push(value & 255, (value >>> 8) & 255);
  }

  function push32(target, value) {
    target.push(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255);
  }

  function storedZip(files) {
    const output = [];
    const central = [];
    files.forEach((file) => {
      const name = encoder.encode(file.name);
      const data = encoder.encode(file.content);
      const crc = crc32(data);
      const offset = output.length;
      push32(output, 0x04034b50); push16(output, 20); push16(output, 0x0800); push16(output, 0);
      push16(output, 0); push16(output, 0); push32(output, crc); push32(output, data.length); push32(output, data.length);
      push16(output, name.length); push16(output, 0); output.push(...name); for (const byte of data) output.push(byte);

      push32(central, 0x02014b50); push16(central, 20); push16(central, 20); push16(central, 0x0800); push16(central, 0);
      push16(central, 0); push16(central, 0); push32(central, crc); push32(central, data.length); push32(central, data.length);
      push16(central, name.length); push16(central, 0); push16(central, 0); push16(central, 0); push16(central, 0);
      push32(central, 0); push32(central, offset); central.push(...name);
    });
    const centralOffset = output.length;
    output.push(...central);
    push32(output, 0x06054b50); push16(output, 0); push16(output, 0); push16(output, files.length); push16(output, files.length);
    push32(output, central.length); push32(output, centralOffset); push16(output, 0);
    return new Uint8Array(output);
  }

  function buildTableWorkbookXlsx(sheets, options = {}) {
    const styles = options.styles || STYLES_XML;
    if (options.cover) sheets=[options.cover,...(options.settings?[options.settings]:[]),...sheets];
    const files = [
      { name: '_rels/.rels', content: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/styles.xml', content: styles },
    ];
    const overrides=[], relationships=[], names=[];
    sheets.forEach((sheet,index)=>{
      const id=index+1, last=columnName(sheet.headers.length-1);
      names.push('<sheet name="'+xml(sheet.name)+'" sheetId="'+id+'" r:id="rId'+id+'"/>');
      overrides.push('<Override PartName="/xl/worksheets/sheet'+id+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
      relationships.push('<Relationship Id="rId'+id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet'+id+'.xml"/>');
      if (sheet.layout) {
        const {height,style,formula,freeze=2,mergedRows=[1,2],footer=[],singlePage=false}=sheet.layout;
        const data=[...sheet.layout.top,sheet.headers,...sheet.rows,...footer];
        const head=sheet.layout.top.length+1;
        const rows=data.map((values,i)=>{
          const n=i+1;
          const cells=Array.from(values,(v,c)=>{
            const ref=columnName(c)+n, format=style(i,c);
            // Formula text is supplied only by the layout, never by imported cell values.
            const f=formula(i,c,columnName);
            if (!f) return cellXml(v,ref,format);
            return '<c r="'+ref+'" s="'+format+'"'+(v==null||typeof v==='string'?' t="str"':'')+'><f>'+xml(f)+'</f><v>'+xml(v)+'</v></c>';
          });
          return '<row r="'+n+'" ht="'+height(i)+'" customHeight="1">'+cells.join('')+'</row>';
        });
        const cols=sheet.widths.map((w,c)=>'<col min="'+(c+1)+'" max="'+(c+1)+'" width="'+w+'" customWidth="1"/>');
        const pane=freeze?'<pane xSplit="'+freeze+'" ySplit="'+head+'" topLeftCell="'+columnName(freeze)+(head+1)+'" activePane="bottomRight" state="frozen"/>':'';
        const merges=mergedRows.map(n=>'<mergeCell ref="A'+n+':'+last+n+'"/>');
        files.push({name:'xl/worksheets/sheet'+id+'.xml',content:
          '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'+
          (singlePage?'<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>':'')+
          '<sheetViews><sheetView workbookViewId="0"'+(singlePage?' showGridLines="0"':'')+'>'+pane+'</sheetView></sheetViews><sheetFormatPr defaultRowHeight="16.5"/>'+
          '<cols>'+cols.join('')+'</cols><sheetData>'+rows.join('')+'</sheetData>'+
          (merges.length?'<mergeCells count="'+merges.length+'">'+merges.join('')+'</mergeCells>':'')+
          (singlePage?'<printOptions horizontalCentered="1"/><pageMargins left="0.55" right="0.55" top="0.7" bottom="0.6" header="0.25" footer="0.25"/>':
            '<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/>')+
          '<pageSetup orientation="portrait" paperSize="9"'+(singlePage?' fitToWidth="1" fitToHeight="1"':'')+'/></worksheet>'});
        return;
      }
      const rows=[
        '<row r="1" ht="26" customHeight="1">'+cellXml(sheet.title,'A1',1)+'</row>',
        '<row r="2">'+cellXml(sheet.note,'A2',4)+'</row>',
        '<row r="3" ht="38" customHeight="1">'+sheet.headers.map((v,c)=>cellXml(v,columnName(c)+'3',2)).join('')+'</row>',
        ...sheet.rows.map((row,r)=>'<row r="'+(r+4)+'" ht="42" customHeight="1">'+row.map((v,c)=>cellXml(v,columnName(c)+(r+4))).join('')+'</row>')
      ];
      files.push({name:'xl/worksheets/sheet'+id+'.xml',content:'<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane xSplit="2" ySplit="3" topLeftCell="C4" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>'+sheet.headers.map((v,c)=>'<col min="'+(c+1)+'" max="'+(c+1)+'" width="'+(sheet.widths?.[c] || 24)+'" customWidth="1"/>').join('')+'</cols><sheetData>'+rows.join('')+'</sheetData><autoFilter ref="A3:'+last+Math.max(3,sheet.rows.length+3)+'"/><mergeCells count="2"><mergeCell ref="A1:'+last+'1"/><mergeCell ref="A2:'+last+'2"/></mergeCells></worksheet>'});
    });
    relationships.push('<Relationship Id="rId'+(sheets.length+1)+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>');
    files.push(
      {name:'[Content_Types].xml',content:'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+overrides.join('')+'</Types>'},
      {name:'xl/workbook.xml',content:'<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+names.join('')+'</sheets>'+(options.styles?'<calcPr calcMode="auto" fullCalcOnLoad="1"/>':'')+'</workbook>'},
      {name:'xl/_rels/workbook.xml.rels',content:'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+relationships.join('')+'</Relationships>'}
    );
    return storedZip(files);
  }


  // Published amounts are immutable snapshots. No formulas, embedded source records or roster sheet.
  function buildPayslipWorkbookXlsx(month, publication) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !Number.isSafeInteger(publication?.revision) ||
        publication.revision < 1 || !Array.isArray(publication.slips) || !publication.slips.length) {
      throw Error('확정된 급여월과 명세서 교부 대상을 확인해 주세요.');
    }
    const [year,period] = month.split('-').map(Number);
    const payday = month+'-'+new Date(Date.UTC(year,period,0)).getUTCDate();
    const seen = new Set();
    const clean = value => String(value ?? '').replace(/[\u0000-\u001f\ufffe\uffff]/g,' ').trim();
    const balanced = (items,total) => Array.isArray(items) && Number.isSafeInteger(total) &&
      items.every(item => clean(item?.label) && Number.isSafeInteger(item.amount)) &&
      items.reduce((sum,item) => sum+item.amount,0) === total;
    const sheets = publication.slips.map((slip,index) => {
      const name = clean(slip?.name), id = clean(slip?.employee_id), basis = clean(slip?.basis);
      if (!id || seen.has(id) || !name || !basis ||
          !balanced(slip.earnings,slip.gross) || !balanced(slip.deductions,slip.deduction) ||
          !Number.isSafeInteger(slip.net) || slip.net < 0 || slip.net !== slip.gross-slip.deduction) {
        throw Error('직원 '+(index+1)+'번째 명세서의 직원 정보와 지급·공제 합계를 확인해 주세요.');
      }
      seen.add(id);
      const count = Math.max(5,slip.earnings.length,slip.deductions.length);
      const rows = Array.from({length:count},(_,i) => {
        const pay = slip.earnings[i], cost = slip.deductions[i];
        return [clean(pay?.label),pay?.amount,clean(cost?.label),cost?.amount];
      });
      const total = 6+count;
      const top = [
        ['농업회사법인 태장 주식회사     ·     지급일  '+payday],
        [year+'년 '+period+'월 급여명세서'],
        ['성명',name,'사번',id],
        ['입사일',clean(slip.hired_on),'퇴사일',clean(slip.departed_on) || '—'],
        ['실지급액 (원)',slip.net,'발행 버전','v'+publication.revision]
      ];
      return {
        name:String(index+1).padStart(2,'0')+' '+Array.from(name.replace(/[\\/:*?\[\]']/g,'_')).slice(0,12).join(''),
        headers:['지급 항목','금액 (원)','공제 항목','금액 (원)'], widths:[20,22,20,22], rows,
        layout:{
          singlePage:true,freeze:0,top,mergedRows:[1,2,total+2,total+3],
          footer:[['지급 합계',slip.gross,'공제 합계',slip.deduction],['산출 근거'],[basis]],
          formula:()=>null,
          height:i => i===1?54:i===4?42:i===total+2?Math.max(78,Math.ceil(basis.length/32)*18+20):30,
          style:(i,c) => {
            if (i===0 || i===total+2) return 0;
            if (i===1) return 1;
            if (i===5 || i===total+1) return 2;
            if (i===4 || i===total) return c%2===0?5:i===4 && c===3?3:6;
            if (i<4) return c%2===0?5:3;
            return c%2===0?3:4;
          }
        }
      };
    });
    const total = key=>publication.slips.reduce((n,s)=>n+s[key],0);
    sheets.unshift({
      name:'명세서목록',headers:['사번','성명','지급합계','공제합계','실지급액','교부확인'],
      widths:[15,14,16,15,16,18],
      rows:publication.slips.map(s=>[clean(s.employee_id),clean(s.name),s.gross,s.deduction,s.net,
        publication.issued?.[s.employee_id]?'교부 완료':'']),
      layout:{singlePage:true,freeze:0,top:[[year+'년 '+period+'월 급여명세서 · 교부 대상'],
        ['지급일 '+payday+'   /   농업회사법인 태장 주식회사   /   확정 v'+publication.revision+'   /   담당자 보관용']],
        footer:[['합계',publication.slips.length+'명',total('gross'),total('deduction'),total('net'),'']],
        height:i=>i===0?46:26,formula:()=>null,
        style:(i,c)=>i===0?1:i===1?0:i===2?2:i===publication.slips.length+3?(c>=2&&c<=4?6:5):(c>=2&&c<=4?4:3)}
    });
    return buildTableWorkbookXlsx(sheets,{styles:SLIP_STYLES});
  }

  // Shared appearance across all individual A4 sheets.
  const SLIP_STYLES = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
    <fonts count="4">${[[11,'253648'],[21,'14334E'],[11,'FFFFFF'],[12,'164C51']].map(([size,color],i)=>
      '<font>'+(i?'<b/>':'')+'<sz val="'+size+'"/><color rgb="FF'+color+'"/><name val="맑은 고딕"/></font>').join('')}</fonts>
    <fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FF204964"/></patternFill></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FFE4F2F1"/></patternFill></fill></fills>
    <borders count="2"><border/><border><bottom style="thin"><color rgb="FFD4E1E6"/></bottom></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="7">${[[0,0,'left'],[1,0,'center'],[2,2,'center'],[0,0,'center'],[0,0,'right'],[3,3,'center'],[3,3,'right']]
      .map(([font,fill,align])=>'<xf xfId="0" fontId="'+font+'" fillId="'+fill+'" borderId="1" numFmtId="'+(align==='right'?3:0)+
        '" applyAlignment="1" applyFill="1" applyBorder="1" applyFont="1" applyNumberFormat="1"><alignment horizontal="'+align+
        '" vertical="center" '+(align==='right'?'indent="1" shrinkToFit="1"':align==='left'?'wrapText="1" indent="1"':'shrinkToFit="1"')+'/></xf>').join('')}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`;

  return Object.freeze({buildTableWorkbookXlsx,buildPayslipWorkbookXlsx});
});
