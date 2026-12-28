import { rosterFacts } from './erp-parent-quick.mjs';

const labels = ['1차 등기 발송 완료','2차 등기 발송 예정','2차 등기 발송 완료'];
const normalize = value => value.replace(/\s/g,'').toLowerCase();

export async function openMail(ui, refresh) {
  const { el, input, field, button, hold, rpc } = ui;
  const body = el('div',{class:'parent-mail',text:'등기 명단을 불러오는 중…'});
  ui.openDialog('등기 발송 관리',body);
  let data, prospects;
  try {
    [data,prospects] = await Promise.all([rpc('erp_sales_parent_mail_list',{}),rpc('erp_sales_parent_list',{})]);
  } catch {
    if (body.isConnected) body.replaceChildren('등기 명단을 불러오지 못했습니다.',button('다시 시도',()=>openMail(ui,refresh)));
    return;
  }
  if (!body.isConnected) return;
  const first = prospects.items.filter(ui.mailed).map(p=>({name:p.name,address:rosterFacts(p.memo).address}));
  const groups = [first,data.items.filter(x=>!x.sent_on),data.items.filter(x=>x.sent_on)];
  const picked = new Set();
  let mode = 1;
  const query = input({type:'search',placeholder:'회사명 또는 주소', 'aria-label':'등기 검색',oninput:draw});
  const region = el('select',{'aria-label':'등기 지역',onchange:draw},el('option',{value:'',text:'전국'}),
    ...[...new Set(data.items.map(x=>x.region))].sort((a,b)=>a.localeCompare(b,'ko')).map(text=>el('option',{text,value:text})));
  const date = input({type:'date',required:true,max:data.today,name:'mail-date',onchange:update});
  const list = el('div',{class:'mail-rows'});
  const status = el('div',{role:'status'});
  const filters = labels.map((name,i)=>button(name+' '+groups[i].length+'곳',()=>{
    mode=i; query.value=''; region.value=''; draw();
  }));
  const review = button('선택 확인',confirmRows,{kind:'button'});
  const clear = button('선택 해제',()=>{picked.clear();draw();});
  const tools = el('div',{class:'ppl-actions'},field('실제 발송일',date),review,clear);
  const search = el('div',{class:'mail-search'},field('등기 검색',query),field('지역',region));
  const actions = el('div',{class:'ppl-actions'},...filters);
  const selectAll = input({type:'checkbox',onchange:()=>{
    for (const row of visible) selectAll.checked ? picked.add(row) : picked.delete(row);
    draw();
  }});
  const bulk = el('label',{},selectAll,' 검색 결과 전체 선택');
  let visible = [];
  function update() {
    const n = visible.filter(x=>picked.has(x)).length;
    selectAll.checked = !!n && n===visible.length;
    selectAll.indeterminate = !!n && n<visible.length;
    selectAll.disabled = !visible.length;
    status.textContent = '조회 '+visible.length+'곳'+(picked.size ? ' · 총 '+picked.size+'곳 선택'+
      (picked.size>n ? ' (현재 목록 밖 '+(picked.size-n)+'곳 포함)' : '') : '');
    review.textContent = picked.size+'곳 선택 확인';
    review.disabled = clear.disabled = !picked.size;
    hold(!!picked.size,false);
  }
  function line(row, editable) {
    const check = editable && input({type:'checkbox',checked:picked.has(row),'aria-label':row.name,
      onchange:()=>{check.checked ? picked.add(row) : picked.delete(row); update();}});
    return el(editable?'label':'div',{class:'mail-row'},check,
      el('div',{},el('strong',{text:row.name}),row.sent_on && ' · '+row.sent_on,
        el('div',{text:row.address||'주소 미등록'})));
  }
  function draw() {
    const editable = mode===1 && data.can_write;
    filters.forEach((b,i)=>b.setAttribute('aria-pressed',String(mode===i)));
    region.parentElement.hidden = mode===0;
    visible = groups[mode].filter(r=>(!region.value||r.region===region.value) &&
      normalize([r.name,r.address,r.sent_on].join(' ')).includes(normalize(query.value)));
    tools.hidden = bulk.hidden = !editable;
    if (!actions.isConnected) body.replaceChildren(actions,search,tools,bulk,status,list);
    list.replaceChildren(...visible.map(r=>line(r,editable)));
    if (!visible.length) list.textContent='해당 기업이 없습니다.';
    list.scrollTop=0;
    update();
  }
  function confirmRows() {
    if (!picked.size || !date.reportValidity()) return;
    const rows = [...picked];
    const sent = date.value;
    const back = button('선택 수정',draw);
    const message = el('p',{role:'alert'});
    const save = button('발송 완료 기록',async()=>{
      if (save.disabled) return;
      save.disabled=back.disabled=true;
      hold(true,true);
      try {
        await rpc('erp_sales_parent_mail_record',{p_rows:rows.map(({id,revision})=>({id,revision})),p_sent_on:sent});
      } catch (err) {
        hold(true,false);
        back.disabled=save.disabled=false;
        message.textContent = String(err?.message).includes('ERP_PARENT_MAIL_CHANGED')
          ? '명단이 변경되었거나 이미 처리됐습니다. 창을 다시 열어 완료 목록을 확인하세요.'
          : '저장 여부를 확인하지 못했습니다. 완료 목록을 확인한 후 다시 시도하세요.';
        return;
      }
      hold(false,false);
      picked.clear();
      void refresh();
      body.replaceChildren(el('p',{role:'status',text:sent+' · '+rows.length+'곳 발송 완료 기록을 저장했습니다.'}),
        button('등기 목록 다시 보기',()=>openMail(ui,refresh)),button('닫기',()=>ui.closeDialog()));
    },{kind:'button'});
    list.replaceChildren(...rows.map(r=>line(r,false)));
    list.scrollTop=0;
    body.replaceChildren(el('strong',{text:sent+' · 2차 등기 '+rows.length+'곳'}),
      '실제로 발송한 기업만 포함됐는지 확인하세요. 우편을 보내지 않고 이력만 저장합니다.',
      list,message,el('div',{class:'ppl-actions'},back,save));
    back.focus();
  }
  draw();
}
