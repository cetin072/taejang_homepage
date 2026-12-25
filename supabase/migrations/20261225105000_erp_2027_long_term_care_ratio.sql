-- Store the multiplier after the ratio rounding required by Article 9(1).
update public.payroll_statutory_rate_rules
set ratio_numerator = 0.1390,
    ratio_denominator = 1,
    source_ref = 'https://www.korea.kr/briefing/pressReleaseView.do?newsId=156794935',
    note = '2027 소득 대비 장기요양보험료율 0.9994%(0.009994), 건강보험료율 7.19%(0.0719). 노인장기요양보험법 제9조제1항에 따라 두 요율의 비율을 소수점 이하 다섯째 자리에서 반올림한 13.90%를 건강보험료에 곱하고 10원 미만을 절사.'
where rate_code = 'long_term_care'
  and effective_from = date '2027-01-01';
