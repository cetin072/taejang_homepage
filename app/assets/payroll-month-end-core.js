(function (root) {
  'use strict';

  const taxEarnings = [[0,3,'기본급'],[0,4,'직책수당'],[0,5,'월차수당'],[0,6,'식대'],
    [0,7,'자가운전보조금'],[0,8,'야간근로수당'],[0,9,'기타수당'],[1,3,'보육수당']];
  const taxDeductions = [[0,10,'국민연금'],[0,11,'건강보험'],[0,12,'장기요양보험'],[0,13,'소득세'],
    [0,14,'지방소득세'],[1,10,'고용보험'],[1,11,'국민연금 정산'],[2,14,'농특세']];
  const compact = value => String(value ?? '').normalize('NFC').replace(/\s/gu, '');
  const taxId = value => compact(value).replace(/^0+(?=\d)/, '');
  const sum = items => items.reduce((total, item) => total + item.amount, 0);

  function won(value, blank = false) {
    const s = String(value ?? '').trim();
    if (blank && !s) return 0;
    if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s)) throw new Error('원 단위 정수 금액을 확인해 주세요.');
    const amount = Number(s.replace(/,/g, ''));
    if (!Number.isSafeInteger(amount) || Math.abs(amount) > 1_000_000_000) throw new Error('급여 금액 범위를 확인해 주세요.');
    return amount;
  }

  function monthEnd(month) {
    const [year, number] = month.split('-').map(Number);
    return month + '-' + new Date(Date.UTC(year, number, 0)).getUTCDate();
  }

  function taxLedger(sheets) {
    // Align the entire three-row layout, never infer or reorder individual pay columns.
    const candidates = [];
    for (const {matrix} of sheets) {
      const header = matrix.find(row => row?.some((v,i) =>
        compact(v) === '사원번호' && compact(row[i+8]) === '기타수당'));
      if (!header) continue;
      const offset = header.findIndex(v => compact(v) === '사원번호');
      candidates.push({matrix,offset});
    }
    if (candidates.length !== 1) throw new Error('세무사 급여대장 시트가 한 개여야 합니다. 사원번호·성명·기타수당 열을 확인해 주세요.');
    const {matrix:original,offset} = candidates[0];
    const matrix = original.map(row => row && [null,...row.slice(offset)]);
    const titles = original.flatMap(row => row || []).filter(value => typeof value === 'string').map(compact);
    const periods = new Set(titles.map(text => text.match(/(\d{4})년\s*(\d{1,2})월분\s*급여대장/))
      .filter(Boolean).map(m => m[1] + '-' + m[2].padStart(2, '0')));
    return {matrix, titles, periods};
  }

  function parseTaxLedger(sheets, month) {
    const forms=sheets.filter(s=>String(s.matrix[0]?.[0]).includes('급여대장(임금대장) · 세무 검토용'));
    if(forms.length){
      if(forms.length!==1||sheets.some(s=>s.matrix.some(row=>row?.some(v=>compact(v)==='사원번호')))) throw Error('회신 파일에 여러 양식이 있습니다.');
      return parseForm(forms[0].matrix,month);
    }
    const {matrix, titles, periods} = taxLedger(sheets);
    const dates = new Set(titles.map(text => text.match(/지급일\s*[:：]\s*(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/))
      .filter(Boolean).map(m => m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0')));
    if (periods.size !== 1 || !periods.has(month)) throw new Error('회신 Excel의 급여월이 선택한 월과 다릅니다.');
    if (dates.size !== 1 || !dates.has(monthEnd(month))) throw new Error('회신 Excel의 지급일을 선택한 월의 말일과 확인해 주세요.');
    const records = [];
    const seen = new Set();
    let layout = false;
    matrix.forEach((row, index) => {
      if (compact(row?.[1]) === '사원번호') {
        const h = offset => matrix[index + offset] || [];
        layout = compact(h(0)[2]) === '성명' && compact(h(2)[9]) === '지급합계'
          && compact(h(1)[15]) === '공제합계' && compact(h(2)[15]) === '차인지급액'
          && [...taxEarnings, ...taxDeductions].every(([off, col, name]) => compact(h(off)[col]) === compact(name));
        if (!layout) throw new Error(`급여대장 ${index+1}행부터 3줄의 지급·공제 항목 배치를 확인해 주세요.`);
        return;
      }
      if (!layout || !/^\d{1,16}$/.test(compact(row?.[1]))) return;
      const tax_id = taxId(row[1]);
      const name = String(row[2] || '').trim();
      if (!name || seen.has(tax_id)) throw new Error(`급여대장 ${index+1}행의 세무 사번이 중복되거나 직원명이 비어 있습니다.`);
      seen.add(tax_id);
      const cell = (offset, col) => matrix[index + offset]?.[col];
      const amountAt = (offset, col, label, optional = false) => {
        try { return won(cell(offset, col), optional); }
        catch { throw new Error(`급여대장 ${index+offset+1}행 · ${label} 금액을 확인해 주세요. 수식은 계산 후 저장해 주세요.`); }
      };
      const amounts = items => items.map(([offset, col, label]) => ({label, amount: amountAt(offset,col,label,true)}))
        .filter(item => item.amount !== 0);
      const earnings = amounts(taxEarnings);
      const deductions = amounts(taxDeductions);
      const gross = amountAt(2,9,'지급합계');
      if (blank(cell(1,15))) {
        throw Error(name+' 회신 공제합계가 비어 있습니다. 공제가 없으면 0원을 명시한 회신을 사용하세요.');
      }
      const deduction = amountAt(1,15,'공제합계',true);
      const net = amountAt(2,15,'차인지급액');
      if (gross - deduction !== net || gross !== sum(earnings) || deduction !== sum(deductions)) {
        throw new Error(`회신 Excel ${index + 1}행의 지급·공제 합계를 확인해 주세요.`);
      }
      records.push({tax_id, name, gross, deduction, net, earnings, deductions});
    });
    if (!records.length) throw new Error('회신 Excel에서 급여 지급 행을 찾지 못했습니다.');
    return records;
  }

  const draftHeaders = ['ERP 사번','세무 사번','성명','구분','지급합계','공제합계','실지급액','산출 근거 및 정산 메모'];

  function priorDraft(matrix,targetMonth) {
    const month = compact(matrix[0]?.[0]).match(/^(\d{4}-(?:0[1-9]|1[0-2]))급여대장초안$/)?.[1];
    if (!month || month >= targetMonth || !compact(matrix[1]?.[0]).startsWith('지급일'+monthEnd(month)+'·')) {
      throw new Error('선택한 급여월보다 이전 달의 ERP 초안과 지급일을 확인해 주세요.');
    }
    if (!draftHeaders.every((label,i)=>compact(matrix[2]?.[i])===compact(label))) {
      throw new Error('ERP 초안 3행의 열 순서를 확인해 주세요.');
    }
    const rows = [], ids = new Set(), taxes = new Set();
    matrix.slice(3).forEach((row,i)=>{
      if (!row?.some(value=>compact(value))) return;
      const employee_id = String(row[0] ?? '').trim(), tax_id = taxId(row[1]), name = String(row[2] ?? '').trim();
      if (!employee_id || !name || !/^\d{1,16}$/.test(compact(row[1])) || ids.has(employee_id) || taxes.has(tax_id)) {
        throw new Error(`ERP 초안 ${i+4}행의 사번과 성명, 중복 여부를 확인해 주세요.`);
      }
      ids.add(employee_id);
      taxes.add(tax_id);
      let gross, deduction;
      try {
        gross = won(row[4]);
        deduction = won(row[5]);
        if (gross < 0 || gross-deduction !== won(row[6])) throw new Error();
      } catch { throw new Error(`ERP 초안 ${i+4}행의 지급·공제·실지급액을 확인해 주세요.`); }
      rows.push({employee_id,tax_id,name,gross,deduction});
    });
    if (!rows.length) throw new Error('ERP 초안에 직원이 없습니다.');
    return {month,rows,source:'ERP 초안'};
  }

  function parsePriorTaxLedger(sheets, targetMonth) {
    const form=sheets.find(s=>String(s.matrix[0]?.[0]).includes('급여대장(임금대장) · 세무 검토용'));
    if(form){
      const month=String(form.matrix[0][0]).match(/(\d{4}-\d{2}) 급여대장/)?.[1];
      if(!month||month>=targetMonth) throw Error('이전 달의 급여대장을 선택해 주세요.');
      const start=form.matrix[3]?.indexOf('기본급');
      if(start>0 && form.matrix.slice(4).some(row=>row && !blank(row[0]) && row.slice(start+6,start+12).some(v=>!blank(v))))
        return {month,rows:parseTaxLedger(sheets,month)};
    }
    const drafts = sheets.filter(s => compact(s.matrix[0]?.[0]).endsWith('급여대장초안'));
    if (drafts.length) {
      if (drafts.length !== 1 || sheets.some(s => s.matrix.some(row => row?.some(v => compact(v)==='사원번호')))) {
        throw new Error('급여대장이 여러 개입니다. 한 가지 원본만 선택해 주세요.');
      }
      return priorDraft(drafts[0].matrix,targetMonth);
    }
    const {periods} = taxLedger(sheets);
    const [month] = periods;
    if (periods.size !== 1 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      throw new Error('급여대장에 적힌 귀속월을 확인해 주세요.');
    }
    if (month >= targetMonth) throw new Error('선택한 급여월보다 이전 달의 세무사 급여대장을 선택해 주세요.');
    return {month, rows:parseTaxLedger(sheets, month)};
  }

  function previousMonth(month) {
    const [year, number] = month.split('-').map(Number);
    return new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7);
  }

  function confirmedReference(month, revision) {
    if (!revision?.confirmed_at || !revision.draft?.rows || !revision.review?.reply) return null;
    const identities = new Map(revision.draft.rows.map(row => [taxId(row.tax_id), row]));
    const rows = revision.review.reply.flatMap(row => {
      const identity = identities.get(taxId(row.tax_id));
      return identity && compact(identity.name) === compact(row.name) ? [{...row, ...(identity.settlement ? {referenceGross:identity.settlement.base} : {}), employee_id:identity.employee_id}] : [];
    });
    return rows.length ? {month, rows} : null;
  }

  const isReviewAccount = row => /^\[PLAY-REVIEW\]/i.test(String(row.name || '').trim());
  const draftFields = ['tax_id', 'gross', 'deduction', 'basis'];
  const blank = value => value == null || String(value).trim() === '';

  function attendanceSummary(days, month) {
    const counts = new Map();
    let planned = 0, priorPending = 0;
    for (const day of days) {
      if (!day.date.startsWith(month + '-')) {
        if (day.label === '확인 필요') priorPending++;
        continue;
      }
      const label = ['근무 기록', '확정 근무'].includes(day.label) ? '근무' : day.label;
      if (label.startsWith('예정')) planned++;
      if (label !== '휴무') counts.set(label, (counts.get(label) || 0) + 1);
    }
    const details = [...counts].map(([label, count]) => `${label} ${count}일`).join(' · ');
    return { details, planned, pending:counts.get('확인 필요') || 0, priorPending };
  }

  // Forecast only. The accountant's return remains the source of final amounts.
  function forecast(row, cutoff, weeks) {
    if (row.gross != null || !cutoff) return null;
    if (row.salary > 0) return {gross:Number(row.salary)+Number(row.meal||0),
      note:'계약 월급 '+row.salary+'원'+(row.meal?' + 식대 '+row.meal+'원':'')+' · 변동분 확인'};
    if (!(row.hourly > 0 && row.daily_hours > 0)) return null;
    const month = cutoff.slice(0,7);
    const days = row.days.filter(d => d.date.startsWith(month));
    if (!days.length || days.some(d => d.label === '확인 필요')) return null;
    const engine = root.TaejangPayrollEngine;
    const policy = root.TaejangPayrollWeeklyHolidayPolicy;
    if (!engine || !policy) throw new Error('주휴 계산 모듈을 불러오지 못했습니다. 다시 조회해 주세요.');
    const employeeId = row.employee_id;
    // Fixed Monday–Friday contracts only. Charge the month containing the paid Sunday.
    if (row.fixed_week === false) return null;
    const states = {'휴무':'not_applicable','결근':'unpaid_absence','유급휴일':'paid_holiday',
      '연차':'paid_leave','예정 연차':'paid_leave','예정 근무':'complete','확정 근무':'complete','정상 근무 보정':'complete','근무 기록':'complete'};
    let regular=0, paid=0, short=0, hours=0, pending=0;
    for (const day of days) {
      const state = states[day.label];
      if (!state) return null;
      if (state==='not_applicable' || state==='unpaid_absence') continue;
      if (!(day.minutes>0)) return null;
      if (state==='paid_holiday') paid++;
      else regular++;
      if (state==='complete' && day.minutes<row.daily_hours*60) short++;
    }
    const employee={employeeId,hiredAt:row.hired_on,terminatedAt:row.departed_on};
    const terms=[{employeeId,effectiveFrom:row.hired_on,dailyScheduledHours:row.daily_hours,hourlyRate:row.hourly}];
    const attendanceRecords=row.days.map(d=>({employeeId,date:d.date,autoDecision:states[d.label]}));
    const end=monthEnd(month);
    for (let sun=engine.endOfWeekSunday(month+'-01');engine.dateKey(sun)<=end;sun=engine.addDays(sun,7)) {
      const weekStart=engine.addDays(sun,-6);
      const week=policy.calculateWeeklyHoliday(engine,{employee,weekStart,terms,holidays:[],attendanceRecords,cutoffDate:end});
      const workedWeek=attendanceRecords.some(d=>d.date>=engine.dateKey(weekStart) && d.date<engine.dateKey(sun)
        && d.autoDecision==='complete');
      const uncertain=week.payableHours==null || (week.payableHours>0 && !workedWeek);
      weeks?.push(uncertain?null:week.payableHours);
      if (uncertain) pending++;
      else hours+=week.payableHours;
    }
    return {gross:Math.round(((regular+paid)*row.daily_hours+hours)*row.hourly),
      note:'예상 기본급 · 근무·연차 '+regular+'일 + 유급휴일 '+paid+'일 × 일 '+row.daily_hours+'시간 / 주휴 '+hours+'시간 / 시급 '+row.hourly+'원'
        +(short?' · 기록 짧음 '+short+'일 소정시간 가정':'')+(pending?' · 주휴 '+pending+'주 확인 필요':'')};
  }

  function progressRows(rows) {
    return rows.map(r=>({employee_id:r.employee_id,selected:!!r.selected,
      edits:Object.fromEntries(draftFields.filter(f=>r.edited?.has(f) || r.referenceMonth)
        .map(f=>[f,f==='gross' && r.settlement?r.settlement.base:r[f]??'']))}));
  }

  function restoreProgress(roster, rows, cutoff) {
    const ids=new Set(roster.map(r=>r.employee_id));
    if (rows.some(r=>!ids.has(r.employee_id))) throw Error('직원 목록이 바뀌었습니다. 출근부를 다시 확인해 주세요.');
    const previous=rows.map(r=>({...r.edits,employee_id:r.employee_id,selected:r.selected,
      edited:new Set(draftFields.filter(f=>Object.hasOwn(r.edits,f)))}));
    return prepareDraftRows(roster,previous,null,cutoff);
  }

  function settlementBasis(row, editing = false) {
    const basis = String(row.basis || '').trim();
    if (!row.settlement) return basis;
    const {amount,reason} = row.settlement;
    const note = '전월 정산 '+amount+'원 · '+reason;
    const base = basis === note ? '' : basis.endsWith(' / '+note) ? basis.slice(0,-note.length-3) : basis;
    return editing ? base : [base,note].filter(Boolean).join(' / ');
  }

  function inputIssues(rows, draftMonth = '') {
    const counts = new Map();
    rows.forEach(r => counts.set(taxId(r.tax_id),(counts.get(taxId(r.tax_id)) || 0)+1));
    return rows.flatMap(row => {
      const missing = [];
      const newcomer = draftMonth && row.hired_on?.slice(0,7) === draftMonth;
      if (!newcomer || !blank(row.tax_id)) {
        if (!/^\d{1,16}$/.test(compact(row.tax_id))) missing.push('세무 사번');
        else if (counts.get(taxId(row.tax_id))>1) missing.push('사번 중복');
      }
      for (const [key,label] of [['gross','지급'],['deduction','공제']]) {
        if (newcomer && key==='deduction' && blank(row[key])) continue;
        try { won(row[key]); } catch { missing.push(label); }
      }
      if (row.staff && blank(row.basis)) missing.push('근거');
      if (settlementBasis(row).length>600) missing.push('정산 포함 근거 600자 초과');
      if (row.candidate && !row.settlement) missing.push('전월 정산 승인');
      return missing.length ? [row.name+' ('+missing.join('·')+')'] : [];
    });
  }

  function decide(row, value, reason) {
    if (!row.candidate || row.settlement || !reason.trim() || reason.trim().length>120)
      throw new Error('정산 사유와 승인 여부를 확인해 주세요.');
    const base = won(row.gross), amount = won(value);
    const total = won(base + amount);
    if (base<0 || total<0 || Math.abs(amount)>999999999) throw new Error('정산 금액을 확인해 주세요.');
    return {candidate:row.candidate,base,amount,reason:reason.trim(),approved:true};
  }

  function prepareDraftRows(attendance, previous, reference, cutoff) {
    const oldRows = new Map(previous.map(row => [row.employee_id, row]));
    const referenceRows = reference?.rows || [];
    const referenceEnd = reference ? monthEnd(reference.month) : '';
    const rosterNames = new Map();
    const taxOwners = new Map();
    const rows = attendance.map(row => {
      const old = oldRows.get(row.employee_id);
      const updated = {...row, edited:old?.edited, selected:old?.selected ?? (row.gross != null && row.gross > 0)};
      for (const field of draftFields) {
        if (old?.edited?.has(field)) updated[field] = field==='gross' && old.settlement ? old.settlement.base : old[field];
      }
      if (isReviewAccount(row)) updated.selected = false;
      else rosterNames.set(compact(row.name), (rosterNames.get(compact(row.name)) || 0) + 1);
      if (!blank(updated.tax_id)) {
        const id = taxId(updated.tax_id);
        taxOwners.set(id, taxOwners.has(id) ? null : updated.employee_id);
      }
      return updated;
    });

    return rows.map(row => {
      if (isReviewAccount(row)) return row;
      const name = compact(row.name);
      const namesakes = referenceRows.filter(candidate => compact(candidate.name) === name);
      const prior = !referenceEnd || row.hired_on > referenceEnd ? null : namesakes.find(candidate => {
        const id = taxId(candidate.tax_id);
        if (taxOwners.has(id) && taxOwners.get(id) !== row.employee_id) return false;
        if (!blank(row.tax_id) && taxId(row.tax_id) !== id) return false;
        if (candidate.employee_id) return candidate.employee_id === row.employee_id;
        if (!blank(row.tax_id)) return true;
        return rosterNames.get(name) === 1 && namesakes.length === 1;
      });
      const estimate = !row.edited?.has('gross') && forecast(row,cutoff);
      if (estimate) row.gross = estimate.gross;
      const fromSeed = [];
      const fromPrior = [];
      const fromErp = [];
      for (const [field, label] of [['gross', '지급합계'], ['deduction', '공제합계']]) {
        if (row.edited?.has(field)) continue;
        if (!blank(row[field])) {
          if (!(estimate && field === 'gross')) fromErp.push(label);
        }
        else if (prior && !blank(prior[field])) {
          row[field] = field==='gross' ? prior.referenceGross ?? prior.gross : prior[field];
          fromPrior.push(label);
        } else if (!blank(row['reference_'+field])) {
          row[field] = row['reference_'+field];
          fromSeed.push(label);
        }
      }
      if (prior && blank(row.tax_id) && !row.edited?.has('tax_id')) {
        row.tax_id = prior.tax_id;
        taxOwners.set(taxId(prior.tax_id), row.employee_id);
      }
      row.referenceMonth = fromPrior.length ? reference.month : '';
      if (!oldRows.has(row.employee_id) && 'reference_gross' in row) {
        row.selected = Boolean((row.tax_id && row.gross>0) || row.candidate ||
          (row.hired_on?.startsWith(cutoff.slice(0,7)) && row.days.length));
      }
      const notes = [];
      if (estimate) notes.push(estimate.note);
      else if (row.hourly && !row.edited?.has('gross') && (fromPrior.includes('지급합계') || fromSeed.includes('지급합계') || row.gross==null)) notes.push('근태·계약 확인 필요');
      if (fromSeed.length) notes.push('전월 대장 '+fromSeed.join('·')+' 참고 · 변동 확인');
      if (fromErp.length) notes.push(`당월 ERP 산출 ${fromErp.join('·')}`);
      if (fromPrior.length) notes.push(`${reference.month} ${reference.source || '세무대장'} ${fromPrior.join('·')} 참고 (당월 변동 확인)`);
      if (cutoff && row.days.length) {
        const { details } = attendanceSummary(row.days, cutoff.slice(0, 7));
        notes.push(`출근부 ${cutoff} 기준${details ? ` (${details})` : ''}`);
      }
      if (blank(row.basis) && !row.edited?.has('basis')) row.basis = notes.join(' / ');
      return row;
    });
  }

  function previewPriorLedger(attendance, current, reference, cutoff) {
    const rows = prepareDraftRows(attendance,current,reference,cutoff);
    let filled = 0, replaced = 0, hasNewValue = false;
    const fields = ['tax_id','gross','deduction'];
    rows.forEach((row,i) => {
      const old = current[i];
      if (fields.some(k => !blank(row[k]) && String(old[k]) !== String(row[k]))) hasNewValue = true;
      if (fields.some(k => blank(old[k]) && !blank(row[k]))) filled++;
      if (fields.some(k => !blank(old[k]) && String(old[k]) !== String(row[k]))) replaced++;
    });
    return {rows,filled,replaced,hasNewValue};
  }

  // Use the ordered draft for display; keep the accountant's original file intact.
  function inDraftOrder(rows, reply) {
    const order = new Map(rows.map((r,i) => [taxId(r.tax_id),i]));
    const rank = r => order.get(taxId(r.tax_id)) ?? rows.length;
    return reply.slice().sort((a,b)=>rank(a)-rank(b));
  }

  // The account sheet is parsed in memory, never included in a payroll revision.
  const banks = {
    '011':'농협', '012':'지역농협', '034':'광주', '039':'경남', '004':'국민', '003':'기업', '031':'아이엠',
    '032':'부산','002':'산업','007':'수협','088':'신한','089':'케이뱅크','071':'우체국','037':'전북',
    '023':'SC제일','035':'제주','020':'우리','081':'하나','027':'한국씨티','054':'홍콩','045':'새마을금고',
    '048':'신협','055':'도이치','050':'저축','060':'뱅크오브아메리카','061':'BNP파리바','057':'JP모간',
    '090':'카카오뱅크','092':'토스뱅크','062':'중국공상','064':'산림조합','067':'중국건설','063':'중국'
  };
  function bankCode(input) {
    const text=compact(input).replace(/은행$/,'');
    if (/^\d{1,3}$/.test(text)) {
      const code=text.padStart(3,'0');
      return Object.hasOwn(banks,code) || code==='030' ? code : '';
    }
    const alias={NH농협:'농협',KB국민:'국민',IBK기업:'기업',대구:'아이엠',K뱅크:'케이뱅크'};
    return Object.keys(banks).find(k=>banks[k]===(alias[text]||text)) || '';
  }

  function bankPlan(month, latest, sheets) {
    const rows = transferRows(month,latest);
    const roster = new Map();
    let source=false;
    for(const {sheetName,matrix} of sheets) {
      if(!['근로자','급여계좌'].includes(compact(sheetName))) continue;
      const index=matrix.findIndex(row=>row?.some(v=>compact(v)==='성명') && row.some(v=>compact(v)==='급여계좌'));
      if(index<0) continue;
      source=true;
      const header=matrix[index].map(compact);
      if (['성명','급여계좌','지급구분','은행코드','세무사번','급여월'].some(key=>header.filter(h=>h===key).length>1))
        throw Error('계좌표에 중복된 열이 있습니다.');
      const get=(row,k)=>row[header.indexOf(k)];
      for(const row of matrix.slice(index+1)) {
        if(!row) continue;
        const name=compact(get(row,'성명'));
        if(!name) continue;
        const value=String(get(row,'급여계좌')??'').trim();
        const split=value.match(/^([^\d]+?)\s*([\d -]+)$/);
        const explicit=header.includes('은행코드');
        const code=bankCode(explicit ? get(row,'은행코드') : split?.[1]);
        const account=(explicit && typeof get(row,'급여계좌')==='string' ? value : !explicit ? split?.[2]||'' : '').replace(/[ -]/g,'');
        const method=header.includes('지급구분') ? compact(get(row,'지급구분')) : '이체';
        const id=taxId(get(row,'세무사번'));
        if(header.includes('급여월') && compact(get(row,'급여월'))!==month) throw Error('계좌표 급여월을 확인하세요.');
        if(!roster.has(name)) roster.set(name,[]);
        roster.get(name).push({id,missingId:header.includes('세무사번')&&!id,code,account,method,hasAccount:Boolean(value||compact(get(row,'은행코드')))});
      }
    }
    if (!source) throw Error('급여계좌 또는 근로자 시트에 성명과 급여계좌가 있는 계좌표를 선택하세요.');
    const plan=rows.map(row=>{
      const name=compact(row.name);
      const entries=roster.get(name)||[];
      const entry=entries[0];
      const problem = !entry ? '계좌표에 없음' :
        entries.length!==1 || rows.filter(r=>compact(r.name)===name).length!==1 ? '동명이인·중복 확인' :
        entry.missingId || (entry.id && entry.id!==taxId(row.tax_id)) ? '세무 사번 불일치' :
        entry.method==='별도지급' ? (entry.hasAccount ? '별도 지급 계좌 확인' : '') :
        entry.method!=='이체' ? '지급구분 확인' :
        !entry.code || !/^\d{8,16}$/.test(entry.account) || /^0+$/.test(entry.account) ? '은행·계좌 확인' :
        row.net<=0 ? '이체 금액 확인' : '';
      return {name:row.name,net:row.net,code:entry?.code,account:entry?.account,separate:entry?.method==='별도지급',problem};
    });
    const seen=new Map();
    for (const r of plan) {
      if(!r.account || !r.code) continue;
      const key=r.code+'-'+r.account;
      if(seen.has(key)) r.problem=seen.get(key).problem='중복 계좌';
      seen.set(key,r);
    }
    const separate=plan.filter(r=>r.separate && !r.problem);
    const targets=plan.filter(r=>!r.separate && !r.problem);
    const total=group=>group.reduce((n,r)=>n+r.net,0);
    const errors=plan.filter(r=>r.problem);
    return {plan,errors,separate,total:total(plan),transfer:total(targets),other:total(separate),
      lines:errors.length ? [] : targets.map(r=>[r.code,r.account,r.net,'태장'+Number(month.slice(5))+'월급여',r.name])};
  }

  function transferRows(month, latest) {
    if (!latest?.confirmed_at || latest.payroll_month !== month+'-01' || !latest.review?.reply?.length)
      throw Error('선택한 급여월의 확정본을 확인하세요.');
    const rows = inDraftOrder(latest.draft.rows,latest.review.reply);
    const ids = new Set();
    for (const r of rows) {
      const key=taxId(r.tax_id);
      if (!key || ids.has(key) || !r.name || !Number.isSafeInteger(r.net) || r.net < 0 || r.gross-r.deduction!==r.net)
        throw Error('확정본의 지급 명단과 실지급액을 확인하세요.');
      ids.add(key);
    }
    if (ids.size!==latest.draft.rows.length || latest.draft.rows.some(r=>!ids.has(taxId(r.tax_id))))
      throw Error('확정 명단과 이체 대상을 확인하세요.');
    return rows;
  }

  function transferWorkbook(month, latest, exporter) {
    const rows=transferRows(month,latest);
    const total=rows.reduce((sum,r)=>sum+r.net,0);
    return exporter.buildTableWorkbookXlsx([{
      name:'농협 이체 대조',title:month+' 급여 이체 대조표 · 확정 v'+latest.revision,
      note:'은행 업로드 불가 · '+rows.length+'명 · 실지급 합계 '+total.toLocaleString('ko-KR')+'원 · 농협 예약 내역과 대조하세요.',
      headers:['순번','세무 사번','성명','실지급액(원)'], widths:[14,22,26,32],
      rows:rows.map((r,i)=>[i+1,String(r.tax_id),r.name,r.net])
    }]);
  }

  function compare(rows, reply) {
    const taxRows = new Map(reply.map(row => [taxId(row.tax_id), row]));
    const result = rows.map(expected => {
      const key = taxId(expected.tax_id);
      const received = taxRows.get(key);
      taxRows.delete(key);
      const status = !received ? '회신 누락'
        : compact(received.name) !== compact(expected.name) ? '이름 불일치'
        : received.gross !== expected.gross || received.deduction !== expected.deduction ? '금액 차이'
        : '일치';
      return {expected, received, status};
    });
    for (const received of taxRows.values()) result.push({received, status: 'ERP 대상 없음'});
    return result.sort((a, b) => Number(a.status === '일치') - Number(b.status === '일치'));
  }

  function reviewRows(rows, review) {
    return rows.map(row => {
      const tax = review?.auto_tax?.[row.employee_id];
      return {...row,
        tax_id:row.tax_id ?? tax?.tax_id,
        deduction:row.deduction ?? tax?.deduction,
        ...review?.changes?.[row.employee_id]};
    });
  }

  const taxReason = '세무사 회신 공제 자동 반영';

  // A replacement file must never undo an approved gross/basis correction or
  // carry the previous file's deductions into an unmatched row.
  function retainedCorrections(rows,review) {
    const kept={};
    for (const row of rows) {
      const change=review?.changes?.[row.employee_id];
      if (!change) continue;
      if (change.gross!==row.gross || change.basis!==row.basis) {
        kept[row.employee_id]={...change,deduction:row.deduction ?? change.deduction};
      }
    }
    return kept;
  }

  function applyReplyDeductions(rows,review) {
    if (!review?.reply) return review;
    const changes={...review.changes};
    const expected=reviewRows(rows,review);
    const index=new Map(), seen=new Set();
    for (const item of review.reply) {
      const key=taxId(item.tax_id);
      if (!key || index.has(key)) throw Error('회신 세무 사번을 확인해 주세요. 중복 또는 누락된 사번이 있습니다.');
      index.set(key,item);
    }
    const applied=[];
    for (const [i,row] of expected.entries()) {
      const key=taxId(row.tax_id);
      if (!key || seen.has(key)) throw Error('ERP 세무 사번을 확인해 주세요. 중복 또는 누락된 사번이 있습니다.');
      seen.add(key);
      const item=index.get(key);
      if (!item || !compact(item.name) || compact(item.name)!==compact(row.name) || item.gross!==row.gross) continue;
      if (![item.gross,item.deduction,item.net].every(Number.isSafeInteger) || item.net<0 ||
          item.net!==item.gross-item.deduction || !Array.isArray(item.deductions) ||
          !Array.isArray(item.earnings) || sum(item.deductions)!==item.deduction || sum(item.earnings)!==item.gross)
        throw Error('회신 지급·공제 내역과 실지급액을 확인해 주세요.');
      const original=rows[i], id=row.employee_id;
      if (blank(original.deduction) || original.deduction===item.deduction) continue;
      if (row.deduction!==item.deduction) {
        // A conflicting manual deduction requires operator review.
        if (row.deduction!==original.deduction && changes[id]?.reason!==taxReason) continue;
        changes[id]={gross:row.gross,deduction:item.deduction,basis:row.basis||'',reason:changes[id]?.reason||taxReason};
      }
      applied.push({employee_id:id,name:row.name,before:original.deduction,after:item.deduction});
    }
    return {...review,changes,applied};
  }

  function pendingTax(row) {
    return blank(row.tax_id) || blank(row.deduction);
  }

  function draftPayload(rows, month) {
    if (!rows.length) throw Error('급여 지급 대상자를 선택해 주세요.');
    const problems = inputIssues(rows,month);
    if (problems.length) throw Error('입력 필요 · '+problems.join(', '));
    return rows.map(row => {
      const gross = won(row.gross);
      const deduction = blank(row.deduction) ? null : won(row.deduction);
      if (gross < 0 || (deduction !== null && gross < deduction)) throw Error('지급합계와 실지급액을 확인해 주세요.');
      return {employee_id:row.employee_id,tax_id:taxId(row.tax_id)||null,gross,deduction,basis:settlementBasis(row)};
    });
  }
  const formTitle = month => month+' 급여대장(임금대장) · 세무 검토용';
  const details = ['기본급','주휴수당','월차수당','과세급여','비과세','총지급액',
    '국민연금','건강보험','장기요양보험','고용보험','소득세','지방소득세','공제계','실지급액',
    '급여계좌','비고','세무 사번','공제 참고액','기타 조정','확인'];

  // Formatting only. Slots 0–4 retain the plain export conventions for supporting sheets.
  const ledgerStyles = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="5">
  <numFmt numFmtId="176" formatCode="yyyy\-mm\-dd"/>
  <numFmt numFmtId="177" formatCode="0.000%"/>
  <numFmt numFmtId="178" formatCode="m/d"/>
  <numFmt numFmtId="179" formatCode="yy\.mm\.dd"/>
  <numFmt numFmtId="180" formatCode="0.0"/>
</numFmts>
<fonts count="13">
  <font><sz val="11"/><color rgb="FF000000"/><name val="맑은 고딕"/><family val="2"/><scheme val="minor"/></font>
  <font><b/><sz val="14"/><color rgb="FF003D3B"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><sz val="10"/><color rgb="FF606060"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><sz val="10"/><color rgb="FF000000"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><b/><sz val="10"/><color rgb="FF000000"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><sz val="9"/><color rgb="FF000000"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><sz val="9"/><color rgb="FF606060"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><sz val="8"/><color rgb="FF909090"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><sz val="9"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><b/><sz val="10"/><color rgb="FF003D3B"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><sz val="10"/><color rgb="FF303030"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/></font>
  <font><sz val="8"/><name val="맑은 고딕"/><family val="3"/><charset val="129"/><scheme val="minor"/></font>
</fonts>
<fills count="11">
  <fill><patternFill patternType="none"/></fill>
  <fill><patternFill patternType="gray125"/></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF003D3B"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFFFF6CC"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF8E4A1E"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFEDE7F6"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFE3F2FD"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF00A67E"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFFFD8B0"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFE2F0D9"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFFFC7CE"/></patternFill></fill>
</fills>
<borders count="2">
  <border><left/><right/><top/><bottom/><diagonal/></border>
  <border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1">
  <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
</cellStyleXfs>
<cellXfs count="51">
  <xf numFmtId="3" fontId="3" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="180" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="8" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right"/></xf>
  <xf numFmtId="180" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  <xf numFmtId="0" fontId="8" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right"/></xf>
  <xf numFmtId="178" fontId="8" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="center"/></xf>
  <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="179" fontId="4" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="4" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="4" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="180" fontId="4" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="4" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="4" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="4" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="3" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="4" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="9" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="179" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="180" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="9" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="4" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="179" fontId="4" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="4" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="3" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="3" fontId="5" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="6" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="177" fontId="5" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="9" fontId="5" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="176" fontId="5" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  <xf numFmtId="0" fontId="10" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  <xf numFmtId="0" fontId="11" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  <xf numFmtId="180" fontId="4" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="180" fontId="4" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="180" fontId="4" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="180" fontId="4" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="180" fontId="4" fillId="10" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1">
  <cellStyle name="Normal" xfId="0" builtinId="0"/>
</cellStyles>
</styleSheet>`;
  // Keep the saved amount unless the dated inputs reproduce it. Partial weeks
  // use prior-month weekdays only for qualification, never for base pay.
  const excelDate = iso => iso && Number.isFinite(Date.parse(iso)) ? Date.parse(iso)/86400000+25569 : null;
  function ledgerHours(r,days,dates,sundays,scheduled,expectedHours,holiday) {
    const paid=['근무 기록','확정 근무','정상 근무 보정','예정 근무','예정 연차','연차','유급휴일'];
    const time=(day,estimate=false)=>{
      if(!day || day.label==='휴무') return null;
      if(day.label==='결근') return 0;
      if(paid.includes(day.label)) return scheduled || (day.minutes>0 ? Math.round(day.minutes/0.6)/100 : day.label);
      return estimate && day.label==='확인 필요' ? scheduled : '확인';
    };
    const daily=dates.map(d=>time(days.get(d)));
    const sumHours=()=>daily.reduce((a,v)=>a+(typeof v==='number'?v:0),0);
    const pending=daily.filter(v=>v==='확인').length;
    // Only carry a provisional day already included in the saved estimate.
    if(scheduled && pending && sumHours()+pending*scheduled===expectedHours)
      daily.forEach((v,i)=>{if(v==='확인') daily[i]=scheduled;});
    const byDate=new Map(dates.map((d,i)=>[d,daily[i]]));
    const weeks=sundays.map(sun=>{
      let prior=0,priorHours=0,count=0,total=0;
      const columns=[];
      for(let offset=6;offset>=2;offset--){
        const date=new Date(Date.parse(sun)-offset*86400000).toISOString().slice(0,10);
        const current=byDate.has(date),value=current?byDate.get(date):time(days.get(date));
        if(current) columns.push(13+dates.indexOf(date));
        if(typeof value==='number' && value>0){
          count++;total+=value;
          if(!current){ prior++;priorHours+=value; }
        }
      }
      const end=excelDate(sun);
      const active=r.hired_on && excelDate(r.hired_on)<=end-6 && (!r.departed_on || excelDate(r.departed_on)>=end);
      return {end,prior,priorHours,columns,hours:active && count===5 && total>=15 ? total/5 : 0};
    });
    const live=!!scheduled && !!r.hired_on && r.fixed_week!==false && !daily.includes('확인') &&
      sumHours()===expectedHours && weeks.reduce((a,w)=>a+w.hours,0)===holiday;
    return {daily,weeks,live,scheduled,labels:dates.map(d=>days.get(d)?.label)};
  }

  function ledgerSettings(month,wages,rates) {
    const rows=[
      ['시급(원)',wages.size===1?[...wages][0]:null,wages.size>1?'여러 시급이 있어 직원별 산출 시급을 사용합니다.':'시급제 기본급과 주휴수당에 적용합니다.'],
      ...['national_pension','health_insurance','long_term_care','employment_insurance'].map((code,i)=>{
        const rate=rates?.find(r=>r.code===code)?.months?.[Number(month.slice(5))-1];
        return [['국민연금 요율(근로자)','건강보험 요율(근로자)','장기요양 요율','고용보험 요율(근로자)'][i],
          rate>0&&rate<=1?Number(rate):null,i===2?'건강보험료 대비 비율':'해당 월 ERP 기준입니다. 공란은 요율을 확인하세요.'];
      }),
      ['장기요양 경감률',0.3,'기존 양식 참고값입니다. 경감 여부를 확인한 뒤 적용하세요.'],
      ['만나이 기준일',excelDate(month+'-01'),'해당 월 1일 기준입니다.'],
      [],
      ['※ 보험료는 공단 고지액과 세무사 확인액을 우선합니다.']
    ];
    return {name:'설정',headers:['항목','값','비고'],rows,widths:[28,14,70],
      layout:{top:[['농업회사법인 태장(주) · 급여 설정 ('+month+' 요율)'],['노란칸은 입력값입니다. '+month+' 시트가 이 값을 참조합니다.'],[]],
        freeze:0,mergedRows:[],height:i=>i===0?20.25:16.5,formula:()=>null,
        style:(i,c)=>5+(i<4?[1,2,0,5][i]:i===12?35:c===0?20:c===2?31:i===4?30:i===9?33:i===10?34:32)}};
  }

  // Eligibility and contribution formulas mirror the supplied workbook. Leave
  // unknowns blank; never derive identifiers or import last month's amounts.
  function insuranceFormula(c,n,k,ref) {
    const birth='DATE(IF(VALUE(MID(C'+n+',8,1))>=3,2000,1900)+VALUE(LEFT(C'+n+',2)),VALUE(MID(C'+n+',3,2)),VALUE(MID(C'+n+',5,2)))';
    const age=date=>'IFERROR(DATEDIF('+birth+','+date+',"Y"),"")';
    if(c===7) return 'IF(LEN(C'+n+')<8,"",'+age('설정!$B$11')+')';
    if(c===10) return 'IF(G'+n+'="Y","N",IF(AND(G'+n+'="N",COUNT(H'+n+')),IF(H'+n+'>=60,"N","Y"),""))';
    if(c===11) return 'IF(OR(G'+n+'="Y",I'+n+'="N"),"N",IF(AND(G'+n+'="N",I'+n+'="Y"),"Y",""))';
    if(c===12) return 'IF(F'+n+'="임원","N",IF(OR(LEN(C'+n+')<8,D'+n+'=""),"",IFERROR(IF(DATEDIF('+birth+',D'+n+',"Y")>=65,"N","Y"),"")))';
    if(k===11) return 'IF(COUNT('+ref(10)+'),ROUNDDOWN('+ref(10)+'*0.1,-1),"")';
    if(k<6||k>9) return;
    const flag=['K','L','L','M'][k-6]+n, basis=k===9?ref(3):ref(-1);
    const rate='설정!$B$'+k;
    const factor=k===8?'*설정!$B$7*IF(J'+n+'="Y",1-설정!$B$10,1)':'';
    const extra=k===8?',설정!$B$7>0,OR(J'+n+'="N",AND(J'+n+'="Y",COUNT(설정!$B$10)))':'';
    return 'IF('+flag+'="N","",IF(AND('+flag+'="Y",COUNT('+basis+'),'+rate+'>0'+extra+'),ROUNDDOWN('+basis+'*'+rate+factor+','+(k===9?0:-1)+'),""))';
  }
  function formWorkbook(month,rows,cutoff,exporter,sheets,rates,identities) {
    // Keep identifiers out of the draft model, reply parser and auxiliary sheets.
    if (identities && (Object.keys(identities).length!==rows.length ||
        new Set(rows.map(r=>r.employee_id)).size!==rows.length)) throw Error('PAYROLL_ADVISER_ROSTER');
    const dates=[], sundays=[];
    for(let day=1;day<=Number(monthEnd(month).slice(-2));day++){
      const date=month+'-'+String(day).padStart(2,'0'), weekday=new Date(date).getUTCDay();
      if (!weekday) sundays.push(date);
      else if (weekday!==6) dates.push(date);
    }
    const label=date=>Number(month.slice(5))+'/'+Number(date.slice(-2));
    const headers=['순번','성명','주민등록번호','입사일','퇴사일\n(인사)','반','취득월','만 나이','건보 가입','요양 경감',
      '연금 공제','건보 공제','고용 공제',...dates.map(d=>label(d)+'\n'+'일월화수목금토'[new Date(d).getUTCDay()]),
      '유급 시간\n(주휴 제외)','결근 일수',...sundays.map((d,i)=>'주휴 W'+(i+1)+'\n'+label(d)),'주휴 시간','보수월액',...details];
    const start=headers.length-details.length;
    const wages=new Set(), schedules=[];
    const values=rows.map((r,i)=>{
      const basis=settlementBasis(r), days=new Map((r.days||[]).map(d=>[d.date,d]));
      const hourly=basis.match(/^예상 기본급 · 근무·연차 (\d+)일 \+ 유급휴일 (\d+)일 × 일 (\d+(?:\.\d+)?)시간 \/ 주휴 (\d+(?:\.\d+)?)시간 \/ 시급 (\d+)원/);
      const salary=basis.match(/^계약 월급 (\d+)원(?: \+ 식대 (\d+)원)? ·/);
      const hours=hourly?(+hourly[1]+ +hourly[2])*Number(hourly[3]):null;
      const holiday=hourly?Number(hourly[4]):null, rate=hourly?Number(hourly[5]):null;
      if (rate) wages.add(rate);
      const base=hourly?Math.round(hours*rate):salary?Number(salary[1]):null;
      const bonus=hourly?Math.round(holiday*rate):null, meal=salary?Number(salary[2]||0):null;
      const gross=blank(r.gross)?null:won(r.gross), deduction=blank(r.deduction)?null:won(r.deduction);
      const adjustment=base===null||gross===null?null:gross-base-bonus-meal;
      const warnings=dates.filter(d=>days.get(d)?.label==='확인 필요').map(d=>label(d)+' 확인');
      const schedule=ledgerHours(r,days,dates,sundays,hourly?Number(hourly[3]):null,hours,holiday);
      schedule.rate=rate;
      schedules.push(schedule);
      if (hourly && !schedule.live) warnings.push('저장 시간 유지 · 근태 대조');
      if (base===null || adjustment) warnings.push('지급 내역 확인');
      const acquired=r.hired_on?(r.hired_on.slice(0,7)===month && r.hired_on!==month+'-01'?'Y':'N'):null;
      const workHours=hourly?hours:schedule.daily.some(Number.isFinite)?schedule.daily.reduce((a,v)=>a+(Number(v)||0),0):null;
      const identity=identities?.[r.employee_id];
      if (identities && (!/^\d{6}-\d{7}$/.test(identity?.resident) ||
          (r.staff && !['오전반','오후반'].includes(identity.shift)))) throw Error('PAYROLL_ADVISER_ROSTER');
      const shift=identity && r.staff ? identity.shift.slice(0,2) : r.shift;
      return [i+1,r.name,identity?.resident??null,excelDate(r.hired_on),excelDate(r.departed_on),r.staff?shift:'임원',acquired,
        null,null,null,acquired==='Y'?'N':null,acquired==='Y'?'N':null,r.staff?null:'N',...schedule.daily,
        workHours,schedule.daily.filter(v=>v===0).length,...schedule.weeks.map(w=>schedule.live?w.hours:null),holiday,null,
        base,bonus,null,base===null||gross===null?null:gross-meal,meal,gross,...Array(6).fill(null),deduction,
        deduction===null||gross===null?null:gross-deduction,null,basis,r.tax_id,deduction,adjustment||null,warnings.join(' · ')];
    });
    const totals=Array(headers.length).fill(null);
    totals[1]='합계';
    totals[2]=values.length+'명 (임원 포함)';
    const hoursCol=13+dates.length;
    const totalColumn=c=>c>=hoursCol && c!==start-1 && (c<=start+13 || c===start+18);
    for(let c=hoursCol;c<headers.length;c++) {
      const numbers=values.map(v=>v[c]).filter(Number.isFinite);
      if(totalColumn(c) && numbers.length) totals[c]=numbers.reduce((a,b)=>a+b,0);
    }
    const footer=[[],[],
      ['■ 표기'],
      ['· 숫자는 급여 산정 시간입니다. 결근은 0, 근무 대상이 아닌 날은 빈칸입니다. 노란색은 입력란입니다.'],
      ['· 흰색은 정상·예정 근무, 파란색은 연차·예정 연차, 연두색은 유급휴일, 빨간색은 결근, 주황색은 확인 필요입니다. 원기록은 일자별 근태 시트를 참조하세요.'],
      ['· 취득월, 보험 가입과 경감 여부는 Y 또는 N을 입력하세요. 연금·건보·고용 공제 여부도 직접 입력할 수 있습니다.'],
      ['■ 이번 달 반영사항'],
      ['1) '+month+' 급여 초안 · '+cutoff+' 기준 · 예정 근무는 월말까지 정상 출근으로 가정합니다. 실제 근태는 변경되지 않습니다.'],
      ['2) 월초 주휴는 전월 평일을 포함하고 해당 월 일요일에 귀속합니다. 월급제는 근태 입력과 무관하게 계약 금액을 유지합니다.'],
      ['3) 확인 필요 일자는 저장된 산출 내역에 포함된 경우만 예상 시간으로 표시합니다. 저장 시간 유지 표시는 재산출 전 근태를 대조하세요.'],
      ['4) 주휴수당은 회신 시 기본급과 합산하고 비과세는 식대, 기타 조정은 기타수당으로 반영합니다.'],
      ['■ 세무사무실 확인 요청'],
      ['· 세무 사번과 모든 공제 내역을 확인하세요. 세부 공제를 입력하면 참고액을 대체합니다. 공제가 없으면 공제란에 숫자 0을 입력하세요.'],
      [identities ? '· 주민등록번호 포함 자료입니다. 세무사 전달 시 안전하게 보관하고 회신본에서는 주민등록번호를 지워 주세요.'
        : '· 보험료와 세금은 고지액을 우선합니다. 계산 후 저장해 회신하세요. 주민번호와 급여계좌는 입력하지 마세요.']];
    const totalIndex=4+values.length;
    const cover={name:month,headers,rows:[...values,totals],
      widths:[5,8,15,9,9,5,7,6,...Array(5).fill(5),...dates.map(()=>4.875),
        ...Array(3+sundays.length).fill(6.5),...Array(15).fill(10.5),27,60,18,14,14,29],
      layout:{
        top:[['농업회사법인 태장(주) · '+formTitle(month)],
          ['지급일 '+monthEnd(month)+' · 근태 기준일 '+cutoff+' · 월말까지 예정 근무는 만근 가정 · 공제는 입력분만 합산 · 미확정 · 이체용 사용 금지'],
          [...Array(12).fill(null),'기준일→',...dates.map(excelDate)]],
        freeze:11,footer,mergedRows:[1,2,...footer.flatMap((v,i)=>v.length?[totalIndex+2+i]:[])],
        height:i=>i===0?20.25:i===3?51.95:i===totalIndex?27:16.5,
        style(i,c){
          // Five initial style slots belong to the common table writer.
          if(i<4) return 5+[38,40,c<13?3:4,5][i];
          if(i===totalIndex) return 5+(totalColumn(c)?29:5);
          if(i>totalIndex) return 5+(String(footer[i-totalIndex-1][0]).startsWith('■')?36:39);
          const k=c-start, row=rows[i-4], staff=row.staff, time=schedules[i-4];
          if(c<13) return 5+(staff?[19,20,20,21,21,19,10,19,10,10,11,11,11]:[7,8,8,9,9,7,10,7,10,10,11,11,11])[c];
          if(c<hoursCol){
            const label=time.labels[c-13];
            if(label==='확인 필요') return 5+42;
            if(label==='결근') return 50;
            if(label==='유급휴일') return 49;
            if(['예정 연차','연차'].includes(label)) return 5+41;
          }
          if(k< -1) return 5+(staff?22:12);
          if(k===-1||k===10||k===16||k===18||(!time.scheduled&&k===0)||(!staff&&k===4)) return 5+13;
          if(k===13) return 5+16;
          if(k===14) return 5+(staff?24:17);
          if(k===15||k===19) return 5+(staff?25:18);
          return 5+(staff?23:14);
        },
        formula(i,c,col){
          if(i<4||i>totalIndex) return;
          const k=c-start,n=i+1,ref=j=>col(start+j)+n;
          if(i===totalIndex){
            if(c===2) return 'COUNTA(B5:B'+i+')&"명 (임원 포함)"';
            if(totalColumn(c)){
              const range=col(c)+'5:'+col(c)+i;
              return 'IF(COUNT('+range+'),SUM('+range+'),"")';
            }
            return;
          }
          const {live,weeks,scheduled}=schedules[i-4],range='N'+n+':'+col(hoursCol-1)+n;
          if(c===hoursCol+1) return 'COUNTIF('+range+',0)';
          if(c===hoursCol && (live||(!scheduled && values[i-4][c]!=null))) return 'SUM('+range+')';
          if(live && c>=hoursCol+2 && c<start-2){
            const {columns,prior,priorHours,end}=weeks[c-hoursCol-2];
            const span=columns.length?col(columns[0])+n+':'+col(columns.at(-1))+n:null;
            const count=span?'COUNTIF('+span+',">0")+'+prior:String(prior);
            const hours=span?'(SUM('+span+')+'+priorHours+')':String(priorHours);
            return 'IF(AND(COUNT(D'+n+'),D'+n+'<='+(end-6)+',OR(E'+n+'="",E'+n+'>='+end+'),'+count+'=5,'+hours+'>=15),'+hours+'/5,0)';
          }
          if(live && k===-2) return 'SUM('+col(hoursCol+2)+n+':'+ref(-3)+')';
          if(live && (k===0||k===1)){
            const hourly=wages.size===1?'설정!$B$5':String(schedules[i-4].rate);
            return 'ROUND('+(k===0?col(hoursCol)+n:ref(-2))+'*'+hourly+',0)';
          }
          if(k===3) return 'IF(COUNT('+ref(0)+'),SUM('+ref(0)+':'+ref(2)+','+ref(18)+'),"")';
          if(k===5 && values[i-4][c]!=null && values[i-4][start]!=null)
            return 'IF(COUNT('+ref(3)+'),SUM('+ref(3)+':'+ref(4)+'),"")';
          if(k===12) {
            const range=ref(6)+':'+ref(11);
            return 'IF(COUNT('+range+'),SUM('+range+'),IF(COUNT('+ref(17)+'),'+ref(17)+',""))';
          }
          if(k===13) return 'IF(COUNT('+ref(5)+','+ref(12)+')=2,'+ref(5)+'-'+ref(12)+',"")';
          return insuranceFormula(c,n,k,ref);
        }
      }};
    return exporter.buildTableWorkbookXlsx(sheets,{cover,settings:ledgerSettings(month,wages,rates),styles:ledgerStyles});
  }

  function parseForm(matrix,month) {
    if(matrix[0]?.[0]!=='농업회사법인 태장(주) · '+formTitle(month) ||
      !String(matrix[1]?.[0]).startsWith('지급일 '+monthEnd(month)+' ·')) throw Error('회신 급여월과 지급일을 확인해 주세요.');
    const header=matrix[3]||[], start=header.indexOf('기본급');
    if(start<1||header[1]!=='성명'||!details.every((h,i)=>header[start+i]===h)) throw Error('회신 열 순서를 확인해 주세요.');
    const result=[],seen=new Set();
    for(const [index,row] of matrix.slice(4).entries()){
      if(row && /^(■ |· |[1-4]\) )/.test(String(row[0])) && !row.slice(1).some(v=>!blank(v))) continue;
      if(!row?.some(v=>!blank(v)) || (blank(row[0]) && row[1]==='합계')) continue;
      const name=String(row[1]??'').trim(), at=k=>row[start+k], tax_id=taxId(at(16));
      const fail=msg=>{throw Error('세무사 회신 '+(index+5)+'행 · '+msg);};
      if(!name||!/^\d{1,16}$/.test(compact(at(16)))||seen.has(tax_id)) fail('성명·세무 사번 및 중복 확인');
      seen.add(tax_id);
      if([6,7,8,9,10,11].every(k=>blank(at(k)))) fail('공제 내역이 비어 있습니다. 무공제는 0원을 입력하세요.');
      const amount=k=>won(at(k),true);
      const gross=won(at(5)), deduction=won(at(12)), net=won(at(13));
      if(blank(at(0))||blank(at(3))||amount(0)+amount(1)+amount(2)+amount(18)!==won(at(3))||
         amount(3)+amount(4)!==gross||gross-deduction!==net) fail('지급 항목과 계산 결과 확인');
      // The existing tax reply schema includes weekly pay in basic pay.
      const earnings=[['기본급',amount(0)+amount(1)],['월차수당',amount(2)],['식대',amount(4)],['기타수당',amount(18)]]
        .map(([label,amount])=>({label,amount})).filter(v=>v.amount);
      const deductions=details.slice(6,12).map((label,j)=>({label,amount:amount(6+j)})).filter(v=>v.amount);
      if(deduction!==sum(deductions)||gross!==sum(earnings)) fail('공제 내역과 합계 확인');
      result.push({tax_id,name,gross,deduction,net,earnings,deductions});
    }
    if(!result.length) throw Error('세무사 회신에 직원이 없습니다.');
    return result;
  }

  function adviserWorkbook(month, rows, cutoff, exporter, rates) {
    if (!rows.length || cutoff?.slice(0,7)!==month) throw Error('지급 대상과 근태 기준일을 확인해 주세요.');
    const issues = inputIssues(rows, month);
    if (issues.length) throw Error('입력 필요 · '+issues.join(', '));
    const values = rows.map(r => {
      const gross = won(r.gross);
      const deduction = blank(r.deduction) ? null : won(r.deduction);
      if (gross < 0 || (deduction !== null && deduction > gross)) throw Error(r.name+' 지급액을 확인해 주세요.');
      const pending = [blank(r.tax_id)?'사번':'', deduction===null?'공제':''].filter(Boolean);
      return [r.employee_id,taxId(r.tax_id),r.name,r.staff?'직원':'임원',gross,deduction,
        deduction===null?null:gross-deduction,settlementBasis(r),r.hired_on,
        pending.length?pending.join('·')+' 요청':''];
    });
    return formWorkbook(month,rows,cutoff,exporter,[{
      name:'세무사 검토용',title:month+' 급여대장 · 세무사 검토용 (미확정)',
      note:'근태 기준일 '+cutoff+' · 월말 예상액 · 공제 및 실지급액은 참고용 · 빈칸은 미정 · 이체용 사용 금지',
      headers:[...draftHeaders,'입사일','세무사 확인'],rows:values,widths:[16,12,13,10,15,15,15,72,15,20]
    }],rates);
  }

  function draftWorkbook(month, draft, version, exporter, rates, identities = null) {
    const workDates = [...new Set(draft.rows.flatMap(row => row.days.map(day => day.date)))].sort();
    return formWorkbook(month,draft.rows,draft.cutoff,exporter,[
      { name: '급여대장 초안', title: month + ' 급여대장 초안', note: `지급일 ${monthEnd(month)} · 근태 기준일 ${draft.cutoff} · 버전 ${version}`+(draft.rows.some(pendingTax)?' · 미정 항목은 빈칸 · 이체용 사용 금지':''),
        headers: draftHeaders,
        rows: draft.rows.map(row => [row.employee_id,row.tax_id,row.name,row.staff ? '직원' : '임원',row.gross,row.deduction,blank(row.deduction)?null:row.gross-row.deduction,settlementBasis(row)]),
        widths: [17,14,15,12,16,16,16,46] },
      { name: '일자별 근태', title: month + ' 월중 근태', note: '괄호 안 숫자는 분 단위입니다. 예정과 근태 확인 필요를 구분했습니다.',
        headers: ['ERP 사번','성명',...workDates],
        rows: draft.rows.map(row => {
          const byDate = new Map(row.days.map(day => [day.date,day]));
          return [row.employee_id,row.name,...workDates.map(date => {
            const day = byDate.get(date);
            return day ? day.label + (day.minutes == null ? '' : ` (${day.minutes})`) : '';
          })];
        }), widths: [17,15,...workDates.map(() => 19)] },
    ],rates,identities);
  }

  function incentiveWorkbook(month, latest, publication, exporter) {
    const draft = latest?.draft;
    if (!latest?.confirmed_at || !latest.id || latest.id !== publication?.id ||
        latest.revision !== publication.revision || latest.payroll_month !== month+'-01' ||
        !draft?.cutoff?.startsWith(month+'-') || !Array.isArray(draft.rows) || !Array.isArray(publication.slips) || !publication.slips.length) {
      throw new Error('선택한 월의 최신 급여 확정본과 직원 명세서를 확인해 주세요.');
    }
    // Slips exclude directors. Match each staff member once, including namesakes.
    const staff = draft.rows.filter(r=>r.staff && !isReviewAccount(r));
    const byId = new Map(staff.map(r=>[r.employee_id,r]));
    const slips = publication.slips.filter(r=>!isReviewAccount(r));
    const mismatch = '확정 명세서와 근태 자료의 사번·이름·인원을 확인해 주세요.';
    if (!staff.length || byId.size !== staff.length || slips.length !== staff.length) throw new Error(mismatch);
    const differences = latest.review?.attendance?.differences;
    const rows = slips.map(({employee_id:id,name,gross})=>{
      const source = byId.get(id);
      if (!id || !name || source?.name !== name || !Array.isArray(source.days) || !Number.isSafeInteger(gross) || gross < 0) throw new Error(mismatch);
      byId.delete(id);
      const days = source.days.filter(day=>day.date.startsWith(month+'-'));
      if (new Set(days.map(d=>d.date)).size !== days.length) throw new Error('중복된 근태 날짜를 확인해 주세요.');
      const flags = [];
      if (!days.length) flags.push('근태 자료 없음');
      if (!Array.isArray(differences)) flags.push('근태 대조 미확인');
      else if (differences.some(d=>d.employee_id === id && d.date?.startsWith(month+'-'))) flags.push('근태 변경');
      if (source.settlement) flags.push('전월 정산 확인');
      const count = label => days.length ? days.filter(d=>d.label===label).length : null;
      return [id,name,gross,count('확정 근무'),count('근무 기록'),
        days.length ? days.filter(d=>d.label.startsWith('예정')).length : null,count('확인 필요'),
        flags.join(' · '),null,null];
    });
    return exporter.buildTableWorkbookXlsx([{
      name:'장려금 검토', title:month+' 고용장려금 신청 증빙 초안 · 급여 확정 v'+latest.revision,
      note:'근태 기준일 '+draft.cutoff+' · 근무일 수는 급여 초안 기준입니다. 지급 대상과 신청액은 증빙 대조 후 직접 작성하세요.',
      headers:['ERP 사번','성명','확정 지급총액(원)','확정 근무(일)','근무 기록(일)','예정 근무·연차(일)','확인 필요(일)','확인 사항','신청 대상 / 제외','신청액(원)'],
      rows, widths:[17,16,22,17,17,22,17,42,20,18]
    }]);
  }

  // Only server-confirmed records count as final. The published version can
  // remain available while a newer draft is being reconciled.
  function payTotals(rows) {
    let gross = 0, deduction = 0, invalid = 0;
    for (const row of rows) {
      try {
        const g = won(row.gross), d = won(row.deduction);
        if (g < 0 || g < d || (row.net != null && won(row.net) !== g-d)) {
          invalid++;
          continue;
        }
        gross += g;
        deduction += d;
      } catch { invalid++; }
    }
    return invalid || !rows.length ? {invalid} : {invalid,gross,deduction,net:gross-deduction};
  }

  // Only compare identified employees from ERP. An uploaded ledger may lack IDs.
  function payChanges(current, previous) {
    const before = new Map(previous.map(r => [r.employee_id,r]));
    if (before.size !== previous.length || new Set(current.map(r=>r.employee_id)).size !== current.length ||
        [...current,...previous].some(r=>!r.employee_id)) return null;
    const changes = [];
    for (const row of current) {
      const old = before.get(row.employee_id);
      before.delete(row.employee_id);
      const now = payTotals([row]), prior = old && payTotals([old]);
      if (!old || now.invalid || prior.invalid || now.gross !== prior.gross || now.deduction !== prior.deduction) {
        changes.push({name:row.name,kind:!old?'당월만':now.invalid || prior.invalid?'금액 확인':'금액 변동',prior,now});
      }
    }
    for (const row of before.values()) changes.push({name:row.name,kind:'전월만',prior:payTotals([row])});
    return changes;
  }

  function payrollProgress({latest,publication,month,selected,loaded,stale,editing,review,pendingFile,revisionStarted}) {
    const slips = publication?.slips || [];
    const issued = slips.filter(row => publication.issued?.[row.employee_id]).length;
    const confirmed = Boolean(latest?.confirmed_at) && !revisionStarted;
    const older = publication && (revisionStarted || latest?.id !== publication.id);
    const pending = selected.filter(row => {
      const days = attendanceSummary(row.days || [],month);
      return days.pending || days.priorPending;
    }).length;
    const differences = !confirmed && latest && review?.reply && !revisionStarted
      ? compare(reviewRows(latest.draft.rows,review),review.reply)
        .filter(row => row.status !== '일치').length : 0;
    const stage = (label,status,tone='wait') => ({label,status,tone});
    return [
      stale ? stage('근태 확인','다시 조회','alert') :
        !loaded ? stage('근태 확인','출근부 조회','ready') :
        pending ? stage('근태 확인',pending+'명 확인 필요','alert') :
        stage('근태 확인',selected.length+'명 선택',selected.length?'done':'wait'),
      editing || revisionStarted ? stage('급여 초안','작성 중','partial') :
        latest ? stage('급여 초안','v'+latest.revision+' 저장','done') : stage('급여 초안','대기'),
      !latest || revisionStarted ? stage('세무사 전달','저장 대기') :
        latest.review?.reply?.length || confirmed ? stage('세무사 전달','회신 기록 있음','done') :
        stage('세무사 전달','전달 확인','ready'),
      confirmed ? stage('회신·확정','v'+latest.revision+' 확정','done') :
        !latest || revisionStarted ? stage('회신·확정','초안 대기') :
        pendingFile ? stage('회신·확정','파일 선택 중','partial') :
        differences ? stage('회신·확정',differences+'건 확인 필요','alert') :
        review ? stage('회신·확정','대조 중','partial') : stage('회신·확정','회신 대기','ready'),
      confirmed ? stage('급여 지급','이체 별도 확인','ready') : stage('급여 지급','확정 대기'),
      !publication ? stage('명세서 교부','확정 대기') :
        stage('명세서 교부',(older?'이전 v'+publication.revision+' · ':'')+
          (slips.length?issued+'/'+slips.length+'명 교부':'대상 없음'),
          older?'partial':!slips.length?'wait':issued===slips.length?'done':issued?'partial':'ready')
    ];
  }

  const api = { bankPlan, transferWorkbook, applyReplyDeductions, retainedCorrections, reviewRows, draftPayload, pendingTax, progressRows, restoreProgress, settlementBasis, forecast, inputIssues, decide, previewPriorLedger, inDraftOrder, payTotals, payChanges, payrollProgress, parseTaxLedger, parsePriorTaxLedger, confirmedReference, prepareDraftRows, isReviewAccount,
    draftFields, attendanceSummary, previousMonth, compare, monthEnd, won, compact, taxId, draftWorkbook, adviserWorkbook, incentiveWorkbook };
  root.TaejangMonthEndPayrollCore = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
