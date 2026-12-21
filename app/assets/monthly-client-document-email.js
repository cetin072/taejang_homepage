/* Pure monthly client mail template. The caller owns authorization and calculation. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MonthlyClientDocumentEmail = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
  const numberFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 20 });
  const educationLabels = Object.freeze({
    outdoor: '야외 현장 안전교육',
    indoor: '실내 안전교육(영상 교육)',
  });

  function requiredText(value, field) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`INVALID_${field}`);
    return value.trim();
  }

  function number(value, field, integer = true) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0
      || (integer && !Number.isSafeInteger(value))) throw new Error(`INVALID_${field}`);
    return numberFormat.format(value);
  }

  function dateLabel(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('INVALID_SERVICE_DATE');
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value
      || date.getUTCFullYear() < 1) throw new Error('INVALID_SERVICE_DATE');
    return `${date.getUTCFullYear()}년 ${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일(${weekdays[date.getUTCDay()]})`;
  }

  function activityParagraph(safetyEducation, programs = []) {
    const education = educationLabels[safetyEducation === 'indoor_video' ? 'indoor' : safetyEducation];
    if (!education) throw new Error('INVALID_SAFETY_EDUCATION');
    if (!Array.isArray(programs)) throw new Error('INVALID_PROGRAMS');
    const enabled = programs.filter(program => {
      if (!program || typeof program.enabled !== 'boolean') throw new Error('INVALID_PROGRAM_ENABLED');
      return program.enabled;
    });
    const names = enabled.map(program => requiredText(program.name, 'PROGRAM_NAME'));
    if (!names.length) return `지역사회 환경정화 용역과 ${education}을 수행했습니다.`;
    const activities = names.join(', ');
    const finalCode = names[names.length - 1].charCodeAt(names[names.length - 1].length - 1);
    const particle = finalCode >= 0xAC00 && finalCode <= 0xD7A3 && (finalCode - 0xAC00) % 28 === 0 ? '를' : '을';
    const outcome = names.includes('환경보호 캠페인 버스킹')
      ? '지역사회 환경정화와 시민 대상 인식 개선 활동을 같이 수행했습니다.'
      : '지역사회 환경정화와 추가 프로그램을 함께 수행했습니다.';
    return `이번 회차에는 ${education}과\n${activities}${particle} 함께 진행하여,\n${outcome}`;
  }

  function generate({ monthly, company, calculation, includePhotos = true } = {}) {
    if (!monthly || !company || !calculation) throw new Error('MISSING_DOCUMENT_DATA');
    if (typeof includePhotos !== 'boolean') throw new Error('INVALID_INCLUDE_PHOTOS');
    const yearMonth = requiredText(monthly.yearMonth, 'YEAR_MONTH');
    if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) throw new Error('INVALID_YEAR_MONTH');
    const [year, month] = yearMonth.split('-').map(Number);
    const companyId = requiredText(company.id, 'COMPANY_ID');
    const companyName = requiredText(company.name, 'COMPANY_NAME');
    if (calculation.yearMonth !== yearMonth || calculation.companyId !== companyId) {
      throw new Error('CALCULATION_DOCUMENT_MISMATCH');
    }
    if (calculation.errors !== undefined
      && (!Array.isArray(calculation.errors) || calculation.errors.length)) throw new Error('INVALID_CALCULATION');
    const totalCredit = number(calculation.totalCredit, 'TOTAL_CREDIT');
    const equityRate = number(calculation.equityRate, 'EQUITY_RATE', false);
    if (calculation.equityRate > 100) throw new Error('INVALID_EQUITY_RATE');
    const appliedHeadcount = number(calculation.appliedHeadcount, 'APPLIED_HEADCOUNT');
    const supplyAmount = number(calculation.supplyAmount, 'SUPPLY_AMOUNT');
    const vatIncludedAmount = number(calculation.vatIncludedAmount, 'VAT_INCLUDED_AMOUNT');
    const unitPrice = number(calculation.unitPrice, 'UNIT_PRICE');
    const serviceDate = (monthly.serviceDates === undefined ? [monthly.serviceDate] : monthly.serviceDates).map(dateLabel).join(' / ');
    if (!serviceDate) throw new Error('INVALID_SERVICE_DATES');
    const location = requiredText(monthly.serviceLocation, 'SERVICE_LOCATION');
    const activity = activityParagraph(monthly.safetyEducation, monthly.programs);
    const attachmentDisplayName = company.attachmentDisplayName === undefined
      ? companyName : requiredText(company.attachmentDisplayName, 'ATTACHMENT_DISPLAY_NAME');
    const attachmentLabel = company.attachmentLabel === undefined
      ? `${String(year).slice(2)}년 ${month}월 장애인 고용산입 현황 및 용역비 안내_${attachmentDisplayName}`
      : requiredText(company.attachmentLabel, 'ATTACHMENT_LABEL');
    if (/[\r\n]/.test(attachmentLabel) || !attachmentLabel.includes(String(month)) || !attachmentLabel.includes(attachmentDisplayName)) {
      throw new Error('INVALID_ATTACHMENT_LABEL');
    }
    const attachments = [`1. ${attachmentLabel} 1부`];
    if (includePhotos) attachments.push(`2. ${month}월 현장 사진자료 압축파일 1건`);
    const photoParagraph = includePhotos
      ? '\n\n현장 사진은 압축파일로 함께 보내드립니다.\n귀사 ESG 활동 자료로 활용하실 수 있으며,\n별도 홍보 연계가 필요하시면 말씀해 주시기 바랍니다.'
      : '';
    const subject = `[태장] ${year}년 ${month}월 장애인 고용산입 현황 및 용역 수행 자료 송부`;
    const body = `안녕하십니까.
농업회사법인 태장 주식회사 김형철 전무이사입니다.

${year}년 ${month}월분 장애인 고용산입 현황과 용역비 안내,
그리고 ${month}월 용역 수행 결과를 송부드립니다.

1. 고용산입 인원

당사 총 산입 ${totalCredit}명에
귀사 지분율 ${equityRate}%를 적용하여
귀사에 인정되는 고용산입 인원은 ${appliedHeadcount}명입니다.

2. ${month}월분 용역비

공급가액 ${supplyAmount}원(부가가치세 별도),
합계 ${vatIncludedAmount}원입니다.
1인당 단가 ${unitPrice}원 × 산입 ${appliedHeadcount}명 기준입니다.

3. 용역 수행

${serviceDate}
${location}에서 수행하였습니다.

${activity}${photoParagraph}

[첨부]
${attachments.join('\n')}

세금계산서는 별도 발행할 예정이며,
품목 표기나 발행 시기에 요청사항이 있으시면
회신 주시기 바랍니다.

감사합니다.`;
    return { subject, body, companyId, companyName, yearMonth, attachments };
  }

  function performed(row, date) {
    const place = row.place.trim();
    const detail = row.detail.trim();
    const intro = dateLabel(date) + ' ' + place + '에서 수행하였습니다.';
    // Only rewrite the familiar safety briefing + cleanup wording. Keep custom work intact.
    const work = detail.replace(/^태장 본사에서(?: 실시하는)? 실내 안전교육(?:을 실시한 뒤(?: 현장으로 이동하여)?)?[,，]?\s*/, '');
    const education = work !== detail ? '태장 본사에서 실내 안전교육을 실시한 뒤, ' : '';
    if (/환경\s*정[화비]/.test(row.title) && /일원\s+(?:폐기물 수거 및 )?환경\s*정화$/.test(work)) {
      const area = work.replace(/^창원\s+/, '').replace(/\s*(?:폐기물 수거 및 )?환경\s*정화$/, '');
      const action = work.includes('폐기물 수거') ? '폐기물 수거와 환경정화' : '환경정화';
      return intro + '\n' + education + (area ? area + '의 ' : '') + action + '를 진행했습니다.';
    }
    return intro + '\n' + [row.title, detail].filter(Boolean).join(' — ');
  }

  function dispatch({ monthly, company, calculation: c, options, documents, includePhotos = false,
    includeInvoice = true, priorNotice = false }) {
    const { year, month } = monthly;
    if (c.companyId !== company.id || c.yearMonth !== year + '-' + String(month).padStart(2, '0'))
      throw new Error('CALCULATION_DOCUMENT_MISMATCH');
    const evidence = documents.includes('evidence');
    const actual = documents.includes('report') && !evidence;
    const quote = documents.includes('quote') && !evidence;
    const names = { notice: '공문', quote: '견적서', report: '용역 수행 결과보고서', evidence: '고용산입 증빙' };
    const label = documents.map(key => names[key]).join('·');
    const period = year + '년 ' + month + '월분';
    const attachments = ['1. ' + String(year).slice(2) + '년 ' + month + '월 ' + label + '_' + company.key + ' 1부'];
    const introduction = evidence ? '고용산입 증빙자료와 앞서 보내드린 공문, 견적서 및 용역 수행 결과보고서를 함께 송부드립니다.'
      : actual && quote && !documents.includes('notice') ? '용역 견적서와 ' + month + '월 용역 수행 결과를 송부드립니다.'
      : actual && documents.length === 1 ? '용역 수행 결과보고서를 송부드립니다.'
      : documents.join() === 'notice,quote' ? '장애인 고용산입 현황 및 용역비 안내 공문과 견적서를 송부드립니다.'
      : label + (documents.at(-1) === 'notice' ? '을' : '를') + ' 송부드립니다.';
    const sections = ['안녕하십니까.\n농업회사법인 태장 주식회사 김형철 전무이사입니다.',
      period + ' ' + introduction];
    const rate = company.share.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 10 });
    const basis = '당사 총 산입 ' + c.totalCredit + '명에 귀사 지분율 ' + rate + '%를 적용하면 ';
    const count = c.appliedHeadcount + '명';
    const credit = c.reduced
      ? basis + c.calculatedHeadcount + '명이나,\n귀사와 별도 합의한 산입한도에 따라 귀사에 인정되는 고용산입 인원은 ' + count + '입니다.'
      : '당사 총 산입 ' + c.totalCredit + '명에 귀사 지분율 ' + rate + '%를 적용하여\n귀사에 인정되는 고용산입 인원은 ' + count + '입니다.';
    let reference = '';
    if (actual && priorNotice && !documents.includes('notice') && options.noticeDate) {
      const day = dateLabel(options.noticeDate).replace(/^\d+년 /, '').split('(')[0];
      reference = '\n(' + day + ' 공문으로 안내드린 내용과 같습니다.)';
    }
    sections.push('1. 고용산입 인원\n' + credit + reference);
    const won = value => number(value, 'AMOUNT') + '원';
    sections.push('2. ' + month + '월분 용역비\n공급가액 ' + won(c.supplyAmount) + '(부가가치세 별도), 합계 ' +
      won(c.totalAmount) + '입니다.\n1인당 단가 ' + won(c.unitPrice) + ' × 산입 ' + count + ' 기준입니다.');
    if (!evidence) {
      if (actual && (!options.actual || options.actual !== options.confirmedActual))
        throw new Error('실제 수행일과 내용을 확인해 주세요.');
      const activities = actual ? options.completedActivities : monthly.activities;
      const dates = actual ? options.actual.split(',').map(d => d.trim()) : monthly.perfDates || [monthly.perfDate];
      const schedule = activities ? activities.map((row, i) => actual ? performed(row, dates[i]) :
        dateLabel(row.date) + ' ' + row.place + ' · ' + row.title + '\n' + row.detail).join('\n')
        : dates.map(dateLabel).join(' / ') + ' ' + monthly.place + '\n' + options.work;
      sections.push('3. 용역 수행' + (actual ? '' : ' 예정 일정') + '\n' + schedule.trim() +
        (actual && options.safetySummary ? '\n' + options.safetySummary : ''));
      if (!actual) sections.push('용역 수행 후 결과보고서를 별도로 보내드리겠습니다.');
    }
    if (actual && includePhotos) {
      sections.push('현장 사진은 압축파일로 함께 보내드립니다.\n귀사 ESG 활동 자료로 활용하실 수 있으며,\n별도 홍보 연계가 필요하시면 말씀해 주시기 바랍니다.');
      attachments.push('2. ' + month + '월 현장 사진자료 압축파일 1건');
    }
    sections.push('[첨부]\n' + attachments.join('\n'));
    if (includeInvoice && (quote || actual)) {
      const item = options.item?.trim();
      const itemLine = quote && item ? '견적서 품목은 이번 회차 용역 내용에 맞춰 ‘' + item + '’으로 기재했습니다.\n'
        : item && item !== '정기 용역' ? '이번 회차 용역 품목은 ‘' + item + '’입니다.\n' : '';
      sections.push('세금계산서는 별도 발행할 예정이며,\n' + itemLine +
        '품목 표기나 발행 시기에 요청사항이 있으시면 회신 주시기 바랍니다.');
    }
    sections.push('감사합니다.');
    const advance = documents.length === 2 && documents.includes('notice') && quote;
    const topic = evidence ? '장애인 고용산입 증빙자료 송부'
      : advance ? '장애인 고용산입 현황 및 용역비 안내'
      : label + ' 송부';
    return { subject: '[태장] ' + year + '년 ' + month + '월 ' + topic, body: sections.join('\n\n'), attachments };
  }

  return Object.freeze({ dispatch, generate, dateLabel, activityParagraph });
});
