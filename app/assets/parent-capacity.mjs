// 주주·정원 계산 화면. 회사별 필요 인원만 정하면 지분·채용·자본금·손익·2호점 시점이 이어서 바뀐다.
// 바꾼 값은 고른 달부터 적용되고 계정별로 전체 계획을 한 번에 저장한다.
import {
  PAR, certification, current, minimumTotal, issuedOf, countedOf,
  addMonths, monthRange, emptyDoc, stateAt, setValue, priceAt,
  dutyRate, minimumHourly, levy, propose, secondSite,
} from './parent-capacity-core.mjs';
import {cohort, operating, initialStaffGroups, obligation} from './parent-capacity-cost.mjs';
import {visual,ownerColor} from './parent-capacity-visual.mjs';
import {executiveReport, workbook} from './parent-capacity-export.mjs';
import {showReport} from './parent-capacity-report.mjs';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = n => Math.round(n).toLocaleString('ko-KR');
const groupedValue = v => v == null || v === '' ? '' : num(v);
const groupedFields = new Set(['base','issued','shares','capital','issuePrice','running','hourly','credit','others','staffTotal','staffAdded','employed']);
// 편집 중 쉼표를 다시 넣어도 커서는 같은 숫자 뒤에 둔다.
function formatInteger(field) {
  const raw = field.value, digits = raw.replaceAll(',', '');
  if (!/^\d*$/.test(digits) || !Number.isSafeInteger(Number(digits))) {
    field.value = field.dataset.previous ?? field.defaultValue;
    field.setCustomValidity('정수와 천 단위 쉼표만 입력하세요.');
    field.reportValidity();
    field.setCustomValidity('');
    return false;
  }
  const tail = raw.slice(field.selectionStart).replaceAll(',','').length;
  field.value = groupedValue(digits);
  let pos = field.value.length, left = tail;
  while (pos && left) if (field.value[--pos] !== ',') left--;
  field.setSelectionRange(pos,pos);
  field.dataset.previous = field.value;
  return true;
}
const won = n => num(n) + '원';
const man = n => {
  const v = Math.round(Math.abs(n) / 10000), big = Math.floor(v / 10000);
  return (n < 0 && v ? '−' : '') + (big ? `${num(big)}억${v % 10000 ? ' ' + num(v % 10000) + '만' : ''}` : num(v) + '만');
};
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '±') + man(Math.abs(n));
const pct = n => n.toFixed(3).replace(/(\.\d\d)0$/, '$1') + '%';
const sum = xs => xs.reduce((a, b) => a + b, 0);
const has = v => v !== null && v !== undefined && v !== '';
const positive = v => Math.max(0, Number(v) || 0);
const label = month => `${month.slice(2, 4)}년 ${Number(month.slice(5))}월`;
// 손가락이 미끄러져 생기는 값을 막는 입력 상한.
const LIMITS = {need: 999, cap: 999, severe: 999, severeShort: 999, mildF: 999, mildM: 999, others: 9999, credit: 2000,
  staffTotal: 999999, staffAdded: 999999, employed: 999999, shares: 1e9, issued: 1e9, limit: 100, min: 100, rate: 100};
// 공개 고시·의결 값. 2027년 값은 최종 고시를 확인해야 한다.
const LEVY_BASE = {2026: 1295000, 2027: 1342000};

