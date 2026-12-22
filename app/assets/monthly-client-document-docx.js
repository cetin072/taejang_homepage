/* DOCX composition from the approved WordprocessingML tokens and package skeleton. */
(function (root, factory) {
  'use strict';
  const core = root.MonthlyClientDocumentCore || (typeof require === 'function' ? require('./monthly-client-document-core.js') : null);
  const api = factory(root, core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MonthlyClientDocumentDocx = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root, core) {
  'use strict';
  if (!core) throw new Error('MONTHLY_DOCUMENT_CORE_REQUIRED');
  const TEMPLATE_VERSION = 'client-template-2';
  const supportsTemplate = version => ['claude-template-1', TEMPLATE_VERSION, 'monthly-stages-1'].includes(version);

  function textXml(value, breaks) { return breaks ? core.esc(value).replace(/\r?\n/g, '</w:t><w:br/><w:t xml:space="preserve">') : core.esc(value); }

  function expandList(xml, token, items, breaks) {
    const tokenText = `{{${token}}}`;
    const escaped = tokenText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = xml.match(new RegExp(`<w:p\\b[^>]*>(?:(?!</w:p>)[\\s\\S])*?${escaped}[\\s\\S]*?</w:p>`));
    if (!match) throw new Error(`MISSING_LIST_TOKEN_${token}`);
    const paragraph = match[0];
    const result = items.map((item, index) => {
      let output = paragraph.replace(tokenText, textXml(item, breaks));
      if (token === 'LIST_C' && index === items.length - 1) output = output.replace('w:after="60"', 'w:after="180"');
      return output;
    }).join('');
    return xml.replace(paragraph, () => result);
  }

  function fill(xml, content, breaks = false) {
    if (xml.includes('{{LIST_C}}')) xml = expandList(xml, 'LIST_C', content.listC, breaks);
    if (xml.includes('{{LIST_R}}')) xml = expandList(xml, 'LIST_R', content.listR, breaks);
    return xml.replace(/\{\{(\w+)\}\}/g, (token, key) => {
      if (!Object.prototype.hasOwnProperty.call(content.simple, key)) throw new Error(`UNKNOWN_DOCX_TOKEN_${key}`);
      return textXml(content.simple[key], breaks);
    });
  }

  function stagePages(stage, plan) {
    if (!['three_step','notice_skipped','single_bundle'].includes(plan)) throw new Error('INVALID_STAGE_PLAN');
    if (stage === 'advance' && plan==='three_step') return ['C','Q'];
    if (stage === 'quote') return ['Q'];
    if (stage === 'report') return ['Rlast'];
    if (stage === 'notice' && plan === 'three_step') return ['C'];
    if (stage === 'result' || stage === 'closed') return plan === 'single_bundle' ? ['C','Q','Rlast'] : ['Q','Rlast'];
    throw new Error('현재 단계에서 발행할 문서가 없습니다.');
  }

  // The same paragraphs drive Word, in-browser print and the PDF renderer.
  function activityLetter(s, rows, {bundle, basis, section}) {
    const navy='193B64', ink='182535';
    function p(value, size=11.5, opts={}) {
      const {bold=false,color=ink,align='left',after=110,line=size*1.65,rule=false,indent=0}=opts;
      const hanging=/^[1-6]\. /.test(value)?265:0;
      const border=rule?'<w:pBdr><w:bottom w:val="single" w:sz="10" w:space="4" w:color="193B64"/></w:pBdr>':'';
      const props=border+'<w:spacing w:before="0" w:after="'+after+'" w:line="'+Math.round(line*20)+'" w:lineRule="exact"/><w:ind w:left="'+(indent+hanging)+'" w:hanging="'+hanging+'"/><w:jc w:val="'+align+'"/>';
      const font='<w:rFonts w:ascii="Noto Sans CJK KR" w:hAnsi="Noto Sans CJK KR" w:eastAsia="Noto Sans CJK KR"/>';
      return '<w:p><w:pPr>'+props+'</w:pPr><w:r><w:rPr>'+font+(bold?'<w:b/>':'')+'<w:color w:val="'+color+'"/><w:sz w:val="'+size*2+'"/></w:rPr><w:t xml:space="preserve">'+textXml(value,true)+'</w:t></w:r></w:p>';
    }
    const center={align:'center',bold:true};
    const note={indent:290,color:'455668',after:125};
    const heading='장애인 고용산입 현황 및 용역비 안내';
    const ref='문서번호   태장 제'+s.SEQ+'호';
    const parts=[
      p('농업회사법인 태장 주식회사',11,{...center,after:20}),
      p(s.YM+' '+heading,17,{...center,color:navy,after:40}),
      p('자회사형 장애인 표준사업장  |  인증 제2026-049호     055-222-3777     taejang2025@naver.com     taejang.co.kr',9,{align:'center',rule:true,after:195}),
      p(ref+ '          시행일자   '+s.DATE,10.5,{after:25}),
      p('수       신   '+s.NAME+' 귀중',11,{bold:true,after:25}),
      p('참       조   총무·회계 담당자',10.5,{rule:true,after:175})
    ];
    parts.push(p('고용산입  '+s.N+'명           공급가액  '+s.SUPPLY+'원  (부가가치세 별도)',13,{...center,color:navy,after:160}),
      p('1. 귀사의 무궁한 발전을 기원합니다.'),p(s.C2),p(s.C3),p(s.C3N,9.5,note),p(s.C4));
    rows.forEach((row,i)=>{
      parts.push(p('가나다라'[i]+'. '+core.dateLabel(row.date).kor+'   '+row.place+'  ·  '+row.title,10.5,{bold:true,indent:290,after:15}),
        p(row.detail,10.5,{indent:545,after:105}));
    });
    parts.push(p('5. '+s.YM+'분 용역비는 '+basis+'에 따라 공급가액 '+s.SUPPLY+'원(부가가치세 별도)입니다. 세부 정산은 매월 정례회의 협의에 따르며, 세금계산서는 별도 발행 예정입니다.'),
      p(s.C5N,9.5,note),
      p('6. 본 용역은 언론·SNS 홍보와 연계 가능하며 귀사의 ESG 활동 자료로 활용하실 수 있습니다. '+(bundle?'수행 내역은 붙임과 같이 제출합니다.':'수행 사진과 세부 내역은 용역 수행 결과보고서로 제출하겠습니다.  끝.')));
    if(bundle)parts.push(p('붙임   용역 견적서 및 용역 수행 결과보고서 각 1부.  끝.',10));
    parts.push(p('농업회사법인 태장 주식회사    대표이사   이 영 희',13,{...center,line:34,after:0}));
    const xml=parts.join('');
    return section?xml.replace(/<\/w:pPr>(?![\s\S]*<\/w:pPr>)/,section+'</w:pPr>'):xml;
  }

  function stageBody(template, common, company, stage, plan, settings) {
    // A resend keeps the advance notice and quote separate from the actual report.
    // Compose standalone sections so changing the actual date cannot rewrite earlier pages.
    const resend={noticeReport:['notice','report'],quoteReport:['quote','report'],resend:['notice','quote','report']}[stage];
    if(resend && plan==='three_step'){
      return resend.map(kind=>{
        const data=kind==='report'?common:{...common,actualPerfDates:[]};
        const xml=stageBody(template,data,company,kind,plan,settings);
        if(kind==='report')return xml;
        const section=kind==='notice'?template.noticeSection:template.sectR;
        return xml.replace(/<\/w:pPr>(?![\s\S]*<\/w:pPr>)/,section+'</w:pPr>');
      }).join('');
    }
    const pages = stagePages(stage, plan);
    const bundle = plan === 'single_bundle' && pages.includes('C');
    const preset = common.serviceType === 'custom' ? common.customService : settings.service_types[common.serviceType];
    if (!preset?.item || !preset.report || !Array.isArray(preset.work) || !settings.contract_basis_text) throw new Error('용역 문구 설정을 확인하세요.');
    const report = preset.report.replaceAll('{N}', String(common.month));
    const serviceTitle = /^\d+월/.test(report) ? common.year+'년 '+report : report;
    const work = preset.work.map(line => line.replaceAll('{장소}', () => common.place));
    const safe = { outdoor:'작업 전 현장 안전교육 및 보호장구 점검', indoor_hq:'작업 전 태장 본사 실내 안전교육 및 보호장구 점검', indoor_video:'작업 전 실내 안전교육(영상 교육)', custom:common.safety.text }[common.safety.mode];
    const education = {outdoor:'현장 안전교육',indoor_hq:'실내 안전교육(태장 본사)',indoor_video:'실내 안전교육(영상 교육)',custom:safe}[common.safety.mode];
    const dates = pages.includes('Rlast') ? common.actualPerfDates : stage==='quote' && common.actualPerfDates?.length ? common.actualPerfDates : common.perfDates;
    if (pages.includes('Rlast') && !dates?.length) throw new Error('REQUIRED_ACTUAL_PERFORMANCE_DATES');
    if (!safe || !dates?.length) throw new Error('수행일과 안전교육 내용을 확인하세요.');
    // A new cover is not a reissue of the original advance notice.
    const issueDates = {C:bundle ? common.bundleIssueDate : common.noticeDate,Q:common.quoteDate,Rlast:common.reportDate};
    if (bundle) {
      const issue = core.validateDate(issueDates.C, 'BUNDLE_ISSUE_DATE');
      if (dates.some(date => core.validateDate(date, 'SERVICE_DATE') > issue)) throw new Error('BUNDLE_ISSUE_BEFORE_PERFORMANCE');
    }
    const normalized = {...common, docDate:issueDates[pages[0]], perfDate:dates[0], perfDates:dates, safety:common.safety.mode === 'outdoor' ? 'outdoor' : 'indoor'};
    const warnings = core.layoutWarnings(normalized,[company]);
    if (warnings.length) throw new Error(warnings.join(' '));
    const calculation = core.calculate(normalized,company);
    if (calculation.warnings.length) throw new Error('DOCX_CALCULATION_WARNING');
    const content = core.buildContent(normalized,company,calculation);
    const s = content.simple;
    const basis = settings.contract_basis_text;
    const environmental = preset.item==='지역사회 환경정화 용역';
    const activity=common.noticeActivity || (environmental?'지역사회 환경정화':'');
    const exactCredit=Number((calculation.totalCredit*company.share/100).toFixed(8));
    s.C3N=s.C3N.replace('= '+calculation.decimalCredit+' →','= '+exactCredit+' →');
    const programs = [safe,...work,...[common.workDescription].filter(x => x && !x.split(/\r?\n/).every(line=>work.includes(line.trim()))),...common.extras.filter(e=>e.name).map(e=>[e.name,e.description].filter(Boolean).join(' — '))];
    content.listC = programs.map((line,i)=>('가나다라마바사아자차카타파하'[i] || String(i+1))+'. '+line);
    if(common.safety.mode==='indoor_hq')content.listC[0]='가. 실내 안전교육 — 작업 전 태장 본사에서 실시하는 안전수칙 교육 및 보호장구 점검';
    content.listR = programs.map(line=>'· '+line);
    Object.assign(s,{BASIS:basis, ITEM:preset.item, SERVICE:serviceTitle, RELATED:plan === 'notice_skipped' ? 'T'+s.SEQ+'호' : '태장 제'+s.SEQ+'호',
      C2:'2. '+((company.note || common.note).replace(/^2\.\s*/, '') || s.YM+' 회차는 '+common.place+(activity?'의 '+activity+'로 진행합니다.':'에서 '+preset.item+'을 진행합니다.')),
      C4:'4. 관련 용역은 '+s.PERF+' '+common.place+'에서 '+(activity?activity+'로 ':'')+(bundle?'수행하였으며':'수행할 예정이며')+', 세부 프로그램은 다음과 같습니다.',
      ENDING:bundle?'제출합니다.':'제출하겠습니다. 끝.', ATTACH1:'붙임  1. 용역 견적서 1부.', ATTACH2:'2. 용역 수행 결과보고서 1부.  끝.',
      Q1:'· 본 견적은 자회사형 장애인 표준사업장 '+(basis==='계약 별첨2(용역 제공 기준)'?'용역계약(별첨2, 용역 제공 기준)':basis)+'에 의거하며, 실제 산입 인원을 기준으로 정산합니다.',
      Q3:'· 용역 내역: '+education+', '+(environmental?'지역사회 환경정화(폐기물 수거)':preset.item)+' — '+dates.map(d=>core.dateLabel(d).dotw).join(' / ')+' '+common.place+' 수행.',
      R_SAFE:'· '+(common.safety.mode==='indoor_hq'?'작업 전 실내 안전교육(태장 본사) 실시 및 보호장구 점검':safe)+', 참석 확인 서명 징구', PROMOTION:'당사 홈페이지(taejang.co.kr) 및 공식 유튜브 채널(@taejangofficial)에 수행 내용을 '+(common.promotion.status==='posted'?'게시하였습니다.':'게시할 예정입니다.')
    });
    if (calculation.reduced) {
      const mild = common.mildF + common.mildM;
      s.C3='3. '+s.YM+' 현재 당사가 고용한 장애인 근로자는 '+(common.severe+mild)+'명(중증 '+common.severe+'명, 경증 '+mild+'명)이며, 귀사 지분율 '+company.share.toFixed(1)+'%를 적용한 산입 인원은 '+calculation.calculatedHeadcount+'명이나, 귀사와 별도 합의한 산입한도에 따라 귀사의 고용산입 인원은 '+s.N+'명입니다.';
      s.C3N=s.C3N.replace('→ 최대 ', '→ ');
      s.C3N+=' 귀사와 별도 합의한 산입한도 '+s.N+'명 적용.';
      s.Q2=s.Q2.replace('× 산입 '+s.N+'명','× 산입 '+s.N+'명(별도 합의 산입한도 적용)');
    }
    const photos = {safety:common.safety.mode==='outdoor'?'현장 안전교육':'실내 안전교육',site:common.place.replace(/\s*일원$/,''),group:'단체사진'};
    s.R_PHOTO='· 현장 사진자료 별도 첨부: 압축파일 1건 ('+common.photoSets.map(key=>photos[key]).join(' / ')+')';
    const rows=common.activities;
    if(rows){
      if(!Array.isArray(rows)||!rows.length||rows.length>4||rows.length!==dates.length)throw new Error('활동마다 수행일을 하나씩 확인해 주세요.');
      const actual=pages.includes('Rlast') || (stage==='quote' && common.actualPerfDates?.length);
      if(dates.some((date,i)=>i && date<=dates[i-1]))throw new Error('활동 순서대로 날짜를 확인해 주세요.');
      const details=actual && common.completedActivities || rows;
      if(details.length!==rows.length)throw new Error('활동별 결과를 확인하세요.');
      for(const [i,row] of details.entries()){
        if(!actual && row.date!==dates[i])throw new Error('계획일과 활동일이 다릅니다.');
        for(const [key,max] of [['title',45],['place',60],['detail',160]]){
          if(!row[key]?.trim()||row[key].length>max)throw new Error('활동 '+(i+1)+'의 장소·활동명·세부 내용을 확인하세요.');
        }
      }
      if(pages.includes('Rlast') && !common.reportDate)throw new Error('문서 날짜에서 결과보고일을 입력해 주세요.');
      if(pages.includes('Rlast') && dates.some(date=>date>common.reportDate))throw new Error('결과보고서 작성일은 마지막 수행일 이후 또는 당일이어야 합니다.');
      if(calculation.reduced)s.C3=s.C3.replace('귀사와 별도 합의한 산입한도에 따라 귀사의 고용산입 인원은 '+s.N+'명입니다.', '별도 합의에 따라 '+s.N+'명을 적용합니다.');
      s.C2='2. '+((company.note||common.note).replace(/^2\.\s*/,'')||s.YM+'분 용역은 '+basis+'에 따라 아래와 같이 '+(bundle?'수행하였습니다.':'진행합니다.'));
      s.C4='4. '+s.YM+' 용역 '+(bundle?'수행 내역':'일정')+'은 다음과 같습니다(총 '+rows.length+'회).';
      s.Q3=(actual?'· 수행 내역: ':'· 수행 예정: ')+details.map((r,i)=>core.dateLabel(dates[i]).dotw+' '+r.place+' '+r.title).join(' / ');
      if(common.photoSets.includes('site'))s.R_PHOTO=s.R_PHOTO.replace(photos.site,'현장 사진');
      s.PLACE=[...new Set(details.map(r=>r.place))].join(' / ');
      s.R_SAFE='· '+(common.safetySummary||'').trim();
      content.listR=details.map((r,i)=>'· '+core.dateLabel(dates[i]).dotw+' '+r.place+' · '+r.title+' — '+r.detail);
      content.activities=details.map((r,i)=>({...r,date:dates[i]}));
    }
    return pages.map(page=>{
      s.DATE=core.dateLabel(issueDates[page]).dot;
      if(rows && page==='C'){
        return activityLetter(s,content.activities,{bundle,basis,section:pages.length>1?template.noticeSection:''});
      }
      let xml=template[page].replace(/<w:p\b(?:(?!<\/w:p>)[\s\S])*?<\/w:p>/g, paragraph=>{
        // Lower the signature on everyday reports. Preserve the compact gap
        // when the activity list is long so the report remains a single A4 page.
        if(page==='Rlast' && paragraph.includes('수행하였음을 보고합니다.')){
          const detailLength=content.listR.join('').length;
          const gap=rows
            ? (rows.length===1 && detailLength<=130 ? 1760 : rows.length<=2 && detailLength<=160 ? 1280 : 920)
            : 340;
          return paragraph.replace('w:after="920"','w:after="'+gap+'"');
        }
        if(rows && page==='Rlast'){
          if(/이동 구간 전원|인솔 관리자|작업지시서 및 안전교육/.test(paragraph))return '';
          if(!common.safetySummary?.trim() && /안전관리 조치|{{R_SAFE}}/.test(paragraph))return '';
          if(!common.photoSets.length && /증빙자료/.test(paragraph))return '';
        }
        if (!bundle && /{{ATTACH[12]}}/.test(paragraph)) return '';
        if (!common.photoSets.length && paragraph.includes('{{R_PHOTO}}')) return '';
        if (common.promotion.status==='none' && paragraph.includes('{{PROMOTION}}')) return '';
        return paragraph;
      });
      if (pages.length===1 || (stage==='advance' && page==='Q')) {
        // The final section is written on the document body for a standalone page.
        xml=xml.replace(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/g,'');
        const extraCount=common.extras.filter(extra=>extra.name.trim()).length;
        const spacing=page==='Q'?1.17:Math.max(0.90,1.07-0.09*extraCount);
        xml=xml.replace(/<w:spacing\b[^>]*\/>/g,tag=>tag.replace(/w:(before|after|line)="(\d+)"/g,
          (_,key,value)=>'w:'+key+'="'+Math.round(Number(value)*spacing)+'"'));
      }
      return fill(xml,page==='Rlast' && basis==='계약 별첨2(용역 제공 기준)' ? {...content,simple:{...s,BASIS:'자회사형 장애인 표준사업장 '+basis}} : content,true);
    }).join('');
  }

  async function createDocx({ JSZip = root.JSZip, template, packageBytes, common, companies, stage, plan, settings, type = 'blob' } = {}) {
    if (!JSZip || !template || !packageBytes || !Array.isArray(companies) || !companies.length) throw new Error('MISSING_DOCX_DEPENDENCY');
    const staged = template.version === 'monthly-stages-1';
    if(common.activities && !staged)throw new Error('활동별 서류는 단계별 출력에서 열어 주세요.');
    if (staged && (companies.length !== 1 || !companies[0].enabled)) throw new Error('단계별 파일은 선택한 회사 한 곳만 지원합니다.');
    if (!staged && !['C', 'Q', 'R', 'Rlast', 'sectR'].every(key => typeof template[key] === 'string')) throw new Error('INVALID_DOCX_TEMPLATE');
    const legacy = !template.version || template.version === 'claude-template-1';
    if (!staged && !legacy && template.version !== TEMPLATE_VERSION) throw new Error('UNSUPPORTED_DOCUMENT_TEMPLATE');
    if (!staged && !legacy) { const warnings = core.layoutWarnings(common, companies); if (warnings.length) throw new Error(warnings.join(' ')); }
    const seenSequences = new Set();
    let body = staged ? stageBody(template, common, companies[0], stage, plan, settings) : '';
    if (!staged) companies.forEach((company, index) => {
      if (!company.enabled) throw new Error('DOCX_COMPANY_DISABLED');
      if (seenSequences.has(company.seq)) throw new Error('DUPLICATE_DOCUMENT_SEQUENCE');
      seenSequences.add(company.seq);
      const calculation = core.calculate(common, company);
      if (calculation.warnings.length) throw new Error('DOCX_CALCULATION_WARNING');
      const content = core.buildContent(common, company, calculation, { legacy });
      const isLast = index === companies.length - 1;
      body += fill(template.C, content, !legacy) + fill(template.Q, content, !legacy) + fill(isLast ? template.Rlast : template.R, content, !legacy);
    });
    const documentXml = `${template.prefix}${body}${staged && stage === 'notice' ? template.noticeSection : template.sectR}</w:body></w:document>`;
    if (/\{\{\w+\}\}/.test(documentXml)) throw new Error('UNREPLACED_DOCX_TOKEN');
    const zip = await JSZip.loadAsync(packageBytes);
    zip.file('word/document.xml', documentXml);
    if (!legacy) {
      const styles = await zip.file('word/styles.xml').async('string');
      zip.file('word/styles.xml', styles.replace('<w:pPrDefault/>', '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="288" w:lineRule="exact"/></w:pPr></w:pPrDefault>'));
    }
    return zip.generateAsync({ type, compression: 'DEFLATE' });
  }

  async function loadAssets(version = TEMPLATE_VERSION) {
    if (!supportsTemplate(version)) throw new Error('UNSUPPORTED_DOCUMENT_TEMPLATE');
    const [templateResponse, packageResponse] = await Promise.all([
      fetch(version === 'monthly-stages-1' ? 'assets/monthly-client-document-template-stages.json' : version === 'claude-template-1' ? 'assets/monthly-client-document-template-v1.json' : 'assets/monthly-client-document-template.json'),
      fetch('assets/monthly-client-document-package.zip'),
    ]);
    if (!templateResponse.ok || !packageResponse.ok) throw new Error('DOCX_ASSET_LOAD_FAILED');
    return { template: await templateResponse.json(), packageBytes: await packageResponse.arrayBuffer() };
  }

  // monthCompanies: every client taking part in that month, not just the selection.
  function filename(common, companies, monthCompanies) {
    core.validateCommon(common);
    if (!Array.isArray(companies) || !companies.length) throw new Error('NO_SELECTED_COMPANIES');
    const label = companies.length === monthCompanies ? `모회사 ${monthCompanies}사 전체` : companies.map(company => company.key).join('·');
    return `${String(common.year).slice(2)}년 ${common.month}월_${label}_공문+견적서+결과보고서.docx`;
  }

  return Object.freeze({ TEMPLATE_VERSION, supportsTemplate, createDocx, loadAssets, filename, fill });
});

