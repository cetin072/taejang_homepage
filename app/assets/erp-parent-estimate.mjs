// 영업 자리에서 함께 보는 1분 제안 계산. 의무 인원·부담금·단가 식은 정원 계산기와 같은 것을 쓴다.
import { obligation } from './parent-capacity-cost.mjs';
import { dutyRate, levy, minimumHourly, PAR, priceAt } from './parent-capacity-core.mjs';

// shortcut: monthly-client-documents.js의 부담기초액·연계 비율 70%를 옮겨 적었다. 2028년 고시가 나오면 두 곳을 함께 갱신한다.
export const BASE = Object.freeze({ 2026:1295000, 2027:1342000 });
const LINK_RATE = 70;

export function estimate({ staff, employed, want, year, credit = 0, capital = 0 }) {
  const rate = dutyRate(`${year}-01`), base = BASE[year];
  const { before:required, need:shortage } = obligation(staff, 0, employed, rate);
  const people = want ?? shortage;
  const common = { staff, base, rate, minimumMonthly:minimumHourly(year) * 209 };
  const now = levy({ ...common, employed }), after = levy({ ...common, employed:employed + people });
  const price = priceAt({ base, rate:LINK_RATE }), fee = people * price;
  // 산입 인원 = 태장 산정 인원 × 지분율(끝수 버림). 필요한 인원이 나오는 최소 지분을 0.01% 단위로 올린다.
  const pct = people > 0 && people <= credit ? Math.ceil(people * 10000 / credit) / 100 : null;
  // 신주 발행(증자) 기준: 새 출자금 ÷ (지금 자본금 + 새 출자금) = 지분율.
  // 0.01% 단위 정수로 나눠 끝수 오차로 1,000원이 더 붙지 않게 한다.
  const points = Math.round(pct * 100);
  const investment = pct !== null && pct < 100 && capital > 0 ? Math.ceil(capital * points / (10000 - points) / PAR) * PAR : null;
  return { rate, required, shortage, people, price, now, after, saving:now - after, fee, net:now - after - fee, pct, investment };
}

const STORE = 'erp-parent-estimate';
const won = value => Math.round(value).toLocaleString('ko-KR') + '원';
const signed = value => (value > 0 ? '+' : '') + won(value);
const count = control => control.value === '' || !control.validity.valid ? undefined : Number(control.value);

export function openEstimate(item, { el, field, input, select, openDialog, today }) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE)) || {}; } catch { /* 저장소를 못 쓰면 빈 가정으로 시작한다. */ }
  const number = (name, value, attrs = {}) => input({ type:'number', name, min:0, step:1, inputmode:'numeric', value:value ?? '', ...attrs });
  const staff = number('staff', item?.employee_count);
  const employed = number('employed');
  const want = number('want', '', { placeholder:'비우면 부족 인원' });
  const credit = number('credit', saved.credit);
  const capital = number('capital', saved.capital);
  // 다음 달이 속한 해를 먼저 고른다.
  const next = Number(today.slice(0, 4)) + (today.slice(5, 7) === '12' ? 1 : 0);
  const year = select('year', Object.keys(BASE).map(key => [key, key + '년']), String(next in BASE ? next : Math.max(...Object.keys(BASE))));
  const results = el('div', { class:'ppl-estimate-result', 'aria-live':'polite' });
  const card = (title, main, ...lines) => el('section', {}, el('h4', { text:title }), el('b', { text:main }),
    ...lines.filter(Boolean).map(text => el('p', { text })));

  function render() {
    if ([staff, employed, want].some(control => !control.validity.valid)) {
      results.replaceChildren(el('p', { class:'ppl-error', role:'alert', text:'숫자는 0 이상의 정수로 적어 주세요.' }));
      return;
    }
    const values = { staff:count(staff), employed:count(employed), want:count(want), year:Number(year.value), credit:count(credit), capital:count(capital) };
    if (!(values.staff > 0) || values.employed === undefined) {
      results.replaceChildren(el('p', { class:'ppl-hint', text:'상시근로자와 현재 장애인 고용 인원을 적으면 바로 계산합니다. 없으면 0을 적으세요.' }));
      return;
    }
    const r = estimate(values);
    results.replaceChildren(el('div', { class:'ppl-estimate-cards' },
      card('① 의무 고용', `${r.required}명`, `상시 ${values.staff}명 × ${r.rate}%`, `지금 부족 ${r.shortage}명`),
      card('② 부담금 절감', `월 ${won(r.saving)}`, `연 ${won(r.saving * 12)}`, `월 ${won(r.now)} → ${won(r.after)}`,
        values.staff < 100 && '상시 100명 미만은 부담금 납부 대상이 아닙니다.'),
      card('③ 월 용역비', won(r.fee), `${r.people}명 × ${won(r.price)} · VAT 별도`, `절감 − 용역비 = 월 ${signed(r.net)}`,
        r.people > r.shortage && `부족 인원보다 많은 ${r.people - r.shortage}명은 부담금을 더 줄이지 않습니다.`),
      card('④ 출자', r.pct !== null ? `지분 ${r.pct}%` : r.people === 0 ? '해당 없음' : '상담 후 안내',
        !(credit.validity.valid && capital.validity.valid) ? '아래 설정 칸의 숫자를 확인해 주세요.'
          : r.investment !== null ? `출자금 약 ${won(r.investment)} (증자 기준)`
          : r.people === 0 ? '희망 인원이 없습니다.' : '지분과 출자금은 협의해서 정합니다.',
        r.pct > 50 && '지분 50% 초과는 별도 검토가 필요합니다.')),
    el('p', { class:'ppl-hint', text:`${values.year}년 민간 사업주 기준의 참고용 추정입니다. 중증장애인은 1명을 2명으로 셉니다(단시간 근로 제외). 실제 부담금은 월별 인원과 신고 결과에 따라 다르고, 지분·출자 조건은 검토 후 확정합니다.` }));
  }

  for (const control of [staff, employed, want, credit, capital, year]) {
    control.addEventListener('input', () => {
      // 잘못 적은 설정은 저장하지 않아 다음에 열 때 막히지 않는다.
      try { if (credit.validity.valid && capital.validity.valid) localStorage.setItem(STORE, JSON.stringify({ credit:credit.value, capital:capital.value })); } catch { /* 저장하지 못해도 계산은 한다. */ }
      render();
    });
  }
  render();
  openDialog(item ? `${item.name} · 1분 제안 계산` : '1분 제안 계산',
    el('div', { class:'ppl-estimate' },
      el('div', { class:'ppl-estimate-inputs' }, field('상시근로자', staff), field('현재 장애인 고용(산정)', employed),
        field('희망 인원', want), field('기준 연도', year)),
      results,
      el('details', {}, el('summary', { text:'④ 지분·출자금 설정 (한 번만 입력)' }),
        el('div', { class:'ppl-estimate-inputs' }, field('태장 산정 인원', credit), field('지금 자본금(원)', capital)),
        el('p', { class:'ppl-hint', text:'이 기기에 저장해 다음부터 자동으로 계산합니다. 확정 전에는 주주·정원 계산에서 확인하세요.' }))));
}