const PATHS = {
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c0-3.4 2.6-5.6 6-5.6s6 2.2 6 5.6M16 5.2a3 3 0 0 1 0 5.8M18 13.8c2 .8 3 2.6 3 5.2"/>',
  pie: '<path d="M12 3v9h9A9 9 0 1 1 12 3z"/><path d="M16 3.6A9 9 0 0 1 20.6 8H16z"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M7.5 9l2 6 2.5-6 2.5 6 2-6M7 12h10"/>',
  building: '<path d="M5 21V4h10v17M15 9h4v12M3 21h18M8 8h4M8 12h4M8 16h4"/>',
  sprout: '<path d="M4 21h16M6 21V10l6-5 6 5v11M10 21v-6h4v6M12 8.5v3M10.5 10h3"/>',
  book: '<path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v14"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', alert: '<path d="M12 4l9 16H3zM12 10v4M12 17v.5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>', plus: '<path d="M12 5v14M5 12h14"/>', print: '<path d="M7 9V4h10v5M7 17H4v-7h16v7h-3M8 14h8v6H8z"/>', contract: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>',
};
const icon = name => `<svg class="pc-i" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;
const TABS = [['assign', '배정', 'people'], ['share', '지분', 'pie'], ['profit', '수익', 'coin'], ['second', '2호점', 'sprout'], ['guide', '설명서', 'book']];
const KIND = {ours: '우리', old: '기존 모회사', new: '후보'};

const MAINTAIN = 45, BASIS = 43;

// 직원관리의 오늘 추정치와 선택한 달의 가정을 절대 합치지 않는다.
export function reserveStatus(snapshot, vm) {
  const {credit, unchecked, asOf} = snapshot || {};
  const valid = n => Number.isSafeInteger(n) && n >= 0;
  if (!valid(credit) || !valid(unchecked) || !/^\d{4}-\d{2}-\d{2}$/.test(asOf || ''))
    return {tone:'unknown', title:'직원관리 집계 확인 필요', note:'현재 산정 인원을 확인할 수 없습니다. 연결과 조회 권한을 확인하세요.'};
  const gap = Math.max(0, MAINTAIN-credit);
  const tone = credit < BASIS ? 'danger' : credit === BASIS ? 'urgent' : gap || unchecked ? 'watch' : 'good';
  const action = credit < BASIS ? '배정 위험 · 긴급 충원' : credit === BASIS ? '예비 소진 · 즉시 충원'
    : gap ? '예비 부족 · 충원 준비' : unchecked ? '자료 확인 필요' : '유지 목표 충족';
  const title = '직원관리 추정 ' + num(credit) + '명 · ' + action;
  const notes = [asOf + ' 기준', credit < BASIS ? '배분 기준보다 ' + (BASIS-credit) + '명 부족' : '예비 ' + num(credit-BASIS) + '명',
    gap ? '유지 목표까지 산정 ' + gap + '명 부족' : '유지 목표 이상'];
  if (unchecked) notes.push('미확인 자료 ' + num(unchecked) + '건 · 보수적 추정');
  const plan = vm.main.plan;
  if (vm.main.design !== BASIS) notes.push('선택한 달 계산 기준 ' + num(vm.main.design) + '명');
  let detail = '';
  if (plan.feasible && !vm.broken && !vm.duplicates.length) {
    const counts = countedOf(credit, plan.rows.map(r=>r.planned), plan.total, plan.rows.map(r=>r.parent));
    const losses = plan.rows.flatMap((r,i)=>r.parent && r.need>counts[i] ? [r.name+' −'+(r.need-counts[i])+'명'] : []);
    if (losses.length) {
      const gapCount = plan.rows.reduce((sum,r,i)=>sum+(r.parent ? Math.max(0,(r.need||0)-counts[i]) : 0),0);
      notes.push(label(vm.month)+' 계획 지분 적용 시 '+losses.length+'개사 총 '+num(gapCount)+'명 미달 예상');
      detail = losses.join(' · ');
    }
  }
  return {tone,title,note:notes.join(' · '),detail};
}

// 월 자료(모회사 지분·적용 인원)를 시작 상태로 바꾼다. 개인 주주는 합산해 한 줄로 둔다.
export function fromMonthly(common, companies, project) {
  const month = `${common.year}-${String(common.month).padStart(2, '0')}`;
  const total = 10000;
  const parents = companies.map(c => {
    const shares = Math.round(Number(c.share) * total / 100);
    const cap = Number(c.cap);
    return {
      id: c.name, name: c.name, companyId: c.id, parent: true, shares,
      need: c.enabled ? project(common, c).appliedHeadcount : null,
      cap: Number.isFinite(cap) ? cap : null, limit: null,
    };
  });
  const rest = Math.max(0, total - sum(parents.map(p => p.shares)));
  return {
    month,
    staff: {severe: common.severe, severeShort: 0, mildF: common.mildF, mildM: common.mildM, others: 0},
    common: {base: common.base, rate: common.rate, issued: total, credit: 0, keepCredit: 0},
    holders: [{id: 'persons', name: '개인·기타 합계', parent: false, shares: rest, min: 11, farmer: false}, ...parents],
    estimated: true,
    // 새 계획만 43명으로 시작한다. 목표 45명에서 예비 2명을 이미 뺀 값이다.
    preset: {settings:{margin:0}, changes:{[month < '2027-01' ? '2027-01' : month]:{common:{credit:BASIS}}}},
  };
}

// 불러온 값은 아는 항목만 정해진 형식으로 받는다. 손으로 고친 파일이 계산을 흐트러뜨리지 않게 한다.
const NUMERIC = ['severe', 'severeShort', 'mildF', 'mildM', 'others', 'credit', 'keepCredit', 'base', 'rate', 'issued',
  'shares', 'need', 'cap', 'limit', 'min', 'staffTotal', 'staffAdded', 'employed'];
function clean(values) {
  return Object.fromEntries(Object.entries(values || {}).flatMap(([key, v]) => {
    if (key === 'name' || key === 'id' || key === 'taker' || key === 'monthTaker') return [[key, String(v).slice(0, 40)]];
    if (key === 'parent' || key === 'farmer' || key === 'gone') return [[key, v === true]];
    if (key === 'targetPct' || key === 'fixedPct') {
      if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100 || Number(v.toFixed(3)) !== v)) throw new Error('목표 지분율');
      return [[key, v]];
    }
    if (!NUMERIC.includes(key)) return [];
    return [[key, v === null ? null : Math.max(0, Number(v) || 0)]];
  }));
}

const whole = v => Math.max(0, Math.floor(Number(v) || 0));
const numbers = object => Object.fromEntries(Object.entries(object || {}).map(([k, v]) => [k, whole(v)]));
// Freeze only existing service clients. A proposed shareholder with a similar name is never a match.
export function serviceCounts(base, rows) {
  const clients = new Map(base.holders.filter(h => h.parent && h.companyId).map(h => [h.id, h.companyId]));
  return Object.fromEntries(rows.filter(h => clients.has(h.id) && h.need != null)
    .map(h => [clients.get(h.id), h.need]));
}

const cleanRegister = r => ({issued: whole(r.issued), shares: numbers(r.shares), hires: whole(r.hires),
  ...(r.serviceCounts && !Array.isArray(r.serviceCounts) && typeof r.serviceCounts === 'object'
    && Object.values(r.serviceCounts).every(n => Number.isSafeInteger(n) && n >= 0)
    ? {serviceCounts: {...r.serviceCounts}} : {}),
  ...(r.staff ? {staff: Object.fromEntries(Object.entries(numbers(r.staff)).filter(([k]) => ['severe', 'severeShort'].includes(k)))} : {}),
  ...(r.credit ? {credit: whole(r.credit)} : {})});

// 설정도 아는 항목과 형식만 받는다. 파일의 글자가 화면 코드에 섞이지 않게 한다.
const SETTING_WORDS = {mode: ['min', 'keep'], capital: ['auto', 'min']};
const SETTING_NUMBERS = ['margin', 'capital', 'ceiling', 'personMin', 'issuePrice', 'hours', 'days', 'hourly',
  'running', 'newFixed', 'capacity', 'maxCompanies', 'lead', 'pace'];
const cleanSettings = settings => Object.fromEntries(Object.entries(settings || {}).flatMap(([key, v]) => {
  if (key === 'grant') return [[key, v === true]];
  if (SETTING_WORDS[key]?.includes(v)) return [[key, v]];
  if (!SETTING_NUMBERS.includes(key)) return [];
  if (v === '') return [[key, '']];
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? [[key, n]] : [];
}));

export function readDoc(text, baseHolders = []) {
  const saved = JSON.parse(text);
  if (!Array.isArray(saved?.added) || !saved.changes || typeof saved.changes !== 'object' || Array.isArray(saved.changes)) throw new Error('형식');
  const ids = new Set(baseHolders.map(h => h.id));
  const added = saved.added.map(h => {
    const shares = typeof h?.shares === 'string' && h.shares.trim() ? Number(h.shares) : h?.shares;
    if (typeof h?.id !== 'string' || !h.id.trim() || h.id.length > 40 || ids.has(h.id)
      || typeof h.name !== 'string' || !h.name.trim() || typeof h.parent !== 'boolean'
      || !Number.isSafeInteger(shares) || shares < 0) throw new Error('추가 주주 형식');
    ids.add(h.id);
    return clean(h);
  });
  const changes = Object.fromEntries(Object.entries(saved.changes).filter(([m]) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m))
    .map(([m, c]) => [m, Object.fromEntries([
      ...['staff', 'common'].filter(g => c?.[g]).map(g => [g, clean(c[g])]),
      ...(c?.holders ? [['holders', Object.fromEntries(Object.entries(c.holders).map(([id, v]) => [id, clean(v)]))]] : []),
      ...(c?.register?.shares && c.register.issued > 0 ? [['register', cleanRegister(c.register)]] : []),
    ])]));
  return {added, changes, settings: cleanSettings(saved.settings)};
}

const defaults = issued => ({
  mode: 'min', margin: 2, capital: 'auto', ceiling: 20, personMin: 10, issuePrice: PAR,
  hours: 3, days: 5, hourly: '', running: '', newFixed: '', grant: true,
  capacity: '', maxCompanies: '', lead: 6, pace: 3,
});

// ── 계산 묶음 ───────────────────────────────────────────────
function monthState(base, doc, month) {
  const state = stateAt(base, doc, month);
  // 부담기초액을 직접 바꾸지 않았으면 그 해 값을 쓴다. 시작 자료와 같은 해는 월 자료 값을 그대로 둔다.
  const edited = Object.entries(doc.changes).some(([m, c]) => m <= month && c.common && 'base' in c.common);
  const year = Math.min(2027, Number(month.slice(0, 4)));
  if (!edited && year > Number(base.month.slice(0, 4))) state.common.base = LEVY_BASE[year] ?? state.common.base;
  return state;
}

// 시작 자료에 있던 직원은 그 근무조건(하루 3시간·주 5일) 그대로 두고, 늘어난 사람만 설정한 시간으로 계산한다.
function staffGroups(base, {staff, shortHires = 0}, heads, s, x) {
  const [by, bm] = base.month.split('-').map(Number), first = base.staff;
  const rows = initialStaffGroups({year: by, month: bm, severe: first.severe, mildM: first.mildM, mildF: first.mildF}).rows.map(r => [...r]);
  const severe = Math.max(0, heads - staff.severeShort - staff.mildM - staff.mildF);
  const added = [];
  for (const [types, diff] of [[[0, 1], severe - first.severe], [[2], staff.mildM - first.mildM], [[3], staff.mildF - first.mildF]]) {
    if (diff > 0) added.push([types[0], diff]);
    let cut = -diff;
    for (const row of [...rows].reverse()) {
      if (cut > 0 && types.includes(row[0])) { const n = Math.min(cut, row[1]); row[1] -= n; cut -= n; }
    }
  }
  const groups = [...rows.filter(r => r[1] > 0).map(([t, n]) => cohort(t, n, 5, 3, 0, x)),
    ...added.map(([t, n]) => cohort(t, n, positive(s.days), positive(s.hours), 0, x))];
  // 직접 입력한 단시간 인원은 기존 가정대로, 지분 확정으로 늘어난 인원은 채용안과 같은 조건으로 계산한다.
  if (shortHires) groups.push(cohort(0, shortHires, positive(s.days), positive(s.hours), 0, x));
  if (staff.severeShort > shortHires) groups.push(cohort(0, staff.severeShort - shortHires, 5, 2, 0, x));
  return groups;
}

export function plOf(base, plan, s) {
  const {state, heads} = plan, {staff} = state, year = Number(state.month.slice(0, 4));
  const wage = positive(s.hourly) || minimumHourly(year) || minimumHourly(2027), early = year < 2027;
  const x = {wage, pension: Math.min(6.5, 4.75 + (year - 2026) * .25), health: 3.595, care: early ? 13.14 : 13.9, employment: 1.15, accident: 1,
    welfare: 60000, material: 50000, reserve: 47500, rate0: 700000, rate1: 900000, rate2: 350000, rate3: 500000,
    baseFixed: positive(s.running), extraLabor: 0, others: staff.others, duty: dutyRate(state.month),
    baseline: plan.billable * priceAt(state.common)};
  const result = operating(x, staffGroups(base, state, heads, s, x)), grant = s.grant ? result.budget.amount : 0;
  const labor = result.cost - x.baseFixed;
  return {sales: x.baseline, labor, running: x.baseFixed, grant, profit: x.baseline + grant - result.cost,
    wage, wageAssumed: !positive(s.hourly) && !minimumHourly(year),
    unit: cohort(0, 1, positive(s.days), positive(s.hours), 0, x).unit.cost};
}

export function computePlan(base, doc, month, today) {
  const issuedBase = issuedOf(base.holders, base.common.issued);
  const s = {...defaults(), ...doc.settings};
  const per = positive(s.hours) * positive(s.days) * 365 >= 60 * 84 ? 2 : 1;
  const auto = s.capital === 'auto';
  const options = {mode: s.mode, margin: Math.floor(positive(s.margin)), personMin: positive(s.personMin), per,
    ceiling: positive(s.ceiling)};
  // 지금 지분으로 충분하면 새 안을 만들지 않는 경우: 자본금 '자동'이거나 그 달에 확정한 경우.
  const confirmed = !!doc.changes[month]?.register;
  const wide = Math.max(100000, issuedBase);
  const at = (state, over = {}) => {
    const total = auto || s.capital === 'min' ? Math.max(wide, issuedOf(state.holders, state.common.issued)) : Math.floor(positive(s.capital) / PAR);
    const keepNow = auto || !!doc.changes[state.month]?.register;
    const first = propose(state, {...options, keepNow, total, ...over});
    // 자동·최소: 기존 주주의 주식을 옮기지 않고 신주 발행만으로 되는 발행 수를 찾는다.
    const search = s.capital === 'min' ? !(first.plan.total === first.issued && !first.changed) : auto && first.plan.transfer > 0;
    if (!search) return first;
    const free = state.holders.map(h => ({...h, cap: null}));
    const found = minimumTotal(free, {...first.options, mode: over.mode ?? s.mode, credit: first.design});
    return found ? propose(state, {...options, keepNow, ...over, total: found}) : first;
  };

  const state = monthState(base, doc, month);
  const main = at(state);
  const alternatives = ['min', 'keep'].map(mode => mode === s.mode ? {mode, plan: main} : {mode, plan: at(state, {mode})});

  const lastChange = Object.keys(doc.changes).sort().pop() || base.month;
  const end = [addMonths(base.month, 12), lastChange, month].sort().pop();
  const start = [base.month, month].sort()[0];
  const rows = monthRange(start, end).map(m => {
    const plan = m === month ? main : at(monthState(base, doc, m));
    return {...plan, pl: plOf(base, plan, s)};
  });
  const selected = rows.find(r => r.month === month), first = rows.find(r => r.month === base.month);
  // 같은 달에 아무것도 바꾸지 않았을 때(지금 지분·지금 인원).
  const unchanged = plOf(base, {...main, heads: main.heads - main.hires, billable: main.nowMet}, s);

  // 2호점: 정해진 계획 뒤로 새 회사(1명)가 정한 간격마다 한 곳씩 들어온다고 가정해 이어 본다.
  const pace = Math.floor(positive(s.pace)), last = [lastChange, today].sort().pop();
  const until = addMonths(last, 36);
  const future = pace && until > end ? monthRange(addMonths(end, 1), until) : [];
  const site = [...rows, ...future.map(m => ({month: m}))].map(r => {
    const extra = pace && r.month > last ? Math.floor(monthRange(last, r.month).length - 1) / pace | 0 : 0;
    if (!extra && r.heads !== undefined) return r;
    const next = monthState(base, doc, r.month);
    for (let i = 0; i < extra; i++) next.holders.push({id: 'pace' + i, name: '예상', parent: true, shares: 0, need: 1, cap: null, limit: null});
    return at(next);
  });
  const limits = {capacity: Math.floor(positive(s.capacity)), maxCompanies: Math.floor(positive(s.maxCompanies)), lead: Math.floor(positive(s.lead)), today};
  const second = {limits, rows: site, ...secondSite(site, limits), pace, last};
  second.blocked = site.find(r => r.month >= today && r.plan && !r.plan.feasible)?.month ?? null;
  if (second.over) {
    second.begin = second.start < today ? today : second.start;
    second.assumed = second.over > last;
    second.open = [second.over, addMonths(second.begin, limits.lead)].sort().pop();
  }

  // 새 안은 현재 명부와 비교하고, 확정한 안은 확정 전 명부와 비교한다.
  const pending = main.plan.feasible && (main.changed || main.hires > 0);
  let record = null;
  if (confirmed && !pending && main.plan.feasible) {
    const before = JSON.parse(JSON.stringify(doc));
    delete before.changes[month].register;
    const prior = propose(monthState(base, before, month), {...options, keepNow: true});
    record = {rows: prior.now, issued: prior.issued, credit: prior.credit, met: prior.nowMet,
      heads: prior.heads - prior.hires, pl: plOf(base, {...prior, heads: prior.heads - prior.hires, billable: prior.nowMet}, s)};
  }

  const price = priceAt(state.common);
  const result = {base, doc, month, today, settings: s, state, main, total: main.plan.total, alternatives, rows, selected, first, unchanged, second,
    confirmed, pending, record, kindOf: h => !h.parent ? 'ours' : base.holders.some(b => b.id === h.id && b.shares > 0) ? 'old' : 'new', price};
  const savedCounts = doc.changes[month]?.register?.serviceCounts;
  const counts = serviceCounts(base, main.plan.rows || []);
  result.countsPending = main.plan.feasible && Object.keys(counts).length > 0 &&
    (!savedCounts || Object.keys(savedCounts).length !== Object.keys(counts).length ||
      Object.entries(counts).some(([id,n]) => savedCounts[id] !== n));
  result.broken = sum(state.holders.map(h => h.shares)) !== main.issued;
  // 법인 표기 차이는 검토 대상으로만 표시한다. 자동으로 두 회사를 합치지 않는다.
  const canonical = name => name.normalize('NFKC').replace(/주식회사|\(주\)|\s/g,'').toLowerCase();
  const official = new Set(base.holders.filter(h=>h.parent).map(h=>canonical(h.name)));
  result.duplicates = state.holders.filter(h=>h.parent && (h.need>0 || h.targetPct>0) && doc.added.some(a=>a.id===h.id) && official.has(canonical(h.name)));
  result.warnings = warnings(result);
  for (const h of result.duplicates) result.warnings.push({tone:'bad',icon:'alert',
    text:`${h.name} · 기존사와 후보가 중복될 수 있습니다. 같은 회사면 후보 목표 지분을 비우고 배정을 0명으로, 별개면 후보 이름을 구분하세요. 확인 전 합계는 중복될 수 있습니다.`});
  return result;
}

// 화면 위 알림과 PDF의 ‘확인할 것’이 같은 목록을 쓴다.
function warnings(vm) {
  const {main} = vm, out = [], add = (tone, icon, text) => out.push({tone, icon, text});
  const ceiling = positive(vm.settings.ceiling), names = rows => rows.map(r => r.name).join(' · ');
  if (main.plan.shareReasons.length) add('bad', 'alert', main.plan.shareReasons.join(' · '));
  else if (main.hires) add('todo', 'people', `${main.byCeiling ? `지분 상한 ${ceiling}% · ` : ''}중증 ${num(main.hires)}명 채용 필요 (산정 ${num(main.credit)}→${num(main.credit + main.hires * main.perHire)}명)`);
  if (vm.broken) add('bad', 'alert', `주주 합계 ${num(sum(vm.state.holders.map(h => h.shares)))}주 ≠ 발행 ${num(main.issued)}주`);
  const over = main.now.filter(r => r.parent && has(r.limit ?? (ceiling || null)) && r.pct > (r.limit ?? ceiling) + 1e-9);
  if (over.length) add('bad', 'alert', `${names(over)} 지분 상한 초과 보유`);
  for (const r of main.now) if (r.parent && r.shares * 2 > main.issued) add('bad', 'alert', `${r.name} 지분 50% 초과`);
  for (const r of main.plan.rows) if (r.parent && r.planned * 2 > main.plan.total) add('bad', 'alert', `${r.name} 계획 지분 50% 초과`);
  const above = main.plan.feasible ? main.plan.rows.filter(r => r.parent && r.pct > main.ours.plan) : [];
  if (above.length) add('todo', 'alert', `${above[0].name}${above.length > 1 ? ` 외 ${above.length - 1}곳` : ''} 지분이 우리보다 많아짐`);
  return out;
}

// ── 그림 ───────────────────────────────────────────────────
const kindShares = (vm, rows) => ['ours', 'old', 'new'].map(kind => [kind, sum(rows.filter(r => vm.kindOf(r) === kind).map(r => r.pct))]);
const slices = (vm,rows) => [
  ...rows.filter(r=>!r.parent).map((r,i)=>['ours',r.pct,esc(r.name),ownerColor(i)]),
  ...kindShares(vm,rows).slice(1).map(([kind,value])=>[kind,value,KIND[kind],`var(--pc-${kind})`]),
];
function donut(vm, rows, title) {
  let at = 0;
  const parts = slices(vm, rows).filter(p => p[1] > 0);
  const arcs = parts.map(([kind, value, title, color]) => {
    const gap = parts.length > 1 ? .8 : 0, arc = `<circle style="--k:${color}" class="pc-k-${kind}" cx="60" cy="60" r="46" pathLength="100" stroke-dasharray="${Math.max(.2, value - gap)} 100" stroke-dashoffset="${-at}"><title>${title} ${pct(value)}</title></circle>`;
    at += value;
    return arc;
  }).join('');
  const ours = kindShares(vm,rows)[0][1];
  return `<div class="pc-donut"><svg viewBox="0 0 120 120" role="img" aria-label="${title} 지분 구성"><g transform="rotate(-90 60 60)">${arcs}</g></svg>
    <p><small>${title} 개인</small><b>${pct(ours)}</b></p></div>`;
}
const legend = (vm, rows) => `<ul class="pc-legend">${slices(vm, rows).map(([k,v,title,color]) => `<li><i class="pc-k-${k}" style="--k:${color}"></i>${title} <b>${pct(v)}</b></li>`).join('')}</ul>`;
const stack = (vm, rows) => `<div class="pc-stack">${kindShares(vm, rows).filter(p => p[1] > 0).map(([k, v]) =>
  `<i class="pc-k-${k}" style="flex:${v} 0 0" title="${KIND[k]} ${pct(v)}">${v >= 12 ? Math.round(v) + '%' : ''}</i>`).join('')}</div>`;
const meter = (value, max, tone) => `<div class="pc-meter"><i class="${tone}" style="width:${Math.min(100, max ? value * 100 / max : 0)}%"></i></div>`;
const chip = (tone, name, text) => `<span class="pc-chip pc-${tone}">${icon(name)}${text}</span>`;
const people = n => `<span class="pc-people" aria-hidden="true">${'<i></i>'.repeat(Math.min(n, 12))}${n > 12 ? `<small>+${n - 12}</small>` : ''}</span>`;

function kpis(vm) {
  const {selected: r, first, second} = vm, base = first && first.month !== r.month ? first : null;
  const move = (value, unit) => base ? `<em>${label(base.month)}보다 ${unit(value)}</em>` : '<em>&nbsp;</em>';
  const people2 = n => (n > 0 ? '+' : n < 0 ? '−' : '±') + num(Math.abs(n)) + '명';
  const known = second.limits.capacity || second.limits.maxCompanies;
  const siteText = second.over ? label(second.open) : !known ? '한도 입력' : second.blocked ? '판단 불가' : '여유';
  return [['assign', 'people', '배정 인원', num(r.demand) + '명', move(r.demand - (base?.demand ?? 0), people2)],
    ['share', 'pie', '우리 지분', r.ours.now.toFixed(1) + '%', r.changed && r.plan.feasible ? `<em class="pc-to">→ 지분안 ${r.ours.plan.toFixed(1)}%</em>` : '<em>&nbsp;</em>'],
    ['profit', 'coin', '월 매출', man(r.pl.sales) + '원', r.nowMet < r.billable ? `<em class="pc-to">지금 지분 ${man(r.nowMet * vm.price)}</em>` : move(r.pl.sales - (base?.pl.sales ?? 0), signed)],
    ['profit', 'up', '월 이익 추정', man(r.pl.profit) + '원', positive(vm.settings.running) ? move(r.pl.profit - (base?.pl.profit ?? 0), signed) : '<em>운영비 빼기 전</em>'],
    ['second', 'sprout', '2호점 출범', siteText, second.over ? `<em>${second.assumed ? `${second.pace}개월마다 1곳 가정` : second.start <= vm.today ? '지금 준비 시작' : label(second.start) + ' 준비'}</em>` : '<em>&nbsp;</em>'],
  ].map(([tab, i, name, value, note]) => `<button type="button" class="pc-kpi" data-tab="${tab}">${icon(i)}<small>${name}</small><strong>${value}</strong>${note}</button>`).join('');
}

function companyCard(vm, h) {
  const row = vm.main.plan.rows.find(r => r.id === h.id), now = vm.main.now.find(r => r.id === h.id), kind = vm.kindOf(h);
  const need = h.need, contract = vm.main.contracts.some(c => c.id === h.id);
  const {main} = vm, margin = Math.floor(positive(vm.settings.margin)), moved = main.plan.feasible && row.delta !== 0 && row.pct.toFixed(2) !== now.pct.toFixed(2);
  const spare = countedOf(Math.max(0, main.credit - margin), main.now.map(x => x.shares), main.issued, main.now.map(x => x.parent))[main.now.indexOf(now)];
  const chips = [];
  if (need > 0) chips.push(now.counted < need ? chip('todo', 'pie', '지분 필요')
    : spare < need ? chip('todo', 'alert', `${margin / 2 || 1}명 퇴사 시 부족`) : chip('good', 'check', '지금 지분으로 충분'));
  if (has(h.targetPct)) chips.push(chip('todo', 'pie', '직접 지정 ' + h.targetPct + '%'));
  if (contract) chips.push(chip('todo', 'contract', `계약 ${h.cap}→${need}명`));
  return `<article class="pc-co pc-co-${kind}${need > 0 ? '' : ' pc-idle'}">
    <header><i class="pc-badge pc-k-${kind}">${icon('building')}</i><b>${esc(h.name)}</b>
      <button type="button" class="pc-plain" data-open="company" data-id="${esc(h.id)}" aria-label="${esc(h.name)} 상세">${icon('gear')}</button></header>
    <div class="pc-step"><button type="button" data-bump="-1" data-id="${esc(h.id)}" aria-label="${esc(h.name)} 1명 줄이기">−</button>
      <label><input type="number" min="0" step="1" inputmode="numeric" data-g="holders" data-id="${esc(h.id)}" data-k="need" value="${need ?? ''}" placeholder="0" aria-label="${esc(h.name)} 필요 인원"><span>명</span></label>
      <button type="button" data-bump="1" data-id="${esc(h.id)}" aria-label="${esc(h.name)} 1명 늘리기">＋</button></div>
    ${people(need || 0)}
    <p class="pc-co-share"><span>지분</span><b>${pct(now.pct)}</b>${moved ? `<em>→ ${pct(row.pct)}</em>` : ''}</p>
    <p class="pc-co-share"><span>월 매출</span><b>${man(now.billable * vm.price)}원</b></p>
    <div class="pc-chips">${chips.join('')}</div></article>`;
}

function banner(vm) {
  const out = vm.warnings.map(w => chip(w.tone, w.icon, esc(w.text)));
  const old = Object.keys(vm.doc.changes).filter(m => m < vm.base.month);
  if (old.length) {
    const names = new Map([...vm.base.holders,...vm.doc.added].map(h=>[h.id,h.name]));
    const history = old.sort().map(m=>{
      const change = vm.doc.changes[m], c = change.common;
      const parts = [change.register ? '계산상 확정 · '+num(change.register.issued)+'주' : '확정 기록 없음'];
      if (c?.credit != null) parts.push(c.credit?'산정 '+num(c.credit)+'명':'산정 자동');
      const taker = c?.monthTaker ?? c?.taker;
      if (taker) parts.push('잔여 인수 '+(names.get(taker)||taker));
      else if (c?.monthTaker === '') parts.push('미고정 주주 비례 배분');
      for (const [id,h] of Object.entries(change.holders||{})) {
        const info = [h.gone?'제외':'',h.need!=null?h.need+'명':'',h.shares!=null?num(h.shares)+'주':'',h.min!=null?'최소 '+h.min+'%':'',h.fixedPct!=null?'고정 '+h.fixedPct+'%':''].filter(Boolean);
        if (info.length) parts.push((h.name||names.get(id)||id)+' '+info.join(' '));
      }
      return `<p><b>${label(m)}</b> · ${esc(parts.join(' · '))}</p>`;
    }).join('');
    out.push(`<details><summary>이전 월 변경 내역 ${old.length}건 · 현재 계산에 반영 중</summary>
      <small>월별 주요 변경값입니다. 당시 전체 주주명부는 포함하지 않습니다.</small>${history}
      <button type="button" data-act="clear-old">이전 월 변경 모두 지우기</button></details>`);
  }
  return out.length ? `<div class="pc-chips pc-banner">${out.join('')}</div>` : '';
}

// 고른 달보다 뒤에 처음 값이 생기는 후보는 그 달까지 감춘다.
const later = (vm, h) => vm.kindOf(h) === 'new' && !h.need && !h.targetPct && !h.shares
  && Object.entries(vm.doc.changes).some(([m, c]) => m > vm.month && c.holders?.[h.id]?.need);

function personPanel(vm, step) {
  const {main, state, settings} = vm, {plan} = main;
  const owners = plan.rows.filter(h=>!h.parent);
  const valid = plan.feasible && !vm.broken && sum(plan.rows.map(r=>r.planned)) === plan.total;
  const cards = owners.map((h,i)=>{
    const locked = has(h.fixedPct), residual = h.id === state.common.taker;
    const value = locked ? h.fixedPct : Number((valid ? h.pct : main.now.find(r=>r.id===h.id).pct).toFixed(3));
    const id = esc(h.id), name = esc(h.name);
    const current = main.now.find(r=>r.id===h.id);
    return `<article class="pc-owner" style="--owner:${ownerColor(i)}">
      <header><button type="button" data-open="company" data-id="${id}" aria-label="${name} 개인 주주 상세">${name} ⚙</button>
        <small>${locked ? '지분 고정' : residual ? '잔여 인수' : '자동 배분'}</small></header>
      <p>현재 <b>${pct(current.pct)}</b> · ${num(h.shares)}주</p>
      <div class="pc-rate">
        <button type="button" data-person="-1" data-id="${id}" aria-label="${name} 지분 줄이기">−</button>
        <label><input type="number" min="0" max="100" step="0.001" inputmode="decimal" aria-label="${name} 계획 지분율" data-g="holders" data-k="fixedPct" data-id="${id}" value="${value}">%</label>
        <button type="button" data-person="1" data-id="${id}" aria-label="${name} 지분 늘리기">＋</button>
      </div>
      <p>${!valid ? '배분 조건 확인 필요' : `계획 ${num(h.planned)}주 · ${h.delta<0 ? '양도 '+num(-h.delta)+'주' : '추가 매입 '+won(h.delta*(positive(settings.issuePrice)||PAR))}`}</p>
      <div class="pc-owner-actions">
        <button type="button" data-person="lock" data-id="${id}" aria-pressed="${locked}">${locked?'고정 해제':'지분 고정'}</button>
        <button type="button" data-person="rest" data-id="${id}" aria-pressed="${residual}">${residual?'잔여 인수 중':'잔여 인수'}</button>
      </div></article>`;
  }).join('');
  return `<section class="pc-owners" aria-label="개인 주주">
    <div class="pc-owner-top"><h4>${icon('people')}개인 주주</h4>
      <label>조정 단위 <select data-person-step><option value="0.1">0.1%p</option><option value="1"${step===1?' selected':''}>1%p</option></select></label>
      <button type="button" data-open="person">＋ 개인 주주</button></div>
    <div class="pc-owner-grid">${cards}</div>
    <div class="pc-owner-bottom"><b>${valid?'전체 지분 100% · 개인 '+pct(main.ours.plan):'전체 지분 합계 확인 필요'}</b>
      <button type="button" data-person="proportional" aria-pressed="${!state.common.taker}">미고정 주주 비례 배분</button></div>
    <small>${label(vm.month)}만 적용 · 직접 입력하거나 ±를 누르면 개인 최소 지분보다 우선해 고정합니다. 1주 미만은 올림합니다. 잔여 인수자를 선택하면 해당 주주의 고정이 풀립니다.</small>
    </section>`;
}

function assignPanel(vm, step) {
  const {main} = vm;
  const list = kind => vm.state.holders.filter(h => vm.kindOf(h) === kind && !later(vm, h));
  const pending = vm.pending;
  const preview = pending && main.plan.feasible && !vm.broken && !vm.duplicates.length;
  const rows = preview ? main.plan.rows : main.now;
  return `${personPanel(vm, step)}<div class="pc-two"><div>
      <h4>${icon('building')}기존 모회사</h4><div class="pc-cards">${list('old').map(h => companyCard(vm, h)).join('')}</div>
      <h4>${icon('plus')}후보 회사</h4><div class="pc-cards">${list('new').map(h => companyCard(vm, h)).join('')}
        <button type="button" class="pc-new" data-open="add">${icon('plus')}<b>후보 추가</b></button></div></div>
    <aside class="mcd-panel">${donut(vm, rows, preview ? '계획' : '현재')}
      ${preview ? `<p class="pc-change">현재 ${pct(main.ours.now)} → 계획 ${pct(main.ours.plan)}</p>` : ''}
      ${legend(vm, rows)}
      <p class="pc-heads"><span>근로자 <b>${num(main.heads)}명</b></span><span>산정 <b>${num(main.credit + main.hires * main.perHire)}명</b></span></p>
      ${main.nowMet < main.demand ? `<p class="pc-now-only">지금 지분으로는 <b>${num(main.nowMet)}명</b> / ${num(main.demand)}명</p>${meter(main.nowMet, main.demand, 'pc-k-old')}` : pending || !main.met ? '' : chip('good', 'check', '지금 지분으로 충분')}
      ${pending ? `<button type="button" class="pc-main" data-tab="share">지분안 보기 · 우리 ${main.ours.plan.toFixed(1)}%</button>` : ''}</aside></div>`;
}

function sharePanel(vm) {
  const {main, settings: s} = vm, plan = main.plan;
  const option = (key, value, name) => `<button type="button" data-set="${key}" data-value="${esc(value)}" aria-pressed="${String(s[key]) === String(value)}">${esc(name)}</button>`;
  const cards = vm.alternatives.map(({mode, plan: p}) => {
    const cut = p.plan.rows.filter((r, i) => vm.kindOf(r) === 'old' && r.pct < p.now[i].pct - .005).length;
    return `<button type="button" class="pc-option" data-set="mode" data-value="${mode}" aria-pressed="${s.mode === mode}">
      <b>${mode === 'min' ? '우리 지분 지키기' : '기존사 지분 유지'}</b>${p.plan.feasible ? `<strong>우리 ${p.ours.plan.toFixed(1)}%</strong>${stack(vm, p.plan.rows)}
      <span class="pc-chips">${cut ? chip('todo', 'contract', `기존 ${cut}곳 지분율 감소 · 협의`) : chip('good', 'check', '기존사 지분율 유지')}${p.hires ? chip('todo', 'people', `채용 ${num(p.hires)}명`) : ''}</span>`
      : chip('bad', 'alert', '불가')}</button>`;
  }).join('');
  const custom = !['auto', 'min', '100000000'].includes(String(s.capital));
  const changed = vm.pending, price = positive(s.issuePrice) || PAR, ceiling = positive(s.ceiling);
  const people = vm.state.holders.filter(h => !h.parent);
  const taker = vm.state.common.taker;
  return `${visual(vm,esc)}
    <p>회사 이름을 눌러 목표 지분율을 지정하세요. 직접 지정한 회사는 두 배분 방식에 같은 목표가 적용됩니다.</p>
    <div class="pc-options">${cards}</div>
    ${people.length < 2 ? '' : `<div class="pc-residual"><label>잔여 주식 인수자
      <select data-taker><option value="">미고정 주주 비례 배분</option>${people.filter(h=>!has(h.fixedPct)).map(h=>`<option value="${esc(h.id)}"${h.id===taker?' selected':''}>${esc(h.name)}</option>`).join('')}</select></label>
      <small>${label(vm.month)}만 적용 · 개인 고정 지분은 배정 탭에서 조정합니다.</small></div>`}
    ${main.contracts.map(c=>chip('todo','contract',esc(c.name)+' · 계약 상한 '+c.cap+'명 → 목표 '+c.need+'명 협의 필요')).join('')}
    <small>퇴사 대비·지분 상한·자본금은 모든 달에 적용됩니다.</small>
    <div class="pc-choices"><span>퇴사 대비</span><div class="pc-seg">${option('margin', 0, '없음')}${option('margin', 2, '1명')}${option('margin', 4, '2명')}</div>
      <span>지분 상한</span><div class="pc-seg">${option('ceiling', 20, '20%')}${ceiling && ceiling !== 20 ? option('ceiling', ceiling, ceiling + '%') : ''}${option('ceiling', 0, '없음')}</div>
      <span>자본금</span><div class="pc-seg">${option('capital', 'auto', '자동')}${option('capital', 'min', '최소')}${option('capital', 100000000, '1억')}${custom ? option('capital', s.capital, man(s.capital)) : ''}<button type="button" data-open="settings">직접</button></div>
      <button type="button" data-open="credits">${icon('people')}인원별 비교</button></div>
    ${!plan.feasible ? main.plan.rows.filter(r=>r.parent && has(r.targetPct)).map(r=>`<button type="button" data-open="company" data-id="${esc(r.id)}">${esc(r.name)} · 목표 ${r.targetPct}% 수정</button>`).join('') : ''}
    ${!plan.feasible ? '' : `<section class="mcd-panel"><div class="pc-scroll pc-stakes"><table><thead><tr><th>주주</th><th>지금</th><th class="pc-wide">변경</th><th>필요</th><th>주식 증감</th><th>납입액</th></tr></thead><tbody>${plan.rows.map((r, i) => {
      if (later(vm, r)) return '';
      const kind = vm.kindOf(r), now = main.now[i].pct, max = Math.max(...plan.rows.map(x => x.pct), ...main.now.map(x => x.pct));
      return `<tr><th><button type="button" class="pc-name" data-open="company" data-id="${esc(r.id)}"><i class="pc-k-${kind}"></i>${esc(r.name)}${has(r.targetPct) ? ' · 직접 ' + r.targetPct + '%' : ''}</button></th><td data-label="지금">${pct(now)}</td>
        <td class="pc-wide"><div><div class="pc-bar2" title="지금 ${pct(now)} → ${pct(r.pct)}"><i class="pc-k-${kind}" style="width:${r.pct * 100 / max}%"></i><u style="left:${now * 100 / max}%"></u></div><b>${pct(r.pct)}</b></div><small>${num(r.shares)}주 → ${num(r.planned)}주</small></td>
        <td data-label="필요">${r.parent ? (r.need || 0) + '명' : '–'}</td><td data-label="주식">${r.delta < 0 ? `<b class="pc-bad-t">양도 ${num(-r.delta)}</b>` : r.delta ? '+' + num(r.delta) : '–'}</td>
        <td data-label="납입">${r.delta > 0 ? won(r.delta * price) : '–'}</td></tr>`;
    }).join('')}</tbody></table></div>
    <div class="pc-foot"><span>자본금 <b>${man(main.issued * PAR)} → ${man(plan.total * PAR)}원</b></span><span>회사 유입 <b>${man(plan.issue * price)}원</b></span>
      ${plan.transfer ? chip('todo', 'contract', `기존 주주 양도 ${num(plan.transfer)}주 동의 필요`) : ''}
      ${vm.record ? chip('good', 'check', `${label(vm.month)} 확정됨`) : changed ? '' : chip('good', 'check', '바꿀 지분이 없습니다')}
      <span class="pc-actions">
        <button type="button" data-act="executive"${vm.broken ? ' disabled' : ''}>${icon('print')}대표이사 보고용 PDF</button>
        <button type="button" data-act="report"${vm.broken ? ' disabled' : ''}>실무용 PDF</button>
        <button type="button" data-act="xlsx"${vm.broken ? ' disabled' : ''}>엑셀 다운로드</button>
      </span><span class="pc-actions">
      ${vm.confirmed ? '<button type="button" data-act="unapply">확정 취소</button>' : ''}
      ${changed || vm.countsPending ? `<button type="button" class="pc-main" data-act="apply"${vm.broken ? ' disabled' : ''}>${label(vm.month)}${changed ? '부터 확정' : ' 산입 인원 확정'}${main.hires ? ` (중증 ${num(main.hires)}명 채용 포함)` : ''}</button>` : ''}</span></div></section>`}
    <p><button type="button" data-open="person">${icon('plus')}개인 주주</button></p>`;
}

function profitPanel(vm) {
  const {selected: r, first, settings: s} = vm, pl = r.pl, old = first?.pl;
  const lines = [['매출', pl.sales, old?.sales, 'pc-k-ours'], ['장려금', pl.grant, old?.grant, 'pc-k-old'], ['인건비', -pl.labor, old && -old.labor, 'pc-k-cost'], ['운영비', -pl.running, old && -old.running, 'pc-k-cost']];
  const max = Math.max(1, ...lines.map(l => Math.abs(l[1])));
  const top = Math.max(1, ...vm.rows.map(x => x.pl.sales));
  const parents = r.now.filter(h => h.parent && h.need > 0).sort((a, b) => b.billable - a.billable), most = Math.max(1, ...parents.map(h => h.billable));
  return `<div class="pc-choices">${pl.wageAssumed ? chip('todo', 'alert', `시급 ${num(minimumHourly(2027))}원(2027년 값)으로 추정`) : ''}
      <span class="pc-actions"><button type="button" data-act="report"${r.plan.feasible && !vm.broken ? '' : ' disabled'}>${icon('print')}PDF</button></span></div>
    <div class="pc-two pc-even"><section class="mcd-panel"><h4>${icon('coin')}${label(vm.month)} 손익</h4>
      <div class="pc-lines">${lines.map(([name, v, before, cls]) => `<div><span>${name}</span><div class="pc-meter"><i class="${cls}" style="width:${Math.abs(v) * 100 / max}%"></i></div>
        <b>${v < 0 ? '−' : ''}${man(Math.abs(v))}</b><em>${name === '운영비' && !positive(s.running) ? '<button type="button" class="pc-link" data-open="settings">입력</button>' : before === undefined || first.month === r.month ? '' : signed(v - before)}</em></div>`).join('')}</div>
      <p class="pc-total"><span>월 이익 추정</span><strong class="${pl.profit < 0 ? 'pc-bad-t' : ''}">${pl.profit < 0 ? '−' : ''}${man(Math.abs(pl.profit))}원</strong></p>
      <label class="pc-toggle"><input type="checkbox" data-g="settings" data-k="grant"${s.grant ? ' checked' : ''}>장려금 포함</label></section>
    <section class="mcd-panel"><h4>${icon('building')}회사별 월 매출</h4><div class="pc-lines">${parents.map(h => `<div><span>${esc(h.name)}</span>
      <div class="pc-meter"><i class="pc-k-${vm.kindOf(h)}" style="width:${h.billable * 100 / most}%"></i></div><b>${man(h.billable * vm.price)}</b><em>${num(h.billable)}명</em></div>`).join('')}</div>
      <p class="pc-total"><span>1명당</span><strong>${won(vm.price)}</strong></p></section></div>
    <section class="mcd-panel"><h4>${icon('up')}월별 매출</h4><div class="pc-cols">${vm.rows.map(x => `<button type="button" data-month="${x.month}" aria-pressed="${x.month === vm.month}" title="${label(x.month)} 매출 ${won(x.pl.sales)} · 이익 ${man(x.pl.profit)}원">
      <b>${man(x.pl.sales)}</b><i style="height:${Math.round(x.pl.sales * 110 / top)}px"></i><small>${Number(x.month.slice(5))}월</small></button>`).join('')}</div></section>`;
}

function secondPanel(vm) {
  const {second: x, settings: s, selected: r} = vm, {limits} = x;
  const field = (key, name, value, hint) => `<label class="pc-inline"><span>${name}</span><input type="text" inputmode="numeric" data-grouped data-g="settings" data-k="${key}" value="${groupedValue(value)}" placeholder="${hint}"></label>`;
  const gauge = (name, now, max) => `<div class="pc-gauge"><p><span>${name}</span><b>${num(now)}${max ? ' / ' + num(max) : ''}</b></p>${max ? meter(now, max, now >= max ? 'pc-k-new' : 'pc-k-ours') : ''}</div>`;
  const known = limits.capacity || limits.maxCompanies;
  const breach = x.row && [limits.maxCompanies && x.row.companies > limits.maxCompanies ? `${x.row.companies}번째 회사` : '', limits.capacity && x.row.heads > limits.capacity ? `근로자 ${num(x.row.heads)}명` : ''].filter(Boolean).join(' · ');
  const line = !known ? `<p class="pc-empty">${icon('sprout')}1호점 한도를 넣으면 시점이 나옵니다</p>`
    : !x.over && x.blocked ? `<p class="pc-empty">${icon('alert')}${label(x.blocked)}부터 지분 조건이 맞지 않아 판단할 수 없음</p>`
    : !x.over ? `<p class="pc-empty">${icon('check')}${x.pace ? '3년 안에는 1호점으로 충분' : '정한 계획은 1호점으로 충분'}</p>`
    : `<ol class="pc-road"><li class="pc-on">${icon('contract')}<small>준비 시작</small><b>${x.start <= vm.today ? '지금' : label(x.begin)}</b></li>
        <li>${icon('alert')}<small>1호점 초과</small><b>${label(x.over)}</b><em>${breach}</em></li>
        <li class="pc-on">${icon('sprout')}<small>2호점 출범</small><b>${label(x.open)}</b></li></ol>
        ${x.open > x.over ? chip('bad', 'alert', `필요한 때보다 ${monthRange(x.over, x.open).length - 1}개월 늦음`) : ''}`;
  const cost = 10 * r.pl.unit + positive(s.newFixed);
  return `<section class="mcd-panel">${line}<div class="pc-choices"><span>새 회사 가정</span><div class="pc-seg">${[[0, '없음'], [1, '매달'], [2, '2개월마다'], [3, '3개월마다'], [6, '6개월마다']].map(([v, n]) =>
      `<button type="button" data-set="pace" data-value="${v}" aria-pressed="${x.pace === v}">${n}</button>`).join('')}</div></div></section>
    <div class="pc-two pc-even"><section class="mcd-panel"><h4>${icon('building')}1호점 여유</h4>${gauge('참여 기업', r.companies, limits.maxCompanies)}${gauge('장애인 근로자', r.heads, limits.capacity)}
      <div class="pc-fields">${field('maxCompanies', '최대 기업 수', s.maxCompanies, '곳')}${field('capacity', '최대 근로자', s.capacity, '명')}${field('lead', '준비 개월', s.lead, '6')}</div></section>
    <section class="mcd-panel"><h4>${icon('sprout')}2호점 본전</h4><p class="pc-hero"><strong>${num(Math.ceil(cost / Math.max(1, vm.price)))}명</strong><span>모회사 배정</span></p>
      <p class="pc-sub">근로자 10명 · 월 비용 ${man(cost)}원</p><div class="pc-fields">${field('newFixed', '2호점 월 고정비 (원)', s.newFixed, '0')}</div></section></div>`;
}

// 설명서의 그림은 실제 화면과 같은 코드로 그린다. 가상 회사만 쓴다.
function guidePanel(today) {
  const make = (id, shares, need, cap = null) => ({id, name: id, parent: true, shares, need, cap, limit: null});
  const base = {month: '2026-12', staff: {severe: 20, severeShort: 0, mildF: 0, mildM: 2, others: 0}, common: {base: 1295000, rate: 70, issued: 10000, credit: 0},
    holders: [{id: '대표', name: '대표', parent: false, shares: 4000, min: 10}, make('가나산업', 3000, 11, 11), make('다라전자', 3000, 10, 12)]};
  const doc = {added: [make('마바물류', 0, null)], changes: {'2027-01': {holders: {가나산업: {need: 12}, 마바물류: {need: 2}}}}, settings: {maxCompanies: 3}};
  const vm = computePlan(base, doc, '2027-01', '2026-12');
  const [old, , ] = vm.state.holders.filter(h => h.parent), fresh = vm.state.holders.find(h => h.id === '마바물류');
  const step = (n, title, text, body) => `<section class="pc-guide"><div><i>${n}</i><h4>${title}</h4><p>${text}</p></div><div class="pc-mock" inert aria-hidden="true">${body}</div></section>`;
  return step(1, '달을 고릅니다', '바꾼 값은 고른 달부터 이어집니다. 점이 있는 달은 값을 바꾼 달입니다.', `<div class="pc-months">${monthsHtml(vm)}</div>`)
    + step(2, '회사별 필요 인원 또는 목표 지분을 정합니다', '＋ −를 누르면 지분·채용·매출이 함께 바뀝니다. 새 회사는 ‘후보 추가’로 넣습니다. 회사 상세에서 목표 지분율을 직접 입력하면 인원 기준보다 우선합니다. 비우면 자동 계산으로 돌아갑니다.', `<div class="pc-cards">${companyCard(vm, old)}${companyCard(vm, fresh)}</div>`)
    + step(3, '위 숫자를 봅니다', '누르면 해당 탭으로 갑니다.', `<div class="pc-kpis">${kpis(vm)}</div>`)
    + step(4, '지분안을 고르고 확정합니다', '자본금 ‘자동’은 지금 지분으로 충분하면 그대로 두고, 아니면 1억 원(이미 더 크면 그 금액)까지 신주를 발행하며 주식 양도가 필요하면 발행 수를 늘립니다. ‘퇴사 대비’를 고르면 그만큼 줄어도 모자라지 않아야 충분으로 봅니다. 지분 상한(기본 20%)은 새로 늘리는 지분에만 적용합니다. ‘우리 지분 지키기’는 각 회사에 필요한 만큼만 나눕니다. ‘기존사 지분 유지’는 기존 지분율을 지키고 우리 몫에서 나눕니다. 확정하면 그 달부터 새 지분과 함께 적힌 채용 인원까지 반영해 계산합니다. ‘확정 취소’로 되돌립니다. 앞 달을 다시 확정하거나 주식을 고치면 뒤 달의 확정은 지워집니다.', `<div class="pc-options">${sharePanel(vm).split('<div class="pc-choices">')[0].replace('<div class="pc-options">', '').replace(/<\/div>\s*$/, '')}</div>`)
    + step(5, '2호점 시점을 봅니다', '1호점 한도를 넘는 달에서 준비 기간을 거꾸로 셉니다. 새 회사가 들어오는 간격은 가정이라 바꿔 볼 수 있습니다.', secondPanel(vm).split('<div class="pc-choices">')[0] + '</section>')
    + `<section class="mcd-panel pc-notes"><h4>${icon('alert')}계약 전 확인</h4><ul>
      <li>인정 인원 = 산정 인원 × 지분율(소수점 버림). 중증 월 60시간 이상은 2명, 경증 남성 2명은 1명으로 셉니다. 끝수와 지배사업주(50% 초과) 처리는 공단에 확인하세요.</li>
      <li>지분안은 신주 발행 기준입니다. 기존 주주의 신주인수권, 정관, 제3자배정, 세무를 확인하세요.</li>
      <li>증자대금은 매출이 아닙니다. 회사 자본으로 들어옵니다.</li>
      <li>이익은 추정입니다. 인건비는 모두 주 15시간·최저시급으로 보며, 비장애 직원 급여와 임차료는 ‘기본값’의 월 운영비에 넣어야 빠집니다. 법인세는 넣지 않았습니다.</li>
      <li>장려금은 확정된 수입이 아닙니다. 2027년 부담기초액 1,342,000원은 최종 고시를 확인하세요.</li>
      <li>PDF는 내부 검토용입니다. 우리 이익과 다른 회사 지분이 들어 있으니 후보 회사에 그대로 보내지 마세요.</li>
      <li>‘ERP 저장’을 누르면 모든 달의 계획이 내 계정에 저장됩니다. 다른 기기에서는 같은 계정으로 메뉴를 다시 여세요. 저장만으로 지분이 확정되지 않습니다.</li></ul></section>`;
}

const monthsHtml = vm => vm.rows.map(r => `<button type="button" data-month="${r.month}" aria-pressed="${r.month === vm.month}"${r.plan.feasible ? '' : ' class="pc-off"'}>
  <small>${r.month.slice(0, 4)}</small><b>${Number(r.month.slice(5))}월</b>${vm.doc.changes[r.month] ? '<i title="바꾼 달"></i>' : ''}</button>`).join('');

export function mountCapacity(root, base, options = {}) {
  const {draft, persist} = options;
  let ownerStep = 0.1;
  let revision = draft.revision, dirty = false, saving = false, conflict = false;
  const allowed = options.allowed || (() => true);
  const today = options.today || new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul'}).format(new Date()).slice(0, 7);
  const preset = () => ({...emptyDoc(), ...JSON.parse(JSON.stringify(base.preset || {})), settings: {...base.preset?.settings}});
  let doc = preset(), month = options.month || base.month, tab = 'assign', vm, dialogView = null, notice = '';
  if (revision) {
    doc = readDoc(JSON.stringify(draft.doc), base.holders);
    const preferred = draft.doc.selectedMonth;
    if (typeof preferred === 'string' && computePlan(base,doc,month,today).rows.some(r=>r.month===preferred)) month = preferred;
  }

  const view = document.createElement('div');
  view.className = 'parent-cap';
  view.innerHTML = `<div class="pc-sync"><b class="pc-phase"></b><small role="status"></small><button type="button" data-act="export" hidden>수정본 내보내기</button><button type="button" data-act="reload" hidden>최신본 열기</button><button type="button" class="pc-main" data-act="persist">ERP 저장</button></div><div class="pc-top"><div class="pc-months" aria-label="달 선택"></div><button type="button" class="pc-plain" data-open="settings" aria-label="기본값">${icon('gear')}<span>기본값</span></button></div>
    <section class="pc-reserve" aria-label="고용 예비 인원">
      <div><b>유지 목표 ${MAINTAIN}명 · 지분 배분 기준 ${BASIS}명</b>
      <div role="status" aria-live="polite" aria-atomic="true"></div></div>
      <button type="button" data-act="refresh-reserve">직원관리 새로고침</button>
      <details><summary>회사별 영향과 집계 기준</summary><p class="pc-loss"></p><small>오늘 재직자와 근로조건 기준 추정 · 주 5일 가정 · 경증 성별 미확인 시 0.5명, 근로시간·장애 여부 미확인 시 제외합니다. 저장된 배분안은 바뀌지 않습니다.</small></details>
    </section>
    <div class="pc-kpis" aria-live="polite"></div>
    <div class="pc-tabs" role="tablist">${TABS.map(([id, name, i]) => `<button type="button" role="tab" id="pc-tab-${id}" aria-controls="pc-panel" data-tab="${id}">${icon(i)}${name}</button>`).join('')}</div>
    <div class="pc-alert" aria-live="polite"></div><div id="pc-panel" class="pc-panel" role="tabpanel"></div>
    <dialog class="pc-dialog" aria-labelledby="pc-dialog-title"></dialog>`;
  root.replaceChildren(view);
  const $ = q => view.querySelector(q), dialog = $('.pc-dialog');
  const reserve = $('.pc-reserve'), refresh = reserve.querySelector('button');
  let snapshot, loading = false;
  function drawReserve() {
    const info = snapshot === undefined ? {tone:'unknown',title:'직원관리 집계 중',note:''} : reserveStatus(snapshot,vm);
    reserve.dataset.tone = info.tone;
    reserve.querySelector('.pc-loss').textContent = info.detail || '';
    reserve.querySelector('summary').textContent = info.detail ? '회사별 영향과 집계 기준' : '집계 기준';
    reserve.querySelector('[role=status]').innerHTML = `<strong>${esc(info.title)}</strong><span>${esc(info.note)}</span>`;
  }
  async function refreshReserve() {
    if (loading || !allowed() || !view.isConnected) return;
    loading = refresh.disabled = true;
    try { snapshot = await options.loadReserve() ?? null; }
    catch { snapshot = null; }
    finally {
      loading = refresh.disabled = false;
      if (view.isConnected && allowed()) drawReserve();
      else reserve.replaceChildren();
    }
  }
  const status = $('.pc-sync small'), submit = $('[data-act=persist]');
  function display(message) {
    status.textContent = message;
    for (const el of view.querySelectorAll('.pc-sync [data-act=export],.pc-sync [data-act=reload]')) el.hidden = !conflict;
    if (conflict) lockActions();
    submit.disabled = saving || conflict || !dirty;
  }
  const current = () => revision ? '내 ERP에 저장됨 · v' + revision : '내 계정 · 저장된 계획 없음';
  const stale = '다른 기기에서 먼저 저장했습니다. 내 수정본은 미저장 상태입니다.';
  display(current());
  function save() {
    dirty = true;
    notice = '';
    display(conflict ? stale : '저장 전 · 모든 달의 계획');
  }
  async function reloadLatest() {
    view.inert = true;
    try {
      const latest = await options.loadLatest();
      if (!allowed() || !Number.isSafeInteger(latest?.revision) || latest.revision<=revision) throw new Error('STALE');
      const next = readDoc(JSON.stringify(latest.doc),base.holders);
      computePlan(base,next,month,today);
      doc = next; revision = latest.revision; dirty = conflict = false; notice = '';
      display(current()); render();
    } catch { display('최신본을 열지 못했습니다. 현재 수정본을 유지합니다.'); }
    finally { view.inert = false; }
  }
  async function writePlan() {
    if (!dirty || saving || conflict || !allowed()) return;
    saving = true;
    display('저장 중…');
    view.inert = true;
    try {
      const payload = structuredClone({...doc, selectedMonth:month});
      readDoc(JSON.stringify(payload),base.holders);
      const result = await persist(revision,payload);
      if (!allowed()) return;
      if (result?.conflict) { conflict = true; display(stale); return; }
      if (result?.revision !== revision+1) throw new Error('SAVE_FAILED');
      revision = result.revision;
      dirty = false;
      display(current());
    } catch {
      display('저장 실패 · 입력을 유지했습니다. 연결과 권한을 확인하고 다시 저장하세요.');
    } finally {
      view.inert = false;
      saving = false;
      submit.disabled = conflict || !dirty;
    }
  }
  const update = change => { doc = {...setValue(base, doc, month, change), settings: doc.settings}; };
  // 뒤 달의 확정은 옛 주주명부로 만든 것이라, 앞 달 명부가 바뀌면 지운다.
  const laterRegisters = () => Object.keys(doc.changes).filter(m => m > month && doc.changes[m].register).sort();
  function dropLater(confirmed = false) {
    const after = laterRegisters();
    if (!confirmed && after.length && !window.confirm(after.map(label).join(' · ') + '의 계산상 확정이 해제됩니다. 명부를 변경할까요?')) return null;
    for (const m of after) {
      delete doc.changes[m].register;
      if (!Object.keys(doc.changes[m]).length) delete doc.changes[m];
    }
    return after.length ? `${after.map(label).join(' · ')} 확정이 지워졌습니다. 다시 확정하세요` : '';
  }

  const input = (group, name, title, value, attrs = 'type="number" min="0" step="1"', id = '') => {
    const grouped = groupedFields.has(name);
    if (grouped) attrs = attrs.replace(/type="number" min="0" step="\d+"/,'type="text" inputmode="numeric" data-grouped');
    return `<label class="mcd-field"><span>${title}</span><input data-g="${group}" data-k="${name}"${id ? ` data-id="${esc(id)}"` : ''} value="${grouped ? groupedValue(value) : esc(value ?? '')}" ${attrs}></label>`;
  };
  const frame = (title, body) => `<header><h3 id="pc-dialog-title">${title}</h3><button type="button" class="pc-plain" data-act="close" aria-label="팝업 닫기">✕</button></header>${body}`;
  const n = 'type="number" min="0" step="1"', p = 'type="number" min="0" max="100" step="0.01"';

  const dialogs = {
    person: () => frame('개인 주주 추가', `<form class="pc-add-form"><label class="mcd-field"><span>주주 이름</span><input name="name" required maxlength="40" autofocus></label>
      <small>보유 주식 0주로 시작합니다. 추가 후 지분율을 입력하세요.</small>
      <button class="pc-main">${label(month)}부터 추가</button></form>`),
    add: () => frame('후보 추가', `<form class="pc-add-form"><label class="mcd-field"><span>회사 이름</span><input name="name" required maxlength="40"></label>
      <label class="mcd-field"><span>필요 인원 (명)</span><input name="need" type="number" min="1" step="1" value="1" required></label>
      <button class="pc-main">${label(month)}부터 추가</button></form>`),
    company: id => {
      const h = vm.state.holders.find(x => x.id === id);
      if (!h) return '';
      return frame(esc(h.name), `<div class="pc-facts"></div>
        ${h.parent ? `<div class="pc-form">${input('holders','targetPct','목표 지분율 (%)',h.targetPct,'type="number" inputmode="decimal" min="0" max="100" step="0.001" placeholder="인원 기준 자동"',id)}
          <button type="button" data-act="auto-share" data-id="${esc(id)}">인원 기준으로 복귀</button></div>
          <small>${label(month)}부터 적용 · 주 단위 올림 · 비우면 자동 계산합니다. 필요 인원은 유지되며 부족하면 추가 채용을 계산합니다.</small>` : ''}
        <div class="pc-form">${input('holders', 'name', '이름', h.name, 'type="text" maxlength="40"', id)}${input('holders', 'shares', '보유 주식', h.shares, n, id)}
        ${h.parent ? input('holders', 'cap', '계약 상한 (명)', h.cap, n + ' placeholder="없음"', id) + input('holders', 'limit', '지분 상한 (%)', h.limit, p + ' placeholder="없음"', id)
          : input('holders', 'min', '최소 지분 (%)', h.min, p, id) + `<label class="pc-toggle"><input type="checkbox" data-g="holders" data-k="farmer" data-id="${esc(id)}"${h.farmer ? ' checked' : ''}>농업인</label>`}</div>
        ${h.parent ? `<h4>${icon('people')}필요 인원 찾기</h4><div class="pc-form">${input('holders', 'staffTotal', '상시근로자 (명)', h.staffTotal, n, id)}${input('holders', 'staffAdded', '추가 상시인원 (태장 합산)', h.staffAdded, n, id)}${input('holders', 'employed', '지금 장애인 고용 (산정)', h.employed, n, id)}</div><div class="pc-suggest"></div>` : ''}
        <details><summary>삭제</summary><p>${label(month)}부터 뺍니다. <label><span></span> <select class="pc-heir">${vm.state.holders.filter(o => o.id !== id).map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></label>
          <button type="button" data-act="remove" data-id="${esc(id)}">삭제 확인</button></p></details>`);
    },
    settings: () => {
      const {staff, common} = vm.state, s = vm.settings;
      return frame('기본값', `<h4>${label(month)}부터</h4><div class="pc-form">${input('staff', 'severe', '중증 60시간 이상', staff.severe)}${input('staff', 'severeShort', '중증 60시간 미만', staff.severeShort)}
        ${input('staff', 'mildF', '경증 여성', staff.mildF)}${input('staff', 'mildM', '경증 남성', staff.mildM)}${input('staff', 'others', '비장애 상시근로자', staff.others)}
        ${input('common', 'credit', '산정 인원 직접 입력', common.credit || '', n + ' placeholder="자동"')}${input('common', 'base', '부담기초액 (원)', common.base)}${input('common', 'rate', '연동률 (%)', common.rate, p)}
        ${input('common', 'issued', '총 발행주식', common.issued || '', n + ' placeholder="주주 합계"')}</div><div class="pc-cert"></div>
        <h4>모든 달 공통</h4><div class="pc-form">${input('settings', 'capital', '계획 자본금 (원)', ['auto', 'min'].includes(s.capital) ? '' : s.capital, 'type="number" min="0" step="1000" placeholder="자동"')}${input('settings', 'ceiling', '회사 지분 상한 (%, 0=없음)', s.ceiling, p)}${input('settings', 'issuePrice', '신주 1주 가격 (원)', s.issuePrice)}
        ${input('settings', 'personMin', '우리 지분 최소 (%)', s.personMin, p)}${input('settings', 'running', '월 운영비 (원)', s.running, n + ' placeholder="비장애 급여·임차료 등"')}
        ${input('settings', 'hours', '신규 직원 하루 시간', s.hours, 'type="number" min="1" max="8" step="0.5"')}${input('settings', 'days', '신규 직원 주 근무일', s.days, 'type="number" min="1" max="6" step="1"')}
        ${input('settings', 'hourly', '시급 (원)', s.hourly, n + ' placeholder="그 해 최저시급"')}</div>
        <div class="pc-choices"><button type="button" data-act="clear">이 달 변경 지우기</button><button type="button" data-act="export">파일로 내보내기</button>
        <label class="pc-file">파일 불러오기<input type="file" accept="application/json,.json"></label><button type="button" data-act="reset">처음 상태로</button></div>`);
    },
    credits: () => {
      const {main} = vm, from = main.credit + main.hires * main.perHire, list = [from - 2, from, from + 2, from + 4, from + 6].filter(c => c > 0);
      const parents = main.plan.rows.map((r, i) => [r, i]).filter(([r]) => r.parent);
      const flags = main.plan.rows.map(r => r.parent);
      const block = (title, shares, total) => {
        const cases = list.map(c => countedOf(c, shares, total, flags));
        return `<h4>${title}</h4><div class="pc-scroll"><table><thead><tr><th>산정 인원</th>${list.map(c => `<th>${num(c)}명</th>`).join('')}</tr></thead><tbody>${parents.map(([r, i]) =>
          `<tr><th>${esc(r.name)}</th>${cases.map(c => `<td${c[i] < (r.need || 0) ? ' class="pc-bad-t"' : ''}>${num(c[i])}명</td>`).join('')}</tr>`).join('')}
          <tr><th>월 매출 가능</th>${cases.map(c => `<td>${man(sum(parents.map(([r, i]) => Math.min(c[i], r.need || 0))) * vm.price)}</td>`).join('')}</tr></tbody></table></div>`;
      };
      return frame('인원별 비교', block('지금 지분', main.now.map(r => r.shares), main.issued) + (main.plan.feasible ? block('지분안', main.plan.rows.map(r => r.planned), main.plan.total) : ''));
    },
  };

  function live() {
    if (dialogView.name === 'company') {
      const h = vm.state.holders.find(x => x.id === dialogView.id);
      const now = vm.main.now.find(x => x.id === h.id), rows = [['지금 지분', pct(now.pct)]];
      if (h.parent) rows.push(['지금 인정', num(now.counted) + '명'], ['유지되는 산정 인원', now.keepAt ? num(now.keepAt) + '명 이상' : '–']);
      if (h.parent) {
        const plan = vm.main.plan, row = plan.rows.find(r => r.id === h.id);
        const counts = countedOf(vm.main.credit, plan.rows.map(r=>r.planned), plan.total, plan.rows.map(r=>r.parent));
        if (plan.feasible) rows.push(['계획 지분', pct(row.pct)], [num(vm.main.credit) + '명 기준 산입', num(counts[plan.rows.indexOf(row)]) + '명'],
          [row.delta < 0 ? '양도' : '추가 매입', row.delta < 0 ? num(-row.delta) + '주' : won(row.delta * (positive(vm.settings.issuePrice) || PAR))]);
        else rows.push(['배분 불가', esc(plan.reasons[0])]);
      }
      dialog.querySelector('h3').textContent = h.name;
      dialog.querySelector('.pc-facts').innerHTML = rows.map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`).join('');
      const heir = dialog.querySelector('details label');
      heir.hidden = !h.shares;
      heir.querySelector('span').textContent = num(h.shares) + '주를 넘겨받을 주주';
    }
    const suggest = $('.pc-suggest'), cert = $('.pc-cert');
    if (suggest) {
      const h = vm.state.holders.find(x => x.id === dialogView.id), rate = dutyRate(month);
      const staff = Math.floor(positive(h.staffTotal)), added = Math.floor(positive(h.staffAdded)), employed = positive(h.employed);
      const {after, need: lack} = obligation(staff, added, employed, rate), total = staff + added;
      const common = {staff: total, base: vm.state.common.base, rate, minimumMonthly: (minimumHourly(Number(month.slice(0, 4))) ?? minimumHourly(2027)) * 209};
      const saving = levy({...common, employed}) - levy({...common, employed: employed + (h.need || 0)}), fee = (h.need || 0) * vm.price;
      suggest.innerHTML = !staff ? '' : `<div class="pc-facts"><div><small>의무 ${rate}%</small><b>${num(after)}명</b></div><div><small>모자란 인원</small><b>${num(lack)}명</b></div>
        <div><small>부담금 절감 − 용역비</small><b>${signed(saving - fee)}원/월</b></div></div>${total < 50 ? chip('todo', 'alert', '50인 미만 · 의무 없음') : lack !== (h.need || 0) ? `<button type="button" class="pc-main" data-act="use-need" data-id="${esc(h.id)}" data-value="${lack}">필요 인원 ${num(lack)}명으로 적용</button>` : ''}`;
    }
    if (cert) {
      const {staff} = vm.state, c = certification(staff);
      cert.innerHTML = `<div class="pc-chips">${chip('good', 'people', `산정 ${num(vm.main.credit)}명`)}${chip('good', 'coin', `1명 ${won(vm.price)}`)}${chip(c.enough ? 'good' : 'bad', c.enough ? 'check' : 'alert', '장애인 10명')}
        ${staff.others ? chip(c.ratio ? 'good' : 'bad', c.ratio ? 'check' : 'alert', '장애인 30%') + chip(c.heavyRatio ? 'good' : 'bad', c.heavyRatio ? 'check' : 'alert', `중증 ${num(c.heavyNeed)}명`) : chip('todo', 'alert', '비율 미검사 · 비장애 인원 입력')}</div>`;
    }
  }

  function lockActions() {
    if (conflict || vm.duplicates.length) {
      for (const button of view.querySelectorAll('[data-act=apply],[data-act=unapply],[data-act=report],[data-act=executive],[data-act=xlsx]')) button.disabled = true;
    }
  }
  function render() {
    vm = computePlan(base, doc, month, today);
    drawReserve();
    $('.pc-phase').textContent = label(month) + (vm.confirmed ? (vm.pending || vm.countsPending ? ' · 확정 후 변경안' : ' · 계산상 확정') : ' · 미확정');
    // 입력 중인 칸은 다시 그린 뒤 그대로 돌려놓아 글자와 커서를 지킨다.
    const active = $('.pc-panel').contains(document.activeElement) && document.activeElement.matches('input') ? document.activeElement : null;
    const strip = $('.pc-months'), scroll = strip.scrollLeft;
    const previousMonth = strip.querySelector('[aria-pressed=true]')?.dataset.month;
    strip.innerHTML = monthsHtml(vm); strip.scrollLeft = scroll;
    const selected = strip.querySelector('[aria-pressed=true]');
    if (selected && previousMonth !== month) {
      const rect = selected.getBoundingClientRect(), band = strip.getBoundingClientRect();
      if (rect.left < band.left || rect.right > band.right) strip.scrollLeft += rect.left-band.left-(band.width-rect.width)/2;
    }
    $('.pc-kpis').innerHTML = kpis(vm);
    for (const button of view.querySelectorAll('.pc-tabs [role=tab]')) {
      const on = button.dataset.tab === tab;
      button.setAttribute('aria-selected', String(on)); button.tabIndex = on ? 0 : -1;
    }
    $('.pc-panel').setAttribute('aria-labelledby', 'pc-tab-' + tab);
    $('.pc-alert').innerHTML = (tab === 'guide' ? '' : banner(vm)) + (notice ? chip('bad', 'alert', esc(notice)) : '');
    $('.pc-panel').innerHTML = {assign: value=>assignPanel(value,ownerStep), share: sharePanel, profit: profitPanel, second: secondPanel, guide: () => guidePanel(today)}[tab](vm);
    lockActions();
    if (active) {
      const {g, k, id} = active.dataset;
      const twin = [...$('.pc-panel').querySelectorAll('input')].find(x => x.dataset.g === g && x.dataset.k === k && x.dataset.id === id);
      if (twin) {
        if (k === 'fixedPct') active.defaultValue = twin.value;
        twin.replaceWith(active); active.focus({preventScroll: true});
      }
    }
    if (dialog.open) live();
  }
  function open(name, id) {
    dialogView = {name, id, opener: document.activeElement};
    dialog.innerHTML = dialogs[name](id);
    if (!dialog.open) dialog.showModal();
    live();
  }
  function refocus(target) {
    const {bump, id, set, value, tab: t, month: m} = target.dataset;
    if (m && target.closest('.pc-cols')) {
      $('.pc-cols [aria-pressed=true]').focus();
      return;
    }
    const list = [...view.querySelectorAll('button')];
    list.find(b => (bump && b.dataset.bump === bump && b.dataset.id === id) || (set && b.dataset.set === set && b.dataset.value === value)
      || (t && b.getAttribute('role') === 'tab' && b.dataset.tab === t) || (m && b.dataset.month === m))?.focus({preventScroll: true});
  }

  view.addEventListener('beforeinput', event => {
    const field = event.target;
    if (!field.hasAttribute('data-grouped') || field.selectionStart !== field.selectionEnd) return;
    const pos = field.selectionStart;
    if (event.inputType === 'deleteContentBackward' && field.value[pos-1] === ',')
      field.setSelectionRange(pos-1,pos-1);
    if (event.inputType === 'deleteContentForward' && field.value[pos] === ',')
      field.setSelectionRange(pos+1,pos+1);
  });
  view.addEventListener('input', event => {
    const {g: group, k: name, id} = event.target.dataset;
    // 발행주식은 지우고 다시 쓰는 중간값으로 뒤 달 확정이 풀리지 않도록 change에서 처리한다.
    if (event.target.hasAttribute('data-grouped') && !formatInteger(event.target)) return;
    if (!group || name === 'issued' || name === 'shares') return;
    if (name === 'fixedPct') {
      if (!event.target.validity.valid || !event.target.value) {
        event.target.reportValidity(); return;
      }
      update({group,id,key:name,value:Number(event.target.value)});
      save(); render(); return;
    }
    if (name === 'targetPct' && !event.target.validity.valid) {
      event.target.reportValidity();
      return;
    }
    const raw = event.target.type === 'checkbox' ? event.target.checked
      : event.target.hasAttribute('data-grouped') ? event.target.value.replaceAll(',','') : event.target.value.trim();
    if (group === 'settings') doc.settings = {...doc.settings, [name]: name === 'capital' && raw === '' ? 'auto' : raw};
    else {
      let value = raw;
      if (name !== 'name' && name !== 'farmer') {
        value = raw === '' ? (['cap', 'limit', 'need', 'targetPct'].includes(name) ? null : 0)
          : ['rate', 'limit', 'min', 'targetPct'].includes(name) ? positive(raw) : Math.floor(positive(raw));
        if (value !== null) value = Math.min(value, LIMITS[name] ?? value);
      }
      if (raw !== '' && typeof value === 'number' && Number(raw) !== value) {
        event.target.value = groupedFields.has(name) ? num(value) : value;
        event.target.dataset.previous = event.target.value;
      }
      update({group, id, key: name, value, force: name === 'base' && value > 0});
    }
    save(); render();
  });
  view.addEventListener('submit', event => {
    event.preventDefault();
    const data = new FormData(event.target), name = String(data.get('name')).trim(), id = 'x' + (doc.added.length + 1) + '-' + Date.now().toString(36);
    if (!name) return;
    if (vm.state.holders.some(h => h.name === name)) {
      const field = event.target.elements.name;
      field.setCustomValidity('같은 이름이 이미 있습니다');
      field.reportValidity();
      field.addEventListener('input', () => field.setCustomValidity(''), {once: true});
      return;
    }
    if (dialogView.name === 'person') {
      // 기존 제외 표시를 이용해 추가한 달부터만 노출한다.
      doc.added.push({id, name, parent:false, shares:0, min:0, farmer:false, gone:true});
      update({group:'holders', id, key:'gone', value:false, force:true});
      save(); dialog.close(); tab = 'assign'; render();
      const input = view.querySelector(`.pc-owner [data-id="${id}"][data-k=fixedPct]`);
      input?.focus(); input?.select();
      return;
    }
    doc.added.push({id, name, parent: true, shares: 0, need: null, cap: null, limit: null});
    update({group: 'holders', id, key: 'need', value: Math.min(LIMITS.need, Math.max(1, Math.floor(positive(data.get('need')))))});
    save(); dialog.close(); tab = 'assign'; render();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open || !dialogView) return;
    const {opener, name, id} = dialogView;
    dialogView = null; dialog.replaceChildren();
    if (document.activeElement !== document.body) return;
    const buttons = [...view.querySelectorAll('[data-open]')];
    const replacement = buttons.find(b => b.dataset.open === name && b.dataset.id === id && b.className === opener.className);
    (replacement || $('#pc-tab-' + tab)).focus();
  });
  view.addEventListener('change', event => {
    if (event.target.dataset.k === 'targetPct' && !event.target.validity.valid) {
      event.target.value = vm.state.holders.find(h=>h.id===event.target.dataset.id)?.targetPct ?? '';
      return;
    }
    if (event.target.matches('[data-person-step]')) { ownerStep=Number(event.target.value); return; }
    if (event.target.dataset.k === 'fixedPct') {
      if (!event.target.validity.valid || !event.target.value) event.target.value = event.target.defaultValue;
      return;
    }
    if (event.target.matches('[data-taker]')) {
      update({group:'common',key:'monthTaker',value:event.target.value});
      save(); render(); $('[data-taker]')?.focus(); return;
    }
    const {g, k} = event.target.dataset;
    if (g === 'holders' && k === 'shares') {
      const field = event.target, id = field.dataset.id;
      const holder = vm.state.holders.find(h => h.id === id);
      const pool = !holder.parent && doc.added.some(h => h.id === id)
        && vm.state.holders.filter(h => !h.parent && h.id !== id && !doc.added.some(x => x.id === h.id)).sort((a,b) => b.shares-a.shares)[0];
      const value = Math.min(Number(field.value.replaceAll(',','')), LIMITS.shares, pool ? holder.shares + pool.shares : Infinity);
      const dropped = value === holder.shares ? null : dropLater();
      field.value = field.dataset.previous = num(dropped === null ? holder.shares : value);
      if (dropped === null) return;
      if (pool) update({group:g, id:pool.id, key:k, value:pool.shares - (value - holder.shares)});
      update({group:g, id, key:k, value});
      save(); notice = dropped; render(); return;
    }
    if (g === 'common' && k === 'issued') {
      const held = sum(vm.state.holders.map(h => h.shares)), value = Number(event.target.value.replaceAll(',',''));
      if (!event.target.validity.valid || value > LIMITS.issued || (value > 0 && value < held)) {
        event.target.setCustomValidity(`주주 합계 ${num(held)}주부터 ${num(LIMITS.issued)}주까지 정수로 입력하거나 비워 주세요`);
        event.target.reportValidity();
        event.target.setCustomValidity('');
        event.target.value = event.target.dataset.previous = groupedValue(vm.state.common.issued || '');
        return;
      }
      if (value === vm.state.common.issued) return;
      const dropped = (value || held) !== vm.main.issued ? dropLater() : '';
      if (dropped === null) {
        event.target.value = event.target.dataset.previous = groupedValue(vm.state.common.issued || '');
        return;
      }
      update({group: g, key: k, value});
      save(); if (dropped) notice = dropped; render();
      return;
    }
    if (event.target.type !== 'file' || !event.target.files[0]) return;
    const file = event.target.files[0], source = dialogView;
    event.target.value = '';
    file.text().then(text => {
      const imported = readDoc(text, base.holders);
      if (!dialog.open || dialogView !== source) return;
      const warning = dirty ? '저장하지 않은 수정 내용이 사라집니다. ' : '';
      if (!window.confirm(warning + '모든 달의 계획을 선택한 파일로 교체할까요? ERP 저장은 별도입니다.')) return;
      doc = imported; save(); dialog.close(); render();
    })
      .catch(() => { if (dialogView !== source) return; notice = '불러올 수 없는 파일입니다'; dialog.close(); render(); });
  });
  view.addEventListener('keydown', event => {
    if (event.target.getAttribute('role') !== 'tab' || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const at = TABS.findIndex(t => t[0] === tab);
    tab = TABS[(at + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
    render(); $('#pc-tab-' + tab).focus();
  });
  view.addEventListener('click', async event => {
    if (event.target === dialog) {
      // 팝업 안쪽 여백은 닫지 않고 바깥만 닫는다.
      const box = dialog.getBoundingClientRect(), {clientX: x, clientY: y} = event;
      if (x < box.left || x > box.right || y < box.top || y > box.bottom) dialog.close();
      return;
    }
    const target = event.target.closest('button');
    if (!target || target.closest('form')) return;
    const {tab: chosen, month: at, open: name, id, bump, set, value, act} = target.dataset;
    if (target.dataset.person) {
      const action = target.dataset.person;
      const person = vm.main.plan.rows.find(r=>!r.parent && r.id===id);
      const fixed = value => update({group:'holders',id,key:'fixedPct',value});
      if (action === 'rest' || action === 'proportional') {
        if (has(person?.fixedPct)) fixed(null);
        update({group:'common', key:'monthTaker', value:id || ''});
      } else {
        const basePct = person.fixedPct ?? (vm.main.plan.feasible ? person.pct : vm.main.now.find(r=>r.id===id).pct);
        const next = basePct + (action==='lock'?0:Number(action)*ownerStep);
        fixed(action==='lock' && has(person.fixedPct) ? null : Math.min(100, Math.max(0, Number(next.toFixed(3)))));
      }
      save(); render();
      [...view.querySelectorAll('[data-person]')].find(b=>b.dataset.person===action && b.dataset.id===id)?.focus({preventScroll:true});
      return;
    }
    if (act === 'refresh-reserve') return refreshReserve();
    if (act === 'persist') return writePlan();
    if (act === 'reload' && conflict) {
      if (!window.confirm('현재 수정본을 버리고 최신 저장본을 여시겠습니까? 보관하려면 취소 후 수정본을 내보내세요.')) return;
      return reloadLatest();
    }
    if ((conflict || vm.duplicates.length) && ['apply','unapply','report','executive','xlsx'].includes(act)) return;
    if (name) return open(name, id);
    if (act === 'close') return dialog.close();
    if (act === 'auto-share') {
      const field = dialog.querySelector('[data-k=targetPct]');
      field.value = '';
      field.dispatchEvent(new Event('input', {bubbles:true}));
      return;
    }
    if (act === 'executive' || act === 'xlsx') {
      if (!allowed() || !vm.main.plan.feasible || vm.broken) return;
      const snapshot = {...vm, saveState:dirty?'ERP 미저장':current()};
      try {
        if (act === 'executive') return showReport(view, snapshot, allowed, executiveReport(snapshot), '태장_증자배분안');
        target.disabled = true;
        const bytes = await workbook(snapshot);
        if (!target.isConnected || !allowed() || conflict) return;
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([bytes], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
        link.download = `태장_증자배분안_${snapshot.month}.xlsx`;
        link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href), 10000);
      } catch {
        notice = '파일을 만들지 못했습니다. 주식 수와 배분 조건을 확인하고 다시 시도하세요.';
        render();
      } finally { target.disabled = false; }
      return;
    }
    if (act === 'report') {
      if (allowed() && vm.main.plan.feasible && !vm.broken) showReport(view, {...vm, saveState:dirty?'ERP 미저장':current()}, allowed);
      return;
    }
    if (chosen) { tab = chosen; notice = ''; }
    else if (at) { month = at; notice = ''; }
    else if (bump) {
      const h = vm.state.holders.find(x => x.id === id);
      update({group: 'holders', id, key: 'need', value: Math.max(0, (h.need || 0) + Number(bump))});
      save();
    } else if (set) {
      doc.settings = {...doc.settings, [set]: set === 'mode' || value === 'min' || value === 'auto' ? value : Number(value)};
      save();
    } else if (act === 'apply') {
      const {plan, hires, perHire, credit} = vm.main;
      if ((!vm.pending && !vm.countsPending) || vm.broken) return;
      const counts = serviceCounts(vm.base, plan.rows);
      const after = vm.pending ? laterRegisters() : [];
      const details = [label(month)+'부터 계산상 확정 · 배정 '+vm.main.demand+'명 · '+num(plan.total)+'주',
        hires ? '추가 채용 '+num(hires)+'명 포함' : '',
        ...vm.main.contracts.map(c=>c.name+' 계약 상한 '+c.cap+'명 → '+c.need+'명 협의 필요'),
        after.length ? after.map(label).join(' · ')+'의 후속 확정이 지워집니다.' : '',
        'ERP 저장 후 같은 계정의 해당 월 용역서류에 산입 인원을 연결합니다. 계약 상한과 고용 현황은 별도로 확인하세요.',
        ...vm.base.holders.filter(h=>Object.hasOwn(counts,h.companyId)).map(h=>h.name+' '+counts[h.companyId]+'명'),
        '계속할까요?'];
      if (!window.confirm(details.filter(Boolean).join('\n'))) return;
      const dropped = vm.pending ? dropLater(true) : '';
      // 같은 달에 다시 확정할 때 hires는 앞서 반영한 채용 외에 더 필요한 인원이다.
      const previous = doc.changes[month]?.register;
      const register = previous && !vm.pending ? {...previous, serviceCounts:counts} :
        {...previous, serviceCounts: counts, issued: plan.total, shares: Object.fromEntries(plan.rows.map(r => [r.id, r.planned])),
        hires: (previous?.hires || 0) + hires};
      if (hires) {
        const kind = perHire === 2 ? 'severe' : 'severeShort';
        register.staff = {...previous?.staff, [kind]: vm.state.staff[kind] + hires};
        if (vm.state.common.credit > 0) register.credit = credit + hires * perHire;
      }
      doc.changes[month] = {...doc.changes[month], register};
      save(); if (dropped) notice = dropped;
    } else if (act === 'unapply') {
      if (!window.confirm(label(month)+'의 계산상 확정을 취소할까요? 다음 달 이후 계산이 달라질 수 있습니다. ERP 저장은 별도입니다.')) return;
      delete doc.changes[month]?.register;
      if (doc.changes[month] && !Object.keys(doc.changes[month]).length) delete doc.changes[month];
      save();
    } else if (act === 'use-need') {
      update({group: 'holders', id, key: 'need', value: Number(value)});
      save();
    } else if (act === 'remove') {
      const leaving = vm.state.holders.find(h => h.id === id), heir = vm.state.holders.find(h => h.id === $('.pc-heir')?.value);
      if (leaving.shares && !heir) return;
      const laterShares = Object.entries(doc.changes).some(([m, c]) => m > month && c.register?.shares[id] > 0);
      const dropped = leaving.shares || laterShares ? dropLater() : '';
      if (dropped === null) return;
      if (leaving.shares) update({group: 'holders', id: heir.id, key: 'shares', value: heir.shares + leaving.shares});
      update({group: 'holders', id, key: 'shares', value: 0});
      update({group: 'holders', id, key: 'gone', value: true});
      save(); if (dropped) notice = dropped; dialog.close();
    } else if (act === 'clear') {
      if (!window.confirm(label(month)+'의 변경값과 계산상 확정을 삭제할까요? 이후 월에도 영향을 줍니다.')) return;
      delete doc.changes[month]; save(); dialog.close(); }
    else if (act === 'clear-old') {
      const past = Object.keys(doc.changes).filter(m=>m<base.month).sort();
      const list = past.map(m=>label(m)+(doc.changes[m].register?' (확정 포함)':'')).join(' · ');
      if (!window.confirm(list+'의 변경을 모두 지울까요? 이후 월의 인원과 지분도 달라질 수 있습니다.')) return;
      for (const m of past) delete doc.changes[m];
      save();
    }
    else if (act === 'reset') {
      if (!window.confirm('모든 달을 처음 상태로 되돌릴까요? ERP 저장을 눌러야 반영됩니다.')) return;
      doc = preset();
      save();
      dialog.close();
    } else if (act === 'export') {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 1)], {type: 'application/json'}));
      link.download = `주주정원_계획_${today}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return;
    } else return;
    render(); refocus(target);
  });
  render();
  refreshReserve();
  // 다른 화면으로 이동하면 타이머와 리스너를 해제한다.
  const resume = () => {
    if (!view.isConnected || !allowed()) {
      clearInterval(timer);
      document.removeEventListener('visibilitychange',resume);
      reserve.replaceChildren();
    } else if (!document.hidden) refreshReserve();
  };
  const timer = setInterval(resume, 300000);
  document.addEventListener('visibilitychange',resume);
  return {hasUnsavedChanges:()=>dirty || saving};
}
