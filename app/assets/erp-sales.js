/* ERP V1 uses the existing shell, authoring styles and server-owned RPC permissions. */
(() => {
 'use strict';
 const el=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;if(cls)n.className=cls;return n;};
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date());
 const monthEnd=date=>new Date(Date.UTC(Number(date.slice(0,4)),Number(date.slice(5,7)),0)).toISOString().slice(0,10);
 const money=v=>Number(v||0).toLocaleString('ko-KR')+'원';
 const taxChoices=[['taxable','과세 (10%)'],['exempt','면세'],['zero_rated','영세율']];
 const kinds={product:'상품',service:'용역',material:'원재료',packaging:'포장재',company:'기업',individual:'개인',draft:'작성 중',confirmed:'확정',active:'진행 중',ended:'종료',preparing:'배송 준비',shipped:'발송',delivered:'배송 완료',acquisition:'확보',management:'담당',support:'지원'};
 const allowed=()=>{const a=window.TaejangApp;return a?.hasCapabilityContract?.()&&a.can?.('erp_sales.read')&&a.getActualRoles?.().includes('operations_manager')&&a.getEffectiveRoles?.().includes('operations_manager')&&!a.getAccessContext?.()?.role_simulation?.active;};
 let productAutomation=false, settlementAutomation=false;
 let operationFocus,editorOpener,payoutBack;
 let root,status,body,editor,editorDialog,dialogStatus,state,phase2=false,phase3=false,phase4=false,payoutQueue=false,adjustmentQueue=false,adjustmentFollowups=false,amountAdjustments=false,contractMonthLookup=false,tab='sales',busy=false,epoch=0;
 let billing=null,compensationId=null;
 let contractMonth=today().slice(0,7), salesTab='sales';
 let contractPeriod='all',adjustmentKind='',adjustmentStage='approval',masterView='customer';
 const payoutFilters={kind:'',overdue:false};
 const receivableFilters={party:'',from:'',to:''};
 const purchaseRange={from:today().slice(0,7)+'-01',to:today()};
 let closeMonth=today().slice(0,7);
 const filters={from:today().slice(0,7)+'-01',to:monthEnd(today()),party:'',kind:'',status:'',agent:''};
 const report=(message,error=false)=>{if(!root?.isConnected)return;const target=editorDialog?.isConnected&&editorDialog.open?dialogStatus:status;target.textContent=message;target.className=error?'message error':'message';target.hidden=!message;};
 function errorText(error, fallback){const m=String(error?.message||error);if(/PGRST202|does not exist|404/.test(m))return '이 환경은 매출 기능의 데이터 준비가 완료되지 않았습니다. 담당자에게 확인해 주세요.';
  if(/ERP_PARENT_.*(PAYOUT|COMMISSION|COMPENSATION)|ERP_PAYOUT_.*PARENT/.test(m))return '모회사 영업보상은 지급 대기 탭에서 약정별로 처리해 주세요.';
  if(m.includes('ERP_ASSIGNMENT_DATE_ORDER'))return '시작일을 앞당겨 정정하려면 기존 담당 영업자를 선택해 주세요.';
  if(m.includes('ERP_ASSIGNMENT_HISTORY_OVERLAP'))return '직전 담당의 시작일보다 앞선 날짜입니다. 담당 이력을 확인해 주세요.';
  if(m.includes('ERP_WORKSPACE_REVISION_CONFLICT'))return '다른 사람이 이 기록을 수정했습니다. 목록을 다시 열어 최신 내용을 확인해 주세요.';
  if(m.includes('ERP_GIFT_DUPLICATE_ITEM'))return '같은 품목은 한 줄로 합쳐 수량을 입력해 주세요.';
  if(m.includes('ERP_GIFT_'))return '발송일, 받는 분, 사용 중인 품목과 수량을 확인해 주세요.';
  if(m.includes('ERP_INVALID_ASSIGNMENT'))return '활성 거래처와 활성 영업자를 선택하고 관계 시작일을 확인해 주세요.';
  if(m.includes('erp_sales_one_relation'))return '이 거래처에 해당 영업자의 같은 관계가 이미 등록돼 있습니다.';
  if(m.includes('erp_sales_items_code_check'))return '품목코드를 1~50자로 입력하거나 품목코드 자동 생성을 선택해 주세요.';
  if(m.includes('erp_sales_supplier_due_day_valid'))return '월 지정일을 1일부터 31일 사이의 정수로 입력해 주세요.';
  if(m.includes('ERP_SUPPLIER_DUE_DATE_MISMATCH'))return '거래에 저장된 공급처 월 지급 예정일을 확인해 주세요.';
  if(m.includes('ERP_INVALID_SUPPLIER'))return '사용 중인 공급처를 다시 선택해 주세요.';
  if(/23505|duplicate|unique/.test(m))return '이미 등록된 정보입니다. 기존 거래처·품목 또는 계약 월 매출을 확인해 주세요.';
  const codes={ERP_PARENT_REGISTERED_LOCKED:'모회사 유치 현황에서 월간 용역 서류에 등재한 거래처입니다. 서류 연결은 바꿀 수 없습니다.',ERP_AUTOMATED_AMOUNT_CHANGE_UNSUPPORTED:'자동 연결 매출의 확정 후 금액 변경은 아직 지원하지 않습니다. 초안에서 가격을 확인한 뒤 확정해 주세요.',ERP_USE_PRODUCT_EDITOR:'자동 연결 상품 판매 화면에서 수정해 주세요.',ERP_ITEM_DEFAULTS_REQUIRED:'품목의 공급처·매입원가를 먼저 등록해 주세요.',ERP_SPLIT_SUPPLIER_OR_TERMS_REQUIRED:'공급처·영업비·출고 방식이 같은 상품끼리 판매를 등록해 주세요.',ERP_SUPPLIER_PREFIX_IMMUTABLE:'공급처 접두어는 최초 등록 후 변경할 수 없습니다.',ERP_INVALID_ITEM_DEFAULTS:'공급처·원가·영업비 조건을 확인해 주세요.',ERP_INVALID_PRICE:'가격·수량과 부가세 구분을 확인해 주세요.',ERP_ADJUSTMENT_CANCELLED_SALE:'취소 승인된 거래는 매출 금액을 다시 조정할 수 없습니다.',ERP_INVALID_MONTH:'조회할 매출 월을 확인해 주세요.',ERP_ADJUSTMENT_CANCELLED_PAYOUT:'취소가 승인된 거래에서는 새 지급을 승인하거나 완료할 수 없습니다.',ERP_PERIOD_CLOSED:'마감된 월입니다. 다른 기록일을 선택하거나 마감 상태를 확인해 주세요.',ERP_ADJUSTMENT_INVALID_INPUT:'조정 사유와 입력값을 확인해 주세요.',ERP_ADJUSTMENT_SHIPPING_STATE:'현재 배송 상태에서는 이 취소·반품을 처리할 수 없습니다.',ERP_ADJUSTMENT_DUPLICATE:'같은 거래에서 이미 처리한 취소·반품 또는 결정이 있습니다.',ERP_ADJUSTMENT_CREDIT_LIMIT:'반품 승인액은 남은 매출액 이내의 원 단위 금액으로 입력해 주세요.',ERP_RECEIPT_REVERSAL_REFUNDED:'환불 처리 후 남은 순수금보다 큰 입금은 취소할 수 없습니다.',ERP_ADJUSTMENT_QUANTITY:'반품 수량이 남은 주문 수량을 초과합니다.',ERP_ADJUSTMENT_REFUND_LIMIT:'환불 금액이 승인액이나 실제 입금액을 초과합니다.',ERP_ADJUSTMENT_APPROVAL_REQUIRED:'운영총괄 승인 후 실제 처리 내역을 기록해 주세요.',ERP_SUPPORT_INVALID_INPUT:'거래 날짜, 금액과 입력값을 확인해 주세요.',ERP_STOCK_ITEM_REQUIRED:'사용 중인 재고관리 품목을 선택해 주세요.',ERP_STOCK_INSUFFICIENT:'입력한 날짜부터 재고가 부족해지는 날이 있습니다. 수량과 날짜를 확인해 주세요.',ERP_PAYOUT_INVALID_INPUT:'지급 금액, 날짜와 증빙 확인 내용을 검토해 주세요.',ERP_PAYOUT_BASIS_REQUIRED:'거래의 전체 지급액을 먼저 입력해 주세요.',ERP_PAYOUT_BASIS_CONFLICT:'이미 승인한 전체 지급액 또는 지급 주기와 일치해야 합니다.',ERP_PAYOUT_OVER_LIMIT:'고객 수금액과 기존 지급·승인을 확인해 주세요. 현재 지급 가능액을 초과합니다.',ERP_PAYOUT_ALREADY_FINISHED:'이미 처리한 지급 건입니다.',ERP_RECEIPT_INVALID_RULE:'당월 또는 익월과 수금일 1~31일을 선택해 주세요.',ERP_CONTRACT_NOT_FOUND:'용역 계약을 찾을 수 없습니다.',ERP_RECEIPT_INVALID_DUE_ON:'수금 예정일을 확인해 주세요.',ERP_RECEIPT_INVALID_DUE_RANGE:'예정일의 시작일과 종료일을 확인해 주세요.',ERP_RECEIPT_CONFIRMED_REQUIRED:'확정 매출에만 수금을 기록할 수 있습니다.',ERP_RECEIPT_INVALID_INPUT:'입금일·정정일, 원 단위 금액, 취소 사유를 확인해 주세요.',ERP_RECEIPT_INVALID_REVERSAL:'취소할 입금과 정정일을 확인해 주세요.',ERP_RECEIPT_ALREADY_REVERSED:'이미 취소된 입금입니다. 수금 내역을 다시 열어 주세요.',ERP_RECEIPT_OVER_BALANCE:'입금액이 미수 잔액을 초과합니다. 수금 내역을 다시 열어 잔액을 확인해 주세요.',ERP_FORBIDDEN:'이 기능을 사용할 권한이 없습니다.',ERP_REVISION_CONFLICT:'다른 화면에서 변경되었습니다. 입력을 보존했습니다. 새로 조회한 뒤 비교해 주세요.',ERP_SALE_CONFIRMED:'이미 확정된 거래는 원본을 수정할 수 없습니다.',ERP_CUSTOMER_REQUIRED:'고객 거래처가 아닙니다. 거래처·영업자에서 고객 관계를 추가해 주세요.',ERP_SUPPLIER_REQUIRED:'직배송 공급처가 아닙니다. 공급처 역할을 등록해 주세요.',ERP_AGENT_RELATION_REQUIRED:'매출일에 유효한 거래처·영업자 관계를 먼저 등록해 주세요.',ERP_INVALID_COMMISSION:'영업자와 거래별 영업비 조건을 확인해 주세요.',ERP_INVALID_CONTRACT_MONTH:'계약 기간과 매출 월을 확인해 주세요.',ERP_MONTH_ALREADY_BILLED:'이 거래처는 해당 월 매출이 이미 있습니다. 거래 목록에서 확인해 주세요.',ERP_CONTRACT_NOT_ACTIVE:'진행 중인 계약과 해당 월을 확인해 주세요.',ERP_REQUEST_REUSE:'같은 저장 요청으로 이미 다른 내용이 저장되었습니다. 입력은 보존되니 매출 목록에서 기존 거래를 먼저 확인해 주세요.',ERP_INVALID_PERIOD:'조회 기간은 1년 이내로 지정해 주세요.'};
  return Object.entries(codes).find(([c])=>m.includes(c))?.[1]||fallback||'저장하지 못했습니다. 입력값과 연결 정보를 확인한 뒤 다시 시도해 주세요.';
 }
 async function rpc(name,data={}){const generation=epoch;if(!allowed())throw new Error('ERP_FORBIDDEN');const result=await window.TaejangApp.rpc(name,data);if(generation!==epoch||!allowed()||!root?.isConnected)throw new Error('ERP_FORBIDDEN');return result;}
 async function run(action){
  if(busy)return;
  busy=true;
  const focused=document.activeElement;
  operationFocus=focused;
  root.inert=true;
  const controls=[...root.querySelectorAll('button,input,select,textarea')].map(n=>[n,n.disabled]);
  controls.forEach(([n])=>n.disabled=true);
  root.setAttribute('aria-busy','true');
  let returnFocus;
  try{returnFocus=await action();}catch(error){report(errorText(error),true);}
  finally{
   busy=false;operationFocus=null;
   if(root)root.inert=false;
   root?.removeAttribute('aria-busy');
   controls.forEach(([n,disabled])=>{if(n.isConnected)n.disabled=disabled;});
   if(allowed()&&root?.isConnected){
    const fallback=editorDialog?.open?editor.querySelector(payoutBack?'#erp-payout-title':'h3'):status;
    const visibleFocus=focused?.isConnected&&focused.getClientRects().length>0&&(!editorDialog?.open||editorDialog.contains(focused));
    if(returnFocus instanceof HTMLElement&&returnFocus.isConnected){
     returnFocus.focus({preventScroll:true});returnFocus.scrollIntoView({block:'nearest'});
    }else (visibleFocus?focused:fallback)?.focus({preventScroll:true});
   }
  }
 }
 const btn=(text,fn,primary=false)=>{const n=el('button',text,'button'+(primary?' primary':''));n.type='button';n.addEventListener('click',()=>{if(!busy)fn();});return n;};
 function field(form,name,label,type='text',value='',choices=[],required=false){const wrap=el('label');wrap.append(el('span',label));const n=el(type==='select'?'select':type==='textarea'?'textarea':'input');n.name=name;if(n.tagName==='INPUT')n.type=type;
  if(type==='select')choices.forEach(([v,t])=>{const o=el('option',t);o.value=v;n.append(o);});
  if(type==='checkbox'){n.checked=Boolean(value);n.value='true';}else n.value=value??'';
  n.required=required;if(type==='number'){n.min='0';n.step='0.01';}wrap.append(n);form.append(wrap);return n;
 }
 function options(key,predicate=()=>true){return [['','선택해 주세요'],...(state[key]||[]).filter(predicate).map(r=>[r.id,(r.code?r.code+' · ':'')+(r.name||r.title)])];}
 const labelFor=(key,id)=>state[key]?.find(r=>r.id===id)?.name||state[key]?.find(r=>r.id===id)?.title||'—';
 function table(headers,rows,review=false){
  const cards=tab!=='contracts'&&!review;
  const responsive=review||cards;
  const make=(tag,text,role)=>{const node=el(tag,text);if(responsive)node.setAttribute('role',role);return node;};
  const wrap=el('div','','erp-table-wrap'),t=make('table','','table'),head=make('thead','','rowgroup'),tr=make('tr','','row');
  if(cards)wrap.classList.add('erp-records');
  headers.forEach(h=>tr.append(make('th',h,'columnheader')));head.append(tr);t.append(head);
  const tbody=make('tbody','','rowgroup');
  for(const values of rows){
   const row=make('tr','','row');
   for(const value of values){
    const cell=make('td','','cell');
    if(cards&&headers[row.cells.length]){
     // The column header already labels this value for assistive technology.
     const label=el('span','','erp-cell-label');
     label.setAttribute('aria-hidden','true');
     label.dataset.label=headers[row.cells.length];
     cell.append(label);
    }
    cell.append(value instanceof Node?value:String(value??'—'));row.append(cell);
   }
   tbody.append(row);
  }
  t.append(tbody);wrap.append(t);return wrap;
 }
 function clearEditor(keepDialog=false){
  if(editor.querySelector('form[data-dirty="true"]')&&!window.confirm('저장하지 않은 입력이 있습니다. 닫을까요?'))return false;
  payoutBack=null;
  if(!keepDialog)editorDialog.classList.remove('erp-sale-review');
  editorDialog.setAttribute('aria-labelledby','erp-editor-dialog-title');
  editor.replaceChildren();
  if(editorDialog.open){
   report('');
   if(!keepDialog){editorDialog.close();const saleId=editorOpener?.dataset.saleReview;
    const opener=editorOpener?.isConnected?editorOpener:(saleId?[...body.querySelectorAll('[data-sale-review]')].find(node=>node.dataset.saleReview===saleId):null);
    (opener||body.querySelector('button[type=submit]'))?.focus({preventScroll:true});editorOpener=null;}
  }
  return true;
 }
 function selectSalesTab(key,{focus=false,month}={}){
  const button=root.querySelector('#erp-tab-'+key);
  if(!button||!clearEditor())return;
  if(month&&key==='close')closeMonth=month;
  if(month&&key==='purchases')Object.assign(purchaseRange,{from:month+'-01',to:monthEnd(month+'-01')});
  tab=key;
  for(const item of root.querySelectorAll('.erp-tabs [role=tab]')){
   item.setAttribute('aria-selected',String(item===button));item.tabIndex=item===button?0:-1;
  }
  body.setAttribute('aria-labelledby',button.id);
  report('');
  if(focus)button.focus({preventScroll:true});
  draw();
 }
 const transactionMonth=date=>/^\d{4}-\d{2}-\d{2}$/.test(date)?date.slice(0,7):undefined;
 function monthCloseShortcut(date){
  if(!phase4||tab==='contracts')return null;
  return btn('월 마감 화면 보기',()=>selectSalesTab('close',{focus:true,month:transactionMonth(date)}));
 }
 function formStart(title,{trackChanges=true}={}){
  if(!clearEditor(true))return null;
  const f=el('form','','app-authoring');
  const heading=el('h3',title);f.append(heading);
  const grid=el('fieldset','','erp-fields');grid.disabled=!state.canWrite;
  grid.append(el('legend','입력 정보','sr-only'));f.append(grid);
  if(trackChanges)f.addEventListener('input',()=>f.dataset.dirty='true');
  editor.append(f);
  heading.id='erp-editor-dialog-title';heading.tabIndex=-1;
  if(!editorDialog.open){
   editorOpener=operationFocus||document.activeElement;
   report('');editorDialog.showModal();
  }
  editorDialog.scrollTop=0;
  heading.focus({preventScroll:true});
  return {f,grid};
 }
 function itemAutomationFields(f,grid,row){
  const basis=field(grid,'pricing_basis','판매가격 부가세','select',row.pricing_basis||'exclusive',[['exclusive','부가세 별도'],['inclusive','부가세 포함']],true);
  const price=f.elements.base_price;price.closest('label').querySelector('span').textContent='기준 판매가격 (원/선택 단위)';
  const priceQuote=el('p','판매가격을 입력하면 1단위 청구금액을 확인할 수 있습니다.','erp-field-notice');grid.append(priceQuote);let quoteGeneration=0;
  const quote=async()=>{const generation=++quoteGeneration;if(price.value==='')return;try{const q=await rpc('erp_sales_quote_price',{p_price:Number(price.value),p_quantity:1,p_basis:basis.value,p_tax:f.elements.tax_class.value});if(generation===quoteGeneration&&f.isConnected)priceQuote.textContent='1단위 공급가액 '+money(q.supply)+' + 부가세 '+money(q.tax)+' = 청구 '+money(q.total);}catch{if(generation===quoteGeneration&&f.isConnected)priceQuote.textContent='판매가격과 세금 구분을 확인해 주세요.';}};
  for(const input of [price,basis,f.elements.tax_class])input.addEventListener('change',()=>void quote());
  const code=f.elements.code;
  const auto=field(grid,'auto_code','품목코드 자동 생성','checkbox',!row.id);
  const codeHelp=el('p','','erp-field-notice');codeHelp.id='erp-item-code-help';codeHelp.hidden=true;codeHelp.setAttribute('aria-live','polite');
  code.setAttribute('aria-describedby',codeHelp.id);code.maxLength=50;
  const enabled=field(grid,'defaults_enabled','판매 자동 연결 사용','checkbox',!!row.automation||!row.id);
  const a=row.automation||{},c=a.commission||{kind:'none',value:0,basis:'supply',settlement_rule:'after_full_payment'};
  const supplier=field(grid,'default_supplier_id','기본 공급처','select',a.supplier_id||'',options('parties',p=>p.active&&p.relationships.includes('supplier')));
  const supplierLink=btn('공급처 신규 등록',()=>{
   const retained=[...new FormData(f).entries()];const checks=[...f.querySelectorAll('input[type=checkbox]')].map(x=>[x.name,x.checked]);
   if(!window.confirm('입력 내용을 보관하고 공급처 등록으로 이동할까요?'))return;
   const itemDirty=f.dataset.dirty==='true';
   const restore=saved=>{
    const restored=masterEditor('item',row);
    for(const [name,value] of retained){
     const input=restored.elements[name];
     if(input&&input.type!=='checkbox')input.value=value;
    }
    for(const [name,value] of checks)if(restored.elements[name])restored.elements[name].checked=value;
    if(saved)restored.elements.default_supplier_id.value=saved.id;
    for(const name of ['unit','defaults_enabled','auto_code','default_supplier_id','supplier_cycle'])restored.elements[name].dispatchEvent(new Event('change'));
    restored.dataset.dirty=String(itemDirty||!!saved);
   };
   f.dataset.dirty='false';
   const supplierForm=masterEditor('party',{},'supplier',restore);
   // Returning to the item only discards supplier edits. Leaving the view would discard both.
   if(itemDirty)supplierForm.dataset.retainedItemDirty='true';
  });grid.append(supplierLink);
  field(grid,'purchase_price','1단위 매입가격 (원)','number',a.purchase_price??'');
  field(grid,'purchase_pricing_basis','매입가격 부가세','select',a.purchase_pricing_basis||'exclusive',[['exclusive','부가세 별도'],['inclusive','부가세 포함']]);
  field(grid,'purchase_tax_class','매입 세금 구분','select',a.purchase_tax_class||'taxable',taxChoices);
  const cycle=field(grid,'supplier_cycle','공급처 지급 주기','select',a.supplier_cycle||'transaction',[['transaction','거래별'],['monthly','월 지정일']]);
  const dueDay=settlementAutomation?field(grid,'supplier_due_day','다음 달 지급일 (1~31일)','number',a.supplier_due_day??''):null;
  if(dueDay){dueDay.min='1';dueDay.max='31';dueDay.step='1';}
  field(grid,'default_fee_kind','기본 영업비','select',c.kind,[['none','없음'],['fixed','정액'],['rate','비율 (%)']]);
  field(grid,'default_fee_value','영업비 금액·비율','number',c.value);
  field(grid,'default_fee_basis','영업비 계산 기준','select',c.basis,[['supply','부가세 제외 공급가액'],['total','부가세 포함 청구금액']]);
  field(grid,'default_settlement_rule','영업비 지급 기준','select',c.settlement_rule,[['after_full_payment','전액 입금 후 지급'],['proportional','부분입금 비율 정산']]);
  const fulfillment=field(grid,'fulfillment','출고 방식','select',a.fulfillment||'supplier_direct',[['supplier_direct','공급처 직배송 · 재고 차감 없음'],['taejang_stock','태장 보유재고 · 확정 시 출고']]);
  const sync=()=>{
   const active=enabled.checked&&f.elements.kind.value==='product';price.required=active;
   for(const name of ['default_supplier_id','purchase_price','purchase_pricing_basis','purchase_tax_class','supplier_cycle','default_fee_kind','default_fee_value','default_fee_basis','default_settlement_rule','fulfillment']){const n=f.elements[name];n.disabled=!active;n.required=active;n.closest('label').hidden=!active;}
   if(dueDay){
    const monthly=active&&cycle.value==='monthly';
    dueDay.disabled=!monthly;dueDay.required=monthly;dueDay.closest('label').hidden=!monthly;
   }
   supplierLink.hidden=!active;
   if(active&&fulfillment.value==='taejang_stock')f.elements.inventory_managed.checked=true;
  };cycle.addEventListener('change',sync);enabled.addEventListener('change',sync);fulfillment.addEventListener('change',sync);f.elements.kind.addEventListener('change',sync);sync();
  let suggestionVersion=0;
  const suggest=async()=>{
   const version=++suggestionVersion;
   code.required=!auto.checked;codeHelp.hidden=!auto.checked;
   if(!auto.checked){codeHelp.textContent='';return;}
   codeHelp.textContent='품목코드를 불러오고 있습니다.';
   try{
    const preview=await rpc('erp_sales_suggest_item_code',{p_supplier_id:supplier.disabled?null:supplier.value||null});
    if(version!==suggestionVersion||!f.isConnected)return;
    code.value=preview;
    codeHelp.textContent='예상 코드 '+preview+' · 저장할 때 최종 확정됩니다.';
   }catch{
    if(version===suggestionVersion&&f.isConnected)codeHelp.textContent='예상 코드를 불러오지 못했습니다. 저장할 때 코드를 생성합니다.';
   }
  };
  for(const input of [supplier,auto,enabled,f.elements.kind])input.addEventListener('change',()=>void suggest());
  code.addEventListener('input',()=>{auto.checked=false;void suggest();});
  void suggest();
  f.readAutomation=d=>{
   d.pricing_basis=basis.value;d.auto_code=auto.checked;
   if(enabled.checked&&d.kind==='product')d.automation={supplier_id:d.default_supplier_id,purchase_price:Number(d.purchase_price),purchase_pricing_basis:d.purchase_pricing_basis,purchase_tax_class:d.purchase_tax_class,supplier_cycle:d.supplier_cycle,fulfillment:d.fulfillment,commission:{kind:d.default_fee_kind,value:Number(d.default_fee_value),basis:d.default_fee_basis,settlement_rule:d.default_settlement_rule}};
   else d.automation=null;
   if(d.automation&&dueDay&&!dueDay.disabled)d.automation.supplier_due_day=Number(dueDay.value);
  };
  // Same existing authoring grid, grouped by the user's registration sequence.
  const groups=[['기본정보',['code','auto_code','name','kind','unit','unit_other','active','defaults_enabled']],['판매가격',['base_price','pricing_basis','tax_class']],['공급처·매입원가',['default_supplier_id','purchase_price','purchase_pricing_basis','purchase_tax_class','supplier_cycle','supplier_due_day']],['영업비',['default_fee_kind','default_fee_value','default_fee_basis','default_settlement_rule']],['재고',['fulfillment','inventory_managed']]];
  for(const [title,names] of groups){const section=el('fieldset','','erp-fields app-form-section');section.append(el('legend',title));const toggles=el('div','','erp-toggle-row');for(const name of names){const input=f.elements[name];if(input)(input.type==='checkbox'?toggles:section).append(input.closest('label'));}if(toggles.childElementCount)section.append(toggles);if(title==='기본정보')section.append(codeHelp);if(title==='판매가격')section.append(priceQuote);if(title==='공급처·매입원가')section.append(supplierLink);grid.append(section);}
 }
 function automatedProductEditor(data={}){
  const parts=formStart(data.id?'상품 판매 초안':'상품 판매 등록');if(!parts)return;const {f,grid}=parts;
  const requestKey=data.request_key||crypto.randomUUID();
  const customer=field(grid,'party_id','고객','select',data.party_id||'',options('parties',p=>p.active&&p.relationships.includes('customer')),true);
  const date=field(grid,'sales_date','매출일','date',data.sales_date||today(),[],true);
  const agent=field(grid,'agent_id','담당 영업자','select',data.agent_id||'',[['','없음']],false);
  const refreshAgent=()=>{const prior=agent.value;agent.replaceChildren();for(const [id,name] of [['','없음'],...state.agents.filter(a=>a.active&&state.assignments.some(r=>r.party_id===customer.value&&r.agent_id===a.id&&r.starts_on<=date.value&&(!r.ends_on||r.ends_on>date.value))).map(a=>[a.id,a.name])]){const o=el('option',name);o.value=id;agent.append(o);}const management=state.assignments.find(r=>r.party_id===customer.value&&r.relationship==='management'&&r.starts_on<=date.value&&(!r.ends_on||r.ends_on>date.value));agent.value=[...agent.options].some(o=>o.value===prior)&&prior?prior:management?.agent_id||'';};customer.addEventListener('change',refreshAgent);date.addEventListener('change',refreshAgent);refreshAgent();if(data.agent_id&&[...agent.options].some(option=>option.value===data.agent_id))agent.value=data.agent_id;
  const saleItems=options('items',i=>i.active&&i.kind==='product'&&i.automation);
  if(state.canWrite&&(customer.options.length===1||saleItems.length===1)){
   const setup=el('div','','erp-actions');
   if(customer.options.length===1)setup.append(btn('고객 등록 화면 보기',()=>selectSalesTab('parties',{focus:true})));
   if(saleItems.length===1)setup.append(btn('품목 설정 화면 보기',()=>selectSalesTab('items',{focus:true})));
   f.append(el('p','선택할 고객이나 상품이 없다면 먼저 아래에서 등록·설정해 주세요. 상품에는 판매 자동 연결이 필요합니다.','help'),setup);
  }
  const rows=el('div');f.append(rows);let seq=0;
  const addLine=(saved={},snapshot={})=>{
   const box=el('fieldset','','erp-fields erp-line');box.append(el('legend','상품 '+(++seq)));
   const item=field(box,'auto_item_'+seq,'상품','select',saved.item_id||'',saleItems,true);
   const qty=field(box,'auto_qty_'+seq,'수량','number',saved.quantity??1,[],true);qty.min='.001';qty.step='.001';
   const price=field(box,'auto_price_'+seq,'판매가격 (원/단위)','number',snapshot.entered_price??'',[],true);price.min='0';price.step='.01';
   const basis=field(box,'auto_basis_'+seq,'판매가격 부가세','select',snapshot.pricing_basis||'exclusive',[['exclusive','부가세 별도'],['inclusive','부가세 포함']],true);
   const info=el('p','','erp-line-notice');box.append(info);
   const describe=i=>{if(i)info.textContent=i.unit+' · '+labelFor('parties',i.automation.supplier_id)+' · '+(i.automation.fulfillment==='supplier_direct'?'공급처 직배송':'태장 재고 출고');};
   const fill=()=>{const i=state.items.find(i=>i.id===item.value);if(i){price.value=i.base_price??'';basis.value=i.pricing_basis;describe(i);}};item.addEventListener('change',fill);
   box.readLine=()=>({item_id:item.value,quantity:Number(qty.value),entered_price:Number(price.value),pricing_basis:basis.value});
   box.append(btn('상품 제거',()=>{box.remove();f.dataset.dirty='true';clearPreview();}));rows.append(box);
   if(snapshot.entered_price!=null)describe(state.items.find(i=>i.id===item.value));else if(saved.item_id)fill();
  };
  (data.lines?.length?data.lines:[{}]).forEach((line,index)=>addLine(line,data.automation_snapshot?.lines[index]||line.item_snapshot?.price_input||{}));
  f.append(btn('상품 추가',()=>{addLine();f.dataset.dirty='true';clearPreview();}));
  const memo=field(grid,'memo','거래 메모','textarea',data.memo||'');
  const overrides=el('details');overrides.append(el('summary','거래별 영업비 변경·메모'));
  const feeGrid=el('div','','erp-fields');overrides.append(feeGrid,memo.closest('label'));f.append(overrides);
  const savedCommission=data.id?data.commission:null;
  const commission=savedCommission||{kind:'none',value:0,basis:'supply',settlement_rule:'after_full_payment'};
  const override=field(feeGrid,'override_fee','상품 기본 영업비 대신 직접 지정','checkbox',!!savedCommission);
  field(feeGrid,'fee_kind','영업비','select',commission.kind,[['none','없음'],['fixed','정액'],['rate','비율 (%)']]);field(feeGrid,'fee_value','금액·비율','number',commission.value);
  field(feeGrid,'fee_basis','계산 기준','select',commission.basis,[['supply','공급가액'],['total','청구금액']]);field(feeGrid,'settlement_rule','지급 기준','select',commission.settlement_rule,[['after_full_payment','전액 입금 후'],['proportional','부분입금 비율 정산']]);
  const syncOverride=()=>{for(const name of ['fee_kind','fee_value','fee_basis','settlement_rule']){f.elements[name].disabled=!override.checked;f.elements[name].required=override.checked;}};override.addEventListener('change',syncOverride);syncOverride();
  const preview=el('p','고객과 상품·수량을 입력한 뒤 금액을 확인해 주세요.','erp-total');preview.setAttribute('aria-live','polite');f.append(preview);
  let checkedHash=null;
  let hasCheckedAmount=false;
  const payload=()=>({request_key:requestKey,party_id:customer.value,agent_id:agent.value||null,sales_date:date.value,order_channel:'other',memo:f.elements.memo.value,lines:[...rows.children].map(b=>b.readLine()),...(override.checked?{commission:{...savedCommission,kind:f.elements.fee_kind.value,value:Number(f.elements.fee_value.value),basis:f.elements.fee_basis.value,settlement_rule:f.elements.settlement_rule.value}}:{})});
  const clearPreview=()=>{checkedHash=null;preview.textContent=hasCheckedAmount?'입력이 바뀌었습니다. 금액을 다시 확인해 주세요.':'고객과 상품·수량을 입력한 뒤 금액을 확인해 주세요.';};f.addEventListener('input',clearPreview);f.addEventListener('change',clearPreview);
  const actions=el('div','','erp-actions');f.append(actions);
  const validate=()=>{
   if(!rows.childElementCount){report('상품을 한 개 이상 추가해 주세요.',true);return false;}
   const invalid=f.querySelector(':invalid:not(fieldset)');
   if(!invalid)return true;
   const details=invalid.closest('details');
   if(details)details.open=true;
   const label=invalid.closest('label')?.querySelector('span')?.textContent||'필수 정보';
   report(label+' 항목을 확인해 주세요.',true);
   invalid.reportValidity();
   return false;
  };
  const checkAmount=btn('금액 확인',()=>{if(!validate())return;report('');void run(async()=>{const p=payload();const r=await rpc('erp_sales_preview_product',{p_data:p});checkedHash=JSON.stringify(p);hasCheckedAmount=true;preview.textContent='공급가액 '+money(r.supply)+' + 부가세 '+money(r.tax)+' = 고객 청구 '+money(r.total)+' · 매입 '+money(Number(r.snapshot.purchase_supply)+Number(r.snapshot.purchase_tax))+' · 영업비 예정 '+money(r.snapshot.commission_amount)+' (지급 승인 전)';});});actions.append(checkAmount);
  const save=confirm=>{if(!validate())return;const p=payload();if(confirm&&checkedHash!==JSON.stringify(p)){report('금액 확인 후 판매를 확정해 주세요.',true);checkAmount.focus();return;}void run(async()=>{const r=await rpc('erp_sales_save_product',{p_data:p,p_id:data.id||null,p_revision:data.revision||0,p_confirm:confirm});f.dataset.dirty='false';saleEditor(r);if(tab==='sales')await drawSales();report(confirm
    ?'판매를 확정했습니다. 미수금·매입·지급 예정이 연결됐습니다. '+(r.automation_snapshot?.fulfillment==='supplier_direct'?'공급처 직배송은 태장 재고를 차감하지 않습니다.':'재고 출고 내역은 재고 화면에서 확인할 수 있습니다.')
    :'초안을 저장했습니다.');});};
  if(state.canWrite)actions.append(btn('초안 저장',()=>save(false)));
  if(state.canWrite&&state.canConfirm)actions.append(btn('판매 등록·확정',()=>save(true),true));
  actions.append(btn('닫기',clearEditor));f.addEventListener('submit',e=>{e.preventDefault();save(false);});
 }
 async function drawAccruals(all=false){
  const r=await rpc('erp_sales_list_accruals',{p_from:all?null:purchaseRange.from,p_to:all?null:purchaseRange.to});
  const section=el('section','','app-form-section');section.append(el('h3','판매 연결 매입·지급 예정'),el('p','총 '+r.total+'건'+(r.total>200?' · 최신 200건 표시. 구매·매입에서 기간을 좁혀 조회하세요.':'')+' · 지급은 기존 승인·완료 절차로 기록합니다.','help'),table(['매출일','공급처','매입 발생','공급처 미승인 / 승인 / 지급','영업비 예정','영업비 미승인 / 승인 / 지급',''],r.items.map(x=>[x.sales_date,x.supplier,money(Number(x.purchase_supply)+Number(x.purchase_tax)),money(Math.max(Number(x.purchase_supply)+Number(x.purchase_tax)-Number(x.supplier_paid)-Number(x.supplier_approved),0))+' / '+money(x.supplier_approved)+' / '+money(x.supplier_paid),money(x.commission_amount),money(Math.max(Number(x.commission_amount)-Number(x.commission_paid)-Number(x.commission_approved),0))+' / '+money(x.commission_approved)+' / '+money(x.commission_paid),btn('거래·지급 확인',()=>void run(async()=>saleEditor(await rpc('erp_sales_get',{p_id:x.id}))))])));body.append(section);
 }

 function masterEditor(kind,row={},initialRole='customer',onSaved=null){
  const names={party:'거래처',agent:'영업자',item:'품목·서비스',contract:'용역 계약'};const parts=formStart((row.id?'수정: ':'등록: ')+names[kind]);if(!parts)return;const {f,grid}=parts;
  const add=(n,l,t='text',v=row[n]??'',c=[],req=false)=>field(grid,n,l,t,v,c,req);
  if(kind==='party'){
   add('name','거래처명','text',row.name||'',[],true);const type=add('kind','개인·기업','select',row.kind||'company',[['company','기업'],['individual','개인']],true);
   const business=add('business_number','사업자등록번호 (기업 10자리)','text',row.business_number||'',[],true);const sync=()=>{business.closest('label').hidden=type.value==='individual';business.required=type.value==='company';};type.addEventListener('change',sync);sync();
   add('phone','연락처','tel');add('contact_name','거래 담당자');
   if(billing&&initialRole==='customer'&&state.documentCompanies?.length){
    const link=add('document_company_id','월간 용역 서류 연결','select',row.document_company_id||'',
     [['','연결 안 함'],...state.documentCompanies.filter(c=>c.id===billing.companyId).map(c=>[c.id,c.name])]);
    const syncLink=()=>{link.disabled=type.value!=='company';};
    type.addEventListener('change',syncLink);syncLink();
   }
   const relationships=el('fieldset','','erp-relationship-group');
   relationships.append(el('legend','거래 관계'));
   const relationshipOptions=el('div','','erp-relationship-options');
   for(const [code,label] of [['customer','고객'],['supplier','공급처'],['sales_contact','영업 관계']]){
    const n=field(relationshipOptions,'relationships',label,'checkbox',row.relationships?.includes(code)??code===initialRole);
    n.value=code;
   }
   relationships.append(relationshipOptions);grid.append(relationships);
   if(productAutomation){const prefix=add('item_prefix','공급처 품목 접두어 (최초 등록 후 유지)','text',row.item_prefix||'');prefix.readOnly=!!row.item_prefix;}
   add('memo','거래 메모','textarea');
  }else if(kind==='agent'){add('name','영업자명','text',row.name||'',[],true);add('phone','연락처','tel');add('memo','메모','textarea');
  }else if(kind==='item'){
   add('code','품목코드','text',row.code||'',[],true);add('name','품목·서비스명','text',row.name||'',[],true);
   add('kind','유형','select',row.kind||'product',Object.entries(kinds).filter(([k])=>['product','service','material','packaging'].includes(k)),true);
   const units=['포','kg','g','개','박스','병','세트','묶음','월','회','건','L'];
   const chosenUnit=row.unit?(units.includes(row.unit)?row.unit:'other'):'';
   const unit=add('unit','판매·계약 단위','select',chosenUnit,[['','단위 선택'],...units.map(x=>[x,x]),['other','기타 직접 입력']],true);
   const customUnit=add('unit_other','기타 단위','text',chosenUnit==='other'?row.unit:'');
   const toggleUnit=()=>{customUnit.closest('label').hidden=unit.value!=='other';customUnit.required=unit.value==='other';};
   unit.addEventListener('change',toggleUnit);toggleUnit();
   add('base_price','기준 공급단가 (부가세 별도, 원/선택 단위)','number');
   add('tax_class','세금 구분 (제품 확인 후 선택)','select',row.tax_class||'',[['','세금 구분 선택'],...taxChoices],true);add('inventory_managed','재고관리 대상 표시','checkbox',row.inventory_managed||false);
   f.append(el('p','예: 10kg 한 포는 상품명에 10kg, 판매 단위에 포를 선택합니다. 세금 구분은 실제 품목 분류를 확인해 주세요.','help'));
  }else{
   add('title','계약명','text',row.title||'',[],true);add('party_id','계약 거래처','select',row.party_id||'',options('parties',p=>p.active&&p.relationships.includes('customer')),true);
   add('item_id','용역 품목','select',row.item_id||'',options('items',i=>i.active&&i.kind==='service'),true);
   add('starts_on','계약 시작일','date',row.starts_on||today(),[],true);add('ends_on','계약 종료일','date',row.ends_on||'',[],true);
   add('monthly_supply','월 공급가액 (원)','number',row.monthly_supply??0,[],true).step='1';add('monthly_tax','월 부가세 (직접 입력, 원)','number',row.monthly_tax??0,[],true).step='1';
   add('tax_class','세금 구분','select',row.tax_class||'taxable',taxChoices,true);add('billing_basis','청구 기준 (예: 매월 말일, 익월 10일)','text',row.billing_basis||'',[],true);
   add('status','계약 상태','select',row.status||'draft',[['draft','작성 중'],['active','진행 중'],['ended','종료']],true);add('memo','메모','textarea');
   f.append(el('p','거래처와 용역 품목을 먼저 등록하세요. 월 매출은 계약에서 해당 월을 선택해 생성합니다. 부분 월의 일할 계산은 자동으로 하지 않습니다.','help'));
  }
  if(kind!=='contract')add('active','사용 중 (해제하면 중단)','checkbox',row.active??true);
  if(productAutomation&&kind==='item')itemAutomationFields(f,grid,row);
  const actions=el('div','','erp-actions');if(state.canWrite){const save=el('button','저장','button primary');save.type='submit';actions.append(save);}
  const close=btn(onSaved?'상품 입력으로 돌아가기':'닫기',()=>{if(clearEditor(!!onSaved))onSaved?.(null);});
  close.dataset.erpEditorClose='';actions.prepend(close);f.append(actions);
  f.addEventListener('submit',event=>{event.preventDefault();if(!f.reportValidity())return;const d=Object.fromEntries(new FormData(f));
   if(kind==='party'){d.relationships=new FormData(f).getAll('relationships');if(!d.relationships.length){report('고객·공급처·영업 관계 중 하나 이상 선택해 주세요.',true);return;}if(d.kind==='individual')d.business_number=null;
    if(d.document_company_id&&!d.relationships.includes('customer')){report('월간 용역 서류는 고객 거래처에 연결하세요.',true);return;}
    if(f.elements.document_company_id&&row.id&&(row.document_company_id||'')!==(d.document_company_id||'')&&!window.confirm('이 거래처의 월간 용역 서류 연결을 변경할까요? 과거 월 조회에도 적용됩니다.'))return;
   }
   if(kind!=='contract')d.active=f.elements.active.checked;if(kind==='item'){d.inventory_managed=f.elements.inventory_managed.checked;if(d.unit==='other')d.unit=String(d.unit_other||'').trim();delete d.unit_other;if(!d.unit){report('판매·계약 단위를 선택하거나 입력해 주세요.',true);return;}}
   f.readAutomation?.(d);
   void run(async()=>{const saved=await rpc('erp_sales_save_master',{p_kind:kind,p_data:d,p_id:row.id||null,p_revision:row.revision||0});state=await rpc('erp_sales_bootstrap');f.dataset.dirty='false';clearEditor(!!onSaved);if(onSaved)onSaved(saved);else draw();report('저장했습니다.');
    if(!onSaved&&tab==='parties')return [...body.querySelectorAll('[data-master-id]')].find(b=>b.dataset.masterId===(row.id||saved?.id))||body.querySelector('.erp-party-views [aria-pressed=true]');});
  });f.querySelector('input,select')?.focus();
  return f;
 }
 function assignmentEditor(){const parts=formStart('영업 관계 연결·담당자 변경');if(!parts)return;const {f,grid}=parts;
  const party=field(grid,'party_id','거래처','select','',options('parties',r=>r.active),true);
  const agent=field(grid,'agent_id','영업자','select','',options('agents',r=>r.active),true);
  const relationship=field(grid,'relationship','관계','select','management',[['management','담당 (기존 담당 관계 종료 후 변경)'],['acquisition','확보'],['support','지원']],true);
  const starts=field(grid,'starts_on','관계 시작일','date',today(),[],true);
  const reason=field(grid,'reason','연결·변경 사유','text','',[],true);reason.maxLength=300;
  const dateHelp=el('p','','erp-field-notice');dateHelp.id='erp-assignment-date-help';dateHelp.hidden=true;dateHelp.setAttribute('aria-live','polite');
  starts.setAttribute('aria-describedby',dateHelp.id);grid.append(dateHelp);
  const syncStartDate=()=>{
   const existing=relationship.value==='management'
    ?state.assignments.find(row=>row.party_id===party.value&&row.relationship==='management'&&!row.ends_on)
    :null;
   const earlier=existing&&starts.value&&starts.value<existing.starts_on;
   starts.setCustomValidity(earlier&&agent.value&&agent.value!==existing.agent_id?'시작일을 앞당겨 정정하려면 기존 담당 영업자를 선택해 주세요.':'');
   dateHelp.hidden=!existing;
   dateHelp.textContent=existing?'기존 담당 시작일 '+existing.starts_on+' · 기존 담당자를 선택하면 이전 날짜로 정정할 수 있습니다.':'';
  };
  for(const input of [party,agent,relationship])input.addEventListener('change',syncStartDate);
  starts.addEventListener('input',syncStartDate);starts.addEventListener('change',syncStartDate);syncStartDate();
  f.append(el('p','과거 거래의 영업자와 영업비 조건은 바뀌지 않습니다. 같은 거래처에 확보·담당·지원 관계를 함께 연결할 수 있습니다.','help'));
  f.append(el('p',productAutomation?'영업비율·정액은 품목·서비스의 기본 영업비 또는 매출·판매의 거래별 영업비 변경에서 설정합니다.':'영업비율·정액은 매출·판매의 거래별 영업비 조건에서 설정합니다.','help'));
  const save=el('button','관계 저장','button primary');save.type='submit';const actions=el('div','','erp-actions');actions.append(btn('닫기',clearEditor),save);f.append(actions);f.addEventListener('submit',e=>{e.preventDefault();if(!f.reportValidity())return;const d=Object.fromEntries(new FormData(f));void run(async()=>{await rpc('erp_sales_assign_agent',{p_party_id:d.party_id,p_agent_id:d.agent_id,p_relationship:d.relationship,p_starts_on:d.starts_on,p_reason:d.reason});state=await rpc('erp_sales_bootstrap');f.dataset.dirty='false';clearEditor();draw();report('영업 관계를 저장했습니다.');return body.querySelector('.erp-party-toolbar .erp-actions button:last-child');});});
 }
 function drawMasters(){
  const views=[['customer','고객·판매처'],['supplier','공급처·매입처'],['all','전체 거래처'],['agent','영업자·영업 관계']];
  const picker=el('div','','erp-party-views');picker.setAttribute('role','group');picker.setAttribute('aria-label','거래처 보기');
  for(const [key,label] of views){const b=btn(label,()=>{if(!clearEditor())return;masterView=key;draw();body.querySelector('.erp-party-views [aria-pressed=true]').focus({preventScroll:true});});b.setAttribute('aria-pressed',String(masterView===key));picker.append(b);}
  const toolbar=el('div','','erp-party-toolbar');toolbar.append(picker);body.append(toolbar);
  const edit=(kind,row)=>{
   const button=btn(state.canWrite?'수정':'보기',()=>masterEditor(kind,row));
   button.dataset.masterId=row.id;
   return button;
  };
  const actions=el('div','','erp-actions');
  if(state.canWrite){
   if(masterView==='customer')actions.append(btn('고객 등록',()=>masterEditor('party',{},'customer'),true));
   if(masterView==='supplier')actions.append(btn('공급처 등록',()=>masterEditor('party',{},'supplier'),true));
   if(masterView==='all')actions.append(btn('거래처 등록',()=>masterEditor('party'),true));
   if(masterView==='agent')actions.append(btn('영업자 등록',()=>masterEditor('agent'),true),btn('영업 관계 연결',assignmentEditor));
  }
  if(actions.childElementCount)toolbar.append(actions);
  if(masterView!=='agent'){
   const rows=state.parties.filter(r=>masterView==='all'||r.relationships.includes(masterView));
   body.append(el('p','같은 업체가 고객과 공급처를 겸할 수 있습니다. 회사 정보는 한 번만 저장됩니다.','help'));
   if(!rows.length)body.append(el('p',masterView==='customer'?'등록된 고객이 없습니다. 기존 거래처에 고객 역할을 추가하거나 고객을 등록하세요.':masterView==='supplier'?'등록된 공급처가 없습니다. 공급처를 등록하면 매입·직배송 거래에서 선택할 수 있습니다.':'등록된 거래처가 없습니다.','message'));
   body.append(table(['거래처','구분','거래 관계','상태',''],rows.map(r=>[r.name,kinds[r.kind],r.relationships.map(x=>({customer:'고객',supplier:'공급처',sales_contact:'영업 관계'})[x]).join(' · '),r.active?'활성':'중단',edit('party',r)])));
  }else{
   body.append(el('h3','영업자'));
   body.append(table(['영업자','연락처','상태',''],state.agents.map(r=>[r.name,r.phone,r.active?'활성':'중단',edit('agent',r)])));
   const history=el('details');history.append(el('summary',`영업 관계 이력 ${state.assignments.length}건`),table(['거래처','영업자','관계','시작일','종료일 (미포함)','사유'],state.assignments.map(r=>[labelFor('parties',r.party_id),labelFor('agents',r.agent_id),kinds[r.relationship],r.starts_on,r.ends_on||'현재',r.reason])));body.append(history);
  }
 }
 function drawItems(){if(state.canWrite)body.append(btn('품목·서비스 등록',()=>masterEditor('item'),true));body.append(table(['코드','품목·서비스','유형','단위','기준 판매가격','재고 대상','상태',''],state.items.map(r=>[r.code,r.name,kinds[r.kind],r.unit,r.base_price===null?'—':money(r.base_price)+(r.pricing_basis==='inclusive'?' (VAT 포함)':' (VAT 별도)'),r.inventory_managed?'표시됨':'아니오',r.active?'사용':'중단',btn(state.canWrite?'수정':'보기',()=>masterEditor('item',r))])));}
 function billingHeader(company,party){
  const bar=el('div','','erp-actions');
  bar.append(el('h3',company.name+' · '+contractMonth+' · '+(billing.step===4?'세금계산서':'입금 확인')),
   btn('회사별 현황으로 돌아가기',()=>document.dispatchEvent(new CustomEvent('taejang-open-service-documents',
    {detail:{companyId:'common',month:contractMonth}}))));
  body.append(bar);
  if(!state.canWrite)return;
  if(!party){
   const options=state.parties.filter(p=>p.active&&p.kind==='company'&&!p.document_company_id);
   if(options.length){
    const select=field(bar,'link_party','기존 거래처','select','',[['','거래처 선택'],...options.map(p=>[p.id,p.name])],true);
    bar.append(btn('연결 검토',()=>{
     if(!select.reportValidity())return;
     masterEditor('party',options.find(p=>p.id===select.value));
     const link=editor.querySelector('[name=document_company_id]');
     if(link){link.value=company.id;link.dispatchEvent(new Event('input',{bubbles:true}));}
    }));
   }
   bar.append(btn('거래처 등록',()=>masterEditor('party',{name:company.name,document_company_id:company.id}),true));
   body.append(el('p','사업자등록번호와 거래처를 확인한 뒤 저장하세요. 이름만으로 매출을 연결하지 않습니다.','help'));
  }else{
   bar.append(btn('연결 거래처 확인',()=>masterEditor('party',party)));
   if(!state.items.some(i=>i.active&&i.kind==='service'))bar.append(btn('용역 품목 등록',()=>masterEditor('item',{kind:'service',unit:'월'}),true));
  }
 }
 function drawContracts(){
  const asOf=today();
  const cutoff=new Date(asOf+'T00:00:00Z');
  cutoff.setUTCDate(cutoff.getUTCDate()+30);
  const through=cutoff.toISOString().slice(0,10);
  const nearEnd=contract=>contract.status==='active'&&contract.ends_on>=asOf&&contract.ends_on<=through;
  const pastEnd=contract=>contract.status==='active'&&contract.ends_on<asOf;
  const company=billing&&state.documentCompanies?.find(c=>c.id===billing.companyId);
  const party=company&&state.parties.find(p=>p.document_company_id===company.id);
  if(company){
   billingHeader(company,party);
   if(!party)return;
  }
  const contracts=state.contracts.filter(contract=>company?contract.party_id===party.id:
   contractPeriod==='all'||(contractPeriod==='expiring'?nearEnd(contract):pastEnd(contract)));
  const controls=el('div','','erp-fields');
  const month=field(controls,'contract_month','기준월','month',contractMonth,[],true);
  month.addEventListener('change',()=>{
   if(!month.value||!clearEditor()){month.value=contractMonth;return;}
   contractMonth=month.value;draw();
  });
  const period=field(controls,'contract_period_filter','계약 종료일','select',contractPeriod,
   [['all','전체 계약'],['expiring','30일 이내 종료'],['expired','기간이 지난 진행중 계약']]);
  period.addEventListener('change',()=>{
   if(!clearEditor()){period.value=contractPeriod;return;}
   contractPeriod=period.value;
   body.replaceChildren();
   drawContracts();
  });
  if(!company)body.append(controls,el('p','계약 '+contracts.length+'건 · 종료 임박 '+state.contracts.filter(nearEnd).length+
   '건 · 기간 지난 진행중 계약 '+state.contracts.filter(pastEnd).length+'건','help'));
  if(!company)body.append(el('p','종료 임박은 진행중 계약 중 '+asOf+'부터 '+through+'까지 종료되는 계약입니다.','help'));
  if(state.canWrite)body.append(btn('용역 계약 등록',()=>masterEditor('contract',party?{party_id:party.id}:{}),true));
  if(!contracts.length){body.append(el('p','조회 조건에 맞는 계약이 없습니다.','message'));return;}
  const monthlyCells=new Map();
  const progress=el('div');
  if(company)body.append(progress);
  const selectedMonth=contractMonth;
  body.append(table(['계약','거래처','기간','월 공급가 / 부가세','청구 기준','상태','기한 확인','월 매출',''],contracts.map(contract=>{
   const monthState=el('span','조회 중');
   monthlyCells.set(contract.id,monthState);
   const actions=el('div','','erp-actions');
   actions.append(btn(state.canWrite?'수정':'보기',()=>masterEditor('contract',contract)));
   if(phase2)actions.append(btn('수금 기준',()=>void run(async()=>{
    const rule=await rpc('erp_sales_get_contract_receipt_rule',{p_contract_id:contract.id});
    contractReceiptRuleEditor(contract,rule);
   })));
   if(contractMonthLookup)actions.append(btn('월 매출 조회',()=>contractMonthEditor(contract)));
   if(state.canWrite&&contract.status==='active')actions.append(btn('월 매출 생성',()=>monthEditor(contract)));
   if(state.documentCompanies?.length)actions.append(btn('이번 달 서류 열기',()=>openContractDocuments(contract,selectedMonth)));
   return [contract.title,labelFor('parties',contract.party_id),contract.starts_on+' ~ '+contract.ends_on,
    money(contract.monthly_supply)+' / '+money(contract.monthly_tax),contract.billing_basis,kinds[contract.status],
    pastEnd(contract)?'기간 지남':nearEnd(contract)?'30일 이내 종료':'—',monthState,actions];
  })));
  void rpc('erp_sales_service_month',{p_month:selectedMonth+'-01'}).then(monthly=>{
   if(company&&progress.isConnected){
    const items=contracts.flatMap(c=>monthly?.[c.id]?.id?[{...monthly[c.id],party_name:party.name,contract_id:c.id}]:[]);
    const direct=party&&monthly?.['party:'+party.id]?.id?{...monthly['party:'+party.id],party_name:party.name,contract_id:null}:null;
    if(direct)items.push(direct);
    if(items.length)salesProgress(items,progress,billing);
    else progress.append(el('p','해당 월 매출이 없습니다. 월간 서류에서 청구를 만들거나 계약을 확인하세요.','help'));
   }
   for(const [id,cell] of monthlyCells)cell.textContent=kinds[monthly?.[id]?.status]||'미생성';
  }).catch(()=>{
   if(company&&progress.isConnected)progress.append(el('p','매출을 불러오지 못했습니다.'),btn('다시 조회',draw));
   for(const cell of monthlyCells.values())cell.textContent='개별 조회';
  });
 }
 function openContractDocuments(contract,month){
  const party=state.parties.find(row=>row.id===contract.party_id);
  const companies=state.documentCompanies;
  const normalize=name=>String(name||'').normalize('NFKC').replace(/주식회사|\(주\)|\s+/g,'');
  const candidates=companies.filter(company=>normalize(company.name)===normalize(party?.name));
  const matched=companies.find(company=>company.id===party?.document_company_id)||(candidates.length===1?candidates[0]:null);
  const navigate=companyId=>document.dispatchEvent(new CustomEvent('taejang-open-service-documents',{detail:{companyId,month}}));
  if(matched){navigate(matched.id);return;}
  const parts=formStart('정기 용역 서류 열기',{trackChanges:false});
  if(!parts)return;
  parts.grid.disabled=false;
  const company=field(parts.grid,'company','서류를 열 참여기업','select','',[['','선택해 주세요'],...companies.map(c=>[c.id,c.name])],true);
  parts.f.append(btn('선택한 기업의 서류 열기',()=>{
   if(!parts.f.reportValidity())return;
   const id=company.value;
   clearEditor();navigate(id);
  },true),btn('닫기',clearEditor));
 }
 function contractReceiptRuleEditor(contract,rule){
  const parts=formStart('수금 기준: '+contract.title);
  if(!parts)return;
  const {f,grid}=parts;
  const month=field(grid,'receipt_month','수금 기준 월','select',rule.month_offset??'',
   [['','자동 지정 안 함'],['0','매출 당월'],['1','매출 익월']]);
  const day=field(grid,'receipt_day','수금일 (1~31일)','number',rule.due_day??'');
  day.min='1';
  day.max='31';
  day.step='1';
  function syncDay(){
   const enabled=month.value!=='';
   day.closest('label').hidden=!enabled;
   day.disabled=!enabled;
   day.required=enabled;
  }
  month.addEventListener('change',syncDay);
  syncDay();
  f.append(el('p','31일은 말일로 처리합니다. 지정일이 없는 달은 그달 마지막 날을 사용합니다. 변경 후 새로 생성하는 월 매출에 적용됩니다.','help'));
  const actions=el('div','','erp-actions');
  if(state.canWrite){
   const save=el('button','수금 기준 저장','button primary');
   save.type='submit';
   actions.append(save);
  }
  actions.append(btn('닫기',clearEditor));f.append(actions);
  f.addEventListener('submit',event=>{
   event.preventDefault();
   if(!state.canWrite||!f.reportValidity())return;
   const offset=month.value===''?null:Number(month.value);
   const dueDay=offset===null?null:Number(day.value);
   void run(async()=>{
    await rpc('erp_sales_set_contract_receipt_rule',{
     p_contract_id:contract.id,p_month_offset:offset,p_due_day:dueDay,p_expected_rule:rule
    });
    f.dataset.dirty='false';
    clearEditor();
    report('용역 계약의 수금 기준을 저장했습니다.');
   });
  });
 }
 function contractMonthEditor(contract){
  const parts=formStart('월 매출 조회: '+contract.title,{trackChanges:false});
  if(!parts)return;
  const {f:form,grid}=parts;
  grid.disabled=false;
  const month=field(grid,'lookup_month','조회 월','month',contractMonth,[],true);
  const search=el('button','선택 월 조회','button primary');
  search.type='submit';
  const actions=el('div','','erp-actions');
  actions.append(search,btn('닫기',clearEditor));form.append(actions);
  form.addEventListener('submit',event=>{
   event.preventDefault();
   if(!form.reportValidity())return;
   void run(async()=>{
    const sale=await rpc('erp_sales_get_contract_month',{p_contract_id:contract.id,p_month:month.value+'-01'});
    if(!sale){report('선택한 월에 생성된 매출이 없습니다.');return;}
    saleEditor(sale);
    report('기존 월 매출을 불러왔습니다.');
   });
  });
 }
 function monthEditor(contract){const parts=formStart('월 매출 생성: '+contract.title);if(!parts)return;const {f,grid}=parts;field(grid,'month','매출 월','month',contractMonth,[],true);f.append(el('p','기존 문서와 계산 결과는 변경하지 않습니다. 같은 계약·월 매출이 있으면 기존 거래를 엽니다.','help'));const save=el('button','매출 생성·확인','button primary');save.type='submit';f.append(save,btn('닫기',clearEditor));f.addEventListener('submit',e=>{e.preventDefault();if(!f.reportValidity())return;void run(async()=>{const sale=await rpc('erp_sales_generate_month',{p_contract_id:contract.id,p_month:f.elements.month.value+'-01'});f.dataset.dirty='false';if(tab==='contracts')draw();saleEditor(sale);report(sale.alreadyExists?'이미 생성된 월 매출을 불러왔습니다.':'월 매출을 생성했습니다. 내용을 확인 후 확정하세요.');});});}
 function saleReviewButton(id,target){
  const action=btn('상세',()=>void run(async()=>{
   const sale=await rpc('erp_sales_get',{p_id:id});
   if(!editorDialog.open)editorDialog.classList.toggle('erp-sale-review',sale?.status==='confirmed');
   saleEditor(sale);
   if(target)requestAnimationFrame(()=>{
    if(!editorDialog.open||!allowed())return;
    const panel=editor.querySelector('#erp-sale-'+target);
    if(!panel)return;
    panel.tabIndex=-1;panel.focus();panel.scrollIntoView({block:'start'});
    if(target==='payouts')panel.querySelector('[data-payout-refresh]')?.click();
    if(target==='receipts')panel.querySelector('[data-receipt-load]')?.click();
   });
  }));
  action.dataset.saleReview=id;
  return action;
 }
 function enableSaleRowReview(results){
  results.addEventListener('click',event=>{
   const target=event.target;
   if(!(target instanceof Element)||target.closest('a,button,input,select,textarea,label')||!getSelection()?.isCollapsed)return;
   const action=target.closest('tbody tr')?.querySelector('[data-sale-review]');
   if(action&&!action.disabled){action.focus({preventScroll:true});action.click();}
  });
 }
 const saleStatus=(value,kind='')=>el('span',value,'erp-sale-badge'+(kind?' '+kind:''));
 function saleEditor(sale=null){const automatedNew=!sale?.id&&(!sale?.lines?.length||sale.lines.every(line=>state.items.some(item=>item.id===line.item_id&&item.automation)));if(productAutomation&&sale?.status!=='confirmed'&&(automatedNew||sale?.automation_snapshot)&&(!sale||sale.kind==='product'))return automatedProductEditor(sale||{});const locked=sale?.status==='confirmed';const parts=formStart(sale?.id?(locked?'확정 매출 상세':'매출 수정'):'상품 판매 등록');if(!parts)return;const {f,grid}=parts;f.dataset.confirmed=String(locked);const data=sale||{};const requestKey=data.request_key||crypto.randomUUID();
  const kind=data.kind||'product';f.append(el('p',data.id?'거래·주문 ID: '+data.id:'공급처 직배송 주문입니다. 태장 창고 재고를 차감하지 않습니다.','help'));
  const customerOptions=locked?[[data.party_id,data.party_snapshot.name]]:options('parties',p=>p.active&&p.relationships.includes('customer'));
  field(grid,'party_id','고객·거래처','select',data.party_id||'',customerOptions,true);
  if(!locked&&customerOptions.length===1)grid.append(el('p','고객으로 등록된 거래처가 없습니다. 거래처·영업자에서 기존 거래처의 ‘고객’을 체크하거나 신규 거래처를 등록하세요.','erp-field-notice'));
  field(grid,'order_date','주문·등록일','date',data.order_date||today(),[],true);const salesDate=field(grid,'sales_date','매출 기준일','date',data.sales_date||today(),[],true);
  const agent=field(grid,'agent_id','담당 영업자 (선택)','select',data.agent_id||'',locked&&data.agent_id?[[data.agent_id,data.agent_snapshot.name]]:options('agents',a=>a.active));
  const agentNotice=el('p','','erp-field-notice');if(!locked)grid.append(agentNotice);
  const refreshAgents=()=>{const p=f.elements.party_id.value,d=salesDate.value;const relations=state.assignments.filter(a=>a.party_id===p&&a.starts_on<=d&&(!a.ends_on||d<a.ends_on));const old=agent.value;agent.replaceChildren();for(const [v,t] of options('agents',a=>a.active&&relations.some(r=>r.agent_id===a.id))){const o=el('option',t);o.value=v;agent.append(o);}agent.value=old&&[...agent.options].some(o=>o.value===old)?old:(relations.find(r=>r.relationship==='management')?.agent_id||'');if(!locked){agentNotice.hidden=relations.length>0;agentNotice.textContent=!p?'고객 거래처를 선택하면 연결된 영업자가 나타납니다.':relations.length?'':'선택한 고객과 매출일에 연결된 영업자가 없습니다. 거래처·영업자에서 영업자 등록과 영업 관계 연결을 확인하세요.';}};
  f.elements.party_id.addEventListener('change',refreshAgents);salesDate.addEventListener('change',refreshAgents);if(!locked)refreshAgents();
  if(kind==='product'){
   const supplierOptions=locked?[[data.supplier_id,data.supplier_snapshot.name]]:options('parties',p=>p.active&&p.relationships.includes('supplier'));
   field(grid,'supplier_id','공급처','select',data.supplier_id||'',supplierOptions,true);
   if(!locked&&supplierOptions.length===1)grid.append(el('p','공급처가 아직 등록되지 않았습니다. 거래처·영업자에서 위탁 본사를 ‘공급처’로 등록하세요.','erp-field-notice'));
   field(grid,'order_channel','주문 경로','select',data.order_channel||'phone',[['mall','쇼핑몰'],['phone','전화'],['kakao','카카오톡'],['purchase_order','기업 발주서'],['other','기타']],true);
   field(grid,'shipping_status','등록 시 배송 상태','select',data.shipping_status||'preparing',[['preparing','배송 준비'],['shipped','발송'],['delivered','배송 완료']],true);
  }else f.append(el('p','연결 계약: '+(data.contract_snapshot?.title||(data.contract_id?labelFor('contracts',data.contract_id):'없음 (직접 청구)'))+' / 매출 월: '+data.sales_month?.slice(0,7),'help'));
  const lineArea=el('section','','app-form-section');lineArea.append(el('h4','거래 품목·실제 금액'));const lineRows=el('div','','erp-line-rows');lineArea.append(lineRows);let seq=0;
  const addLine=(line={})=>{const box=el('fieldset','','erp-line erp-fields');box.disabled=locked||!state.canWrite;box.append(el('legend','품목 '+(++seq)));const add=(n,l,t,v,c=[],r=true)=>field(box,n+'_'+seq,l,t,v,c,r);
   const item=add('item_id','판매 품목','select',line.item_id||'',locked?[[line.item_id,line.item_snapshot.name]]:options('items',i=>i.active&&i.kind===kind));
   const quantity=add('quantity','수량','number',line.quantity??1);quantity.step='0.001';quantity.min='0.001';
   const snapshot=line.item_snapshot;
   // Older sales recorded net amounts only. Restore a matching inclusive catalog price from the saved snapshot.
   const catalogPrice=Number(snapshot?.base_price),savedQuantity=Number(line.quantity);
   const matchesInclusiveSnapshot=snapshot?.pricing_basis==='inclusive'&&snapshot.base_price!=null&&line.tax_class==='taxable'
    &&Math.round(catalogPrice/1.1*100)/100===Number(line.unit_price)
    &&Math.round(catalogPrice*savedQuantity)===Number(line.total_amount);
   const originalPrice=data.automation_snapshot?.lines?.[seq-1]||snapshot?.price_input
    ||(matchesInclusiveSnapshot?{entered_price:catalogPrice,pricing_basis:'inclusive'}:null);
   let preservePriceInput=Boolean(originalPrice);
   const price=add('unit_price','판매가격 (원)','number',originalPrice?.entered_price??line.unit_price??'');price.step='0.01';
   const pricing=kind==='product'?add('pricing_basis','판매가격 부가세 구분','select',originalPrice?.pricing_basis||'exclusive',[['exclusive','부가세 별도'],['inclusive','부가세 포함']]):null;
   const taxClass=add('tax_class','세금 구분','select',line.tax_class||'taxable',taxChoices);
   const tax=add('tax_amount',kind==='product'?'자동 계산 부가세 (원)':'계약 부가세 (직접 입력, 원)','number',line.tax_amount??0);tax.step='1';tax.readOnly=kind==='product';
   const itemNotice=el('p','','erp-line-notice');box.append(itemNotice);
   const amountNotice=el('p','','erp-line-notice');box.append(amountNotice);
   let calculatedUnit=Number(line.unit_price??0),calculatedTax=Number(line.tax_amount??0);
   const refreshItemNotice=()=>{const chosen=state.items.find(i=>i.id===item.value);const unit=chosen?.unit||line.item_snapshot?.unit||'단위';
    quantity.closest('label').querySelector('span').textContent='수량 ('+unit+')';
    price.closest('label').querySelector('span').textContent='판매가격 (원/'+unit+')';
    itemNotice.textContent=chosen?'선택 단위: '+unit+' · 기준 공급단가: '+(chosen.base_price===null?'미등록':money(chosen.base_price))+' / '+unit:'상품을 선택하면 판매 단위가 표시됩니다.';
   };
   const recalculate=(preserveOriginal=false)=>{const q=Number(quantity.value),entered=Number(price.value),valid=quantity.value!==''&&price.value!==''&&q>0&&entered>=0&&Number.isFinite(q)&&Number.isFinite(entered);
    if(!valid){amountNotice.textContent='수량과 판매가격을 입력하면 공급가액·부가세·총액을 자동 계산합니다.';return;}
    calculatedUnit=pricing?.value==='inclusive'&&taxClass.value==='taxable'?Math.round((entered/1.1)*100)/100:entered;
    const supply=Math.round(q*calculatedUnit);
    const gross=Math.round(q*entered);
    calculatedTax=!pricing?Number(tax.value):(taxClass.value==='taxable'?(pricing.value==='inclusive'?Math.max(0,gross-supply):Math.round(supply*0.1)):0);
    if(preserveOriginal&&line.tax_amount!=null){calculatedUnit=Number(line.unit_price??0);calculatedTax=Number(line.tax_amount); }
    else tax.value=String(calculatedTax);
    const savedSupply=Math.round(q*calculatedUnit);
    amountNotice.textContent='공급가액 '+money(savedSupply)+' + 부가세 '+money(calculatedTax)+' = 청구 합계 '+money(savedSupply+calculatedTax)+(preserveOriginal&&line.tax_amount!=null?' (기존 저장 금액, 재입력 시 자동 재계산)':'')+'. 세금 구분은 상품의 실제 법적 분류를 확인하세요.';
   };
   item.addEventListener('change',()=>{const chosen=state.items.find(i=>i.id===item.value);if(chosen){price.value=chosen.base_price??'';taxClass.value=chosen.tax_class;if(pricing){pricing.value=chosen.pricing_basis||'exclusive';preservePriceInput=true;}}refreshItemNotice();recalculate();});
   for(const input of [quantity,price,pricing,taxClass,tax].filter(Boolean))input.addEventListener('input',()=>{if(pricing)preservePriceInput=true;recalculate();});
   refreshItemNotice();recalculate(line.tax_amount!=null);
   if(!locked&&state.canWrite)box.append(btn('품목 제거',()=>{box.remove();f.dataset.dirty='true';}));
   box.readLine=()=>({item_id:item.value,quantity:Number(quantity.value),unit_price:calculatedUnit,tax_class:taxClass.value,tax_amount:Number(tax.value),
    ...(pricing&&preservePriceInput?{price_input:{entered_price:Number(price.value),pricing_basis:pricing.value}}:{})});lineRows.append(box);
  };
  (data.lines?.length?data.lines:[{}]).forEach(addLine);if(!locked&&state.canWrite&&kind==='product')lineArea.append(btn('품목 추가',()=>{addLine();f.dataset.dirty='true';}));f.append(lineArea);
  const fee=el('fieldset','','erp-fields app-form-section');fee.disabled=locked||!state.canWrite;fee.append(el('legend','거래별 영업비 조건'));
  const commission=data.commission||{kind:'none',value:0,settlement_rule:'after_full_payment'};
  field(fee,'fee_kind','조건','select',commission.kind,[['none','없음'],['fixed','고정 금액'],['rate','비율 (%)']],true);
  const val=field(fee,'fee_value','금액 또는 비율 (지급 계산 아님)','number',commission.value,[],true);val.step='0.001';
  field(fee,'settlement_rule','후속 지급 기준','select',commission.settlement_rule,[['after_full_payment','전액 입금 후 지급'],['proportional','부분 입금 비율 정산']],true);field(fee,'fee_note','조건 메모','textarea',commission.note||'');f.append(fee);
  f.append(el('p','영업비 비율은 약정 조건입니다. 실제 지급액과 지급 완료는 입금 확인 및 승인 후 별도로 기록합니다.','help'));
  const memo=field(grid,'memo','거래 메모','textarea',data.memo||'');
  if(kind==='product'&&!locked){const channel=f.elements.order_channel;const channelNotice=el('p','‘기타’ 주문 경로를 선택한 경우 실제 주문처를 거래 메모에 입력해 주세요.','erp-field-notice');grid.append(channelNotice);const syncChannel=()=>{channelNotice.hidden=channel.value!=='other';memo.closest('label').querySelector('span').textContent=channel.value==='other'?'기타 주문 경로 · 거래 메모':'거래 메모';};channel.addEventListener('change',syncChannel);syncChannel();}
  grid.disabled=locked||!state.canWrite;
  if(sale?.id)f.append(el('p',`${locked?'원거래 · ':''}공급가 ${money(data.supply_amount)} · 부가세 ${money(data.tax_amount)} · 합계 ${money(data.total_amount)} · ${kinds[data.status]}`,'erp-total'));
  const actions=el('div','','erp-actions');if(!locked&&state.canWrite){const save=el('button','매출 저장','button primary');save.type='submit';actions.append(save);}
  if(sale?.id&&!locked&&state.canConfirm)actions.append(btn('매출 확정',()=>{if(f.dataset.dirty==='true'){report('변경한 내용을 먼저 저장한 뒤 확정해 주세요.',true);return;}if(window.confirm('확정 후 금액과 핵심 정보는 잠깁니다. 확정할까요?'))void run(async()=>{const result=await rpc('erp_sales_confirm',{p_id:data.id,p_revision:data.revision});if(tab==='contracts')draw();saleEditor(result);if(tab==='sales')await drawSales();report('매출을 확정했습니다. 원본 금액은 잠겨 있습니다.');});}));
  if(sale?.id&&kind==='product'&&state.canWrite)actions.append(btn('새 주문으로 복사',()=>{
   if(!clearEditor(true))return;
   saleEditor({kind:'product',party_id:data.party_id,supplier_id:data.supplier_id,automation_snapshot:data.automation_snapshot,
    order_channel:data.order_channel,shipping_status:'preparing',lines:data.lines.map(line=>({
     item_id:line.item_id,quantity:line.quantity,unit_price:line.unit_price,
     tax_class:line.tax_class,tax_amount:line.tax_amount,item_snapshot:line.item_snapshot,total_amount:line.total_amount
    }))});
   report('새 주문을 작성합니다. 단가·수량과 이번 거래의 영업비 조건을 확인한 뒤 저장해 주세요.');
  }));
  const close=btn('닫기',clearEditor);close.classList.add('erp-sale-close');actions.append(close);f.append(actions);
  f.addEventListener('submit',event=>{event.preventDefault();if(locked||!f.reportValidity())return;const d=Object.fromEntries(new FormData(f));if(kind==='product'&&d.order_channel==='other'&&!String(d.memo||'').trim()){report('기타 주문 경로를 선택했다면 거래 메모에 실제 주문처를 입력해 주세요.',true);f.elements.memo.focus();return;}const lines=[...lineRows.children].map(row=>row.readLine());if(!lines.length){report('판매 품목을 한 개 이상 입력해 주세요.',true);return;}
   const payload={kind,request_key:requestKey,party_id:d.party_id,order_date:d.order_date,sales_date:d.sales_date,agent_id:d.agent_id||null,memo:d.memo,lines,
    commission:{kind:d.fee_kind,value:Number(d.fee_value),settlement_rule:d.settlement_rule,note:d.fee_note||''},
    ...(kind==='product'?{supplier_id:d.supplier_id,order_channel:d.order_channel,shipping_status:d.shipping_status}:{contract_id:data.contract_id,sales_month:data.sales_month})};
   void run(async()=>{const result=await rpc('erp_sales_save',{p_data:payload,p_id:data.id||null,p_revision:data.revision||0});f.dataset.dirty='false';saleEditor(result);if(tab==='sales')await drawSales();report('매출을 저장했습니다. 입력한 실제 단가와 조건이 보존됩니다.');});
  });
  if(locked){
   const original=el('details','','erp-original-details');
   original.append(el('summary','원거래 정보·품목 보기'));
   for(const child of [...f.children]){
    if(child.tagName!=='H3'&&child!==actions&&!child.classList.contains('erp-total'))original.append(child);
   }
   const overview=el('div','','erp-confirmed-overview');
   overview.append(el('strong',data.party_snapshot.name),el('span',data.sales_date+' · '+kinds[kind]),saleStatus('확정','is-confirmed'));
   f.insertBefore(overview,f.querySelector('.erp-total'));
   f.insertBefore(original,actions);
  }
  let refreshReceipts,refreshPayouts;
  if(sale?.id&&kind==='product'){
   const delivery=el('section','','app-form-section');delivery.id='erp-sale-shipping';delivery.append(el('h4',data.shipping_method==='taejang_stock'?'태장 재고 출고 상태':'공급처 직배송 상태'),el('p',kinds[data.shippingCurrent||data.shipping_status]||'—'));const next=field(delivery,'next_shipping','배송 상태 기록','select',data.shippingCurrent||data.shipping_status,[['preparing','배송 준비'],['shipped','발송'],['delivered','배송 완료']]);
   if(state.canWrite)delivery.append(btn('배송 상태 저장',()=>{
    if(f.dataset.dirty==='true'){
     report('변경한 매출 내용을 먼저 저장한 뒤 배송 상태를 다시 선택해 주세요.',true);
     return;
    }
    const value=next.value;
    void run(async()=>{
     const result=await rpc('erp_sales_shipping',{p_id:data.id,p_status:value});
     saleEditor(result);
     report('배송 상태를 이력으로 기록했습니다. 매출 원본은 유지됩니다.');
    });
   }));else next.disabled=true;
   editor.append(delivery);
  }
  if(locked&&phase2) refreshReceipts=drawReceipts(data.id,data.total_amount,()=>refreshPayouts?.());
  if(locked&&phase2&&(data.supplier_id||(data.agent_id&&Number(data.commission?.value)>0))) refreshPayouts=drawPayouts(data.id,data.sales_date);
  if(locked) {
   const workflow=el('nav','','erp-sale-workflow');workflow.setAttribute('aria-label','이 거래 처리 바로가기');
   workflow.append(el('h4','이 거래에서 할 일'));
   const links=el('div','','erp-actions');
   const shippingPending=!!editor.querySelector('#erp-sale-shipping')&&(data.shippingCurrent||data.shipping_status)!=='delivered';
   for(const [id,label] of [['erp-sale-shipping','배송 처리'],['erp-sale-receipts','수금·미수금 확인'],['erp-sale-payouts','공급처 지급·영업비']]) {
    if(!editor.querySelector('#'+id))continue;
    const receiptShortcut=id==='erp-sale-receipts';
    links.append(btn(label,()=>{
     const target=editor.querySelector('#'+id);
     if(id==='erp-sale-payouts'){target.querySelector('[data-payout-refresh]').click();return;}
     target.tabIndex=-1;target.focus({preventScroll:true});
     target.scrollIntoView({block:'start'});
     if(receiptShortcut&&!target.querySelector('form'))target.querySelector('[data-receipt-load]')?.click();
    },id==='erp-sale-shipping'?shippingPending:receiptShortcut&&!shippingPending));
   }
   const followup=el('div','','erp-actions erp-sale-followup');
   if(data.automation_snapshot&&phase3&&tab!=='contracts')followup.append(btn('판매 연결 매입 보기',()=>selectSalesTab('purchases',{focus:true,month:transactionMonth(data.sales_date)})));
   const monthShortcut=monthCloseShortcut(data.sales_date);
   if(monthShortcut)followup.append(monthShortcut);
   if(links.childElementCount)workflow.append(links);
   if(followup.childElementCount)workflow.append(followup);
   if(data.automation_snapshot)workflow.append(el('p','판매 확정 시 연결된 매입은 중복 등록하지 않습니다.','help'));
   f.after(workflow);
  }
  if(locked&&phase4) drawAdjustments(data,async()=>{await refreshReceipts?.();await refreshPayouts?.();});
  if(sale?.id){const history=el('details');history.append(el('summary',`변경 이력 ${(data.history||[]).length}건`),table(['작업','일시','작업자'],(data.history||[]).map(h=>[({create:'등록',update:'수정',confirm:'확정',shipping:'배송 상태'})[h.action]||h.action,new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Seoul'}).format(new Date(h.created_at)),h.actor_id])));editor.append(history);}
 }
 function drawPayouts(saleId,salesDate){
  const panel=el('section','','app-form-section');panel.id='erp-sale-payouts';
  const content=el('div');
  const heading=el('h4','영업비·공급처 지급');heading.id='erp-payout-title';heading.tabIndex=-1;
  let previous,opener,modeOpener,activeMode=null;
  const focusHeading=()=>{editorDialog.scrollTop=0;heading.focus({preventScroll:true});};
  const back=()=>{
   if(!canReplaceForm())return;
   report('');
   if(activeMode){render(activeMode.summary);return;}
   if(!previous)return;
   for(const [node,hidden] of previous)node.hidden=hidden;
   previous=null;payoutBack=null;returnButton.hidden=true;if(monthShortcut)monthShortcut.hidden=true;content.replaceChildren();
   editorDialog.setAttribute('aria-labelledby','erp-editor-dialog-title');
   opener?.focus({preventScroll:true});opener?.scrollIntoView({block:'nearest'});
  };
  const returnButton=btn('상세로 돌아가기',back);returnButton.hidden=true;
  const enter=()=>{
   if(!previous){
    opener=operationFocus||document.activeElement;
    previous=[...editor.children].filter(node=>node!==panel).map(node=>[node,node.hidden]);
    for(const [node] of previous)node.hidden=true;
   }
   payoutBack=back;returnButton.hidden=false;
   editorDialog.setAttribute('aria-labelledby',heading.id);
   focusHeading();
  };
  const refresh=btn('지급 내역 조회',()=>{
   if(!canReplaceForm())return;
   void run(async()=>{const summary=await rpc('erp_sales_get_payouts',{p_sale_id:saleId});report('');enter();render(summary);});
  });
  refresh.dataset.payoutRefresh='';
  const monthShortcut=monthCloseShortcut(salesDate);
  const navigation=el('div','','erp-actions');
  navigation.append(returnButton,refresh);
  if(monthShortcut){monthShortcut.hidden=true;navigation.append(monthShortcut);}
  panel.append(heading,navigation,content);
  editor.append(panel);
  const canAct=state.canWrite&&state.canConfirm;
  return async()=>{
   if(!activeMode&&panel.isConnected&&content.hasChildNodes()&&!content.querySelector('form[data-dirty="true"]')){
    const summary=await rpc('erp_sales_get_payouts',{p_sale_id:saleId});
    if(panel.isConnected&&!content.querySelector('form[data-dirty="true"]'))render(summary);
   }
  };

  function canReplaceForm(){
   return !content.querySelector('form[data-dirty="true"]')||window.confirm('저장하지 않은 지급 입력을 닫을까요?');
  }
  function render(summary,mode=null){
   const returning=activeMode&&!mode;
   if(mode){modeOpener=document.activeElement;report('');}
   activeMode=mode?{summary,mode}:null;
   content.replaceChildren();
   refresh.hidden=!!mode;
   returnButton.hidden=!!mode||!previous;
   if(monthShortcut)monthShortcut.hidden=!previous;
   heading.textContent=mode?(mode.entry?(mode.outcome==='paid'?'지급 완료 기록':'미지급 승인 취소'):(mode.kind==='commission'?'영업비 승인':'공급처 지급 승인')):'영업비·공급처 지급';
   if(mode){
    content.append(payoutForm(summary[mode.kind],mode));
    focusHeading();return;
   }
   for(const [kind,label] of [['commission','영업비'],['supplier','공급처 지급']]){
    const detail=summary[kind];
    if(!detail)continue;
    const block=el('section','','app-form-section');
    block.append(el('h5',label+' · '+detail.name),
     el('p','전체 지급액 '+(detail.basis===null?'미확정':money(detail.basis))+
      ' · 지급 완료 '+money(detail.paid)+' · 지급 대기 '+money(detail.pending)+
      ' · 남은 지급액 '+(detail.remaining===null?'미확정':money(detail.remaining)),'help'));
    const available=Math.max(0,detail.allowed-detail.paid-detail.pending);
    if(detail.planned!=null&&Number(detail.planned)!==Number(detail.basis))block.append(el('p','조정 후 발생액 '+money(detail.planned),'help'));
    if(detail.unapproved!=null&&Number(detail.unapproved)!==available)block.append(el('p','조정 기준 미승인 지급 가능 '+money(detail.unapproved),'help'));
    if(Number(detail.recovery_due)>0)block.append(el('p','취소·반품 후 회수·정산 확인 필요 '+money(detail.recovery_due)+' · 기존 지급/상계 이력에서 확인해 주세요.','message error'));
    if(detail.cash_paid!=null&&detail.cash_paid!==detail.paid){
     block.append(el('p','실제 송금 합계 '+money(detail.cash_paid),'help'));
    }
    if(detail.commission){
     const rule=detail.commission.settlement_rule==='proportional'?'입금 비율 정산':'전액 입금 후 지급';
     const basis=detail.commission.kind==='rate'?detail.commission.value+'%':money(detail.commission.value);
     block.append(el('p','거래 조건 '+basis+' · '+rule,'help'));
    }
    if(detail.due_on)block.append(el('p','월 지급 예정일 '+detail.due_on,'help'));
    if(detail.basis!==null)block.append(el('p','추가 승인 가능액 '+money(available),'help'));
    if(kind==='commission'&&summary.parent_compensation===true){
     block.append(el('p','모회사 영업보상은 지급 대기 탭에서 약정별로 처리해 주세요.','help'));
    }else if(canAct){
     const approve=btn(label+' 승인',()=>{if(canReplaceForm())render(summary,{kind});});
     if(kind==='commission'&&settlementAutomation&&detail.basis!==null&&available===0){
      approve.disabled=true;
      block.append(el('p','추가 승인할 영업비가 없습니다. 입금 조건과 기존 승인·지급 내역을 확인해 주세요.','help'));
     }
     if(!approve.disabled)block.append(el('p','다음 화면에서 금액과 근거를 입력하고 ‘지급 승인 저장’을 누르면 승인됩니다.','help'));
     block.append(approve);
    }
    if(detail.entries.length)block.append(table(['금액','지급 목표일','주기','승인 근거','상태','결과 근거',''],detail.entries.map(entry=>{
     const actions=el('div','','erp-actions');
     if(canAct&&!entry.outcome){
      for(const [outcome,text] of [['paid','지급 완료 기록'],['cancelled','미지급 승인 취소']]){
       actions.append(btn(text,()=>{if(canReplaceForm())render(summary,{kind,entry,outcome});}));
      }
     }
     const status=entry.outcome==='paid'?'지급 완료 '+entry.outcome_on:entry.outcome==='cancelled'?'승인 취소 '+entry.outcome_on:'지급 대기';
     const amount=entry.offset&&entry.outcome!=='cancelled'
      ?money(entry.amount)+' · 상계 '+money(entry.offset)+' · 실제 지급액 '+money(entry.cash_amount):money(entry.amount);
     return [amount,entry.due_on,entry.cycle==='monthly'?'월 지정일':'거래별',
      entry.approval_evidence,status,entry.outcome_evidence||'—',actions];
    })));
    content.append(block);
   }

   if(returning){
    const target=[...content.querySelectorAll('button')].find(button=>button.textContent===modeOpener?.textContent);
    (target||heading).focus({preventScroll:true});editorDialog.scrollTop=0;
   }

   function payoutForm(detail,{kind,entry,outcome}){
    const form=el('form','','app-authoring');
    const fields=el('div','','erp-fields');
    const requestId=crypto.randomUUID();
    const label=entry?(outcome==='paid'?'실제 지급 저장':'승인 취소 저장'):'지급 승인 저장';
    let basis,amount,date,cycle;
    if(entry){
     form.append(el('p','승인 금액 '+money(entry.amount),'help'));
     if(entry.offset&&outcome==='paid'){
      form.append(el('p','상계 '+money(entry.offset)+' · 실제 지급액 '+money(entry.cash_amount),'erp-total'));
     }
     date=field(fields,'payout_on',outcome==='paid'?'실제 지급일':'취소일','date',today(),[],true);
     date.max=today();
    }else{
     if(detail.basis===null){
      basis=field(fields,'payout_basis',kind==='commission'?'계약으로 확인한 전체 영업비 (원)':'공급처 전체 지급액 (원)','number','',[],true);
      basis.min='1';basis.step='1';basis.max='2000000000000';
     }
     const automaticFee=settlementAutomation&&kind==='commission'&&detail.basis!==null;
     const available=Math.max(0,detail.allowed-detail.paid-detail.pending);
     amount=field(fields,'payout_amount','이번 승인 금액 (원)','number',automaticFee&&available?available:'',[],true);
     amount.min='1';amount.step='1';amount.max=automaticFee&&available?String(Math.min(available,2000000000000)):'2000000000000';
     if(automaticFee&&!available)form.append(el('p','입금 조건과 기존 지급 내역을 반영한 추가 승인 가능액이 0원입니다.','help'));
     if(kind==='supplier'){
      cycle=field(fields,'payout_cycle','공급처 지급 주기','select',detail.cycle||'transaction',[['transaction','거래별'],['monthly','월 지정일']],true);
      date=field(fields,'payout_due','지급 목표일','date',detail.due_on||'');
      if(detail.due_on){cycle.disabled=true;date.readOnly=true;}
      const sync=()=>{date.required=cycle.value==='monthly';};
      cycle.addEventListener('change',sync);sync();
     }
    }
    const evidence=field(fields,'payout_evidence',entry?(outcome==='paid'?(entry.cash_amount===0?'전액 상계 확인 근거':'송금 확인 근거'):'승인 취소 사유'):'지급 승인 근거','text','',[],true);
    evidence.maxLength=500;
    const submit=el('button',label,'button primary');
    submit.type='submit';
    const actions=el('div','','erp-actions');actions.append(submit,btn('닫기',back));form.append(fields,actions);
    form.addEventListener('input',()=>{form.dataset.dirty='true';});
    form.addEventListener('submit',event=>{
     event.preventDefault();
     if(!form.reportValidity())return;
     void run(async()=>{
      const next=entry
       ?await rpc('erp_sales_finish_payout',{p_sale_id:saleId,p_payout_id:entry.id,p_outcome:outcome,p_on:date.value,p_evidence:evidence.value})
       :await rpc('erp_sales_approve_payout',{p_sale_id:saleId,p_request_id:requestId,p_kind:kind,
        p_amount:Number(amount.value),p_evidence:evidence.value,p_basis_amount:basis?Number(basis.value):null,
        p_cycle:cycle?.value||'transaction',p_due_on:date?.value||null});
      render(next);
      report(entry?(outcome==='paid'?'실제 지급을 기록했습니다.':'미지급 승인을 취소했습니다.'):'지급을 승인했습니다.');
      if(tab==='payouts'){
       await drawPayoutQueue().catch(()=>report('지급 처리를 저장했습니다. 지급 대기 조회를 다시 눌러 주세요.',true));
      }
     });
    });
    return form;
   }
  }
 }
 function drawReceipts(saleId,originalTotal,onSaved){
  const panel=el('section','','app-form-section');panel.id='erp-sale-receipts';
  const content=el('div');
  const load=btn('수금 내역 조회',()=>{
   if(content.querySelector('form[data-dirty="true"]')&&!window.confirm('저장하지 않은 수금 입력을 닫을까요?'))return;
   void run(async()=>render(await rpc('erp_sales_get_receipts',{p_sale_id:saleId})));
  });
  load.dataset.receiptLoad='';
  panel.append(el('h4','수금·미수금'),content,load);
  editor.append(panel);

  async function refresh(){
   if(!content.hasChildNodes()||content.querySelector('form[data-dirty="true"]'))return;
   render(await rpc('erp_sales_get_receipts',{p_sale_id:saleId}));
  }

  async function showSaved(summary,message){
   render(summary);
   report(message);
   try{await onSaved?.();}
   catch{report(message+' 지급 내역 조회를 다시 눌러 주세요.',true);}
   if(tab==='receivables'){
    await drawReceivables().catch(()=>report('저장했습니다. 미수금 목록 조회를 다시 시도해 주세요.',true));
   }
  }

  function render(summary, reversal=null, editDue=false){
   load.textContent='수금 내역 새로 조회';
   const reversedIds=new Set(summary.entries.map(entry=>entry.reverses_id).filter(Boolean));
   content.replaceChildren(el('p','누적 수금 '+money(summary.received)+' · 미수금 '+money(summary.balance),'erp-total'));
   if(summary.effective_total!=null&&summary.effective_total!==originalTotal){
    content.append(el('p','조정 후 매출 '+money(summary.effective_total),'help'));
   }
   if(summary.refunded){
    content.append(el('p','실제 환불 '+money(summary.refunded)+' · 순수금 '+money(summary.net_received),'help'));
   }
   if(summary.overpaid)content.append(el('p','초과 수금 '+money(summary.overpaid),'help'));
   const form=el('form','','app-authoring');
   const due=el('div','','erp-actions');
   due.append(el('span','수금 예정일 '+(summary.due_on||'미지정')));
   if(state.canWrite&&!editDue)due.append(btn('예정일 설정',()=>{
    if(form.dataset.dirty==='true'&&!window.confirm('저장하지 않은 수금 입력을 닫을까요?'))return;
    render(summary,null,true);
    content.querySelector('[name="receipt_due_on"]')?.focus();
   }));
   content.append(due);
   if(editDue){
    const fields=el('div','','erp-fields');
    const date=field(fields,'receipt_due_on','수금 예정일','date',summary.due_on||'');
    date.min='1900-01-01';
    date.max='9999-12-31';
    const save=el('button','예정일 저장','button primary');
    save.type='submit';
    form.append(fields,el('p','날짜를 비우고 저장하면 예정일이 해제됩니다.','help'),save,
     btn('돌아가기',()=>{
      if(form.dataset.dirty!=='true'||window.confirm('저장하지 않은 예정일 입력을 닫을까요?'))render(summary);
     }));
    form.addEventListener('input',()=>{form.dataset.dirty='true';});
    form.addEventListener('submit',event=>{
     event.preventDefault();
     if(!form.reportValidity())return;
     void run(async()=>{
      const next=await rpc('erp_sales_set_receipt_due_on',{
       p_sale_id:saleId,p_due_on:date.value||null,p_expected_due_on:summary.due_on??null
      });
      await showSaved(next,'수금 예정일을 저장했습니다.');
     });
    });
    content.append(form);
    return;
   }
   if(summary.entries.length){
    content.append(table(['기록일','구분','금액','메모',''],summary.entries.map(entry=>{
     const type=entry.reverses_id?'오입금 취소':reversedIds.has(entry.id)?'입금 (취소됨)':'입금';
     const reverse=state.canWrite&&!entry.reverses_id&&!reversedIds.has(entry.id)
      &&(summary.net_received==null||entry.amount<=summary.net_received)
      ?btn('오입금 취소',()=>{
       if(form.dataset.dirty==='true'&&!window.confirm('저장하지 않은 수금 입력을 닫을까요?'))return;
       render(summary,entry);
       content.querySelector('input[name="receipt_note"]')?.focus();
      }):'';
     return [entry.recorded_on,type,money(entry.reverses_id?-entry.amount:entry.amount),entry.note,reverse];
    })));
   }else{
    content.append(el('p','등록된 입금이 없습니다.','message'));
   }
   if(!state.canWrite||(!reversal&&summary.balance===0))return;

   const requestId=crypto.randomUUID();
   const fields=el('div','','erp-fields');
   const recordedOn=field(fields,'receipt_date',reversal?'정정일':'입금일','date',today(),[],true);
   recordedOn.max=today();
   let amount;
   if(reversal){
    recordedOn.min=reversal.recorded_on;
    form.append(el('p',reversal.recorded_on+' 입금 '+money(reversal.amount)+'의 기록을 취소합니다.','help'));
   }else{
    amount=field(fields,'receipt_amount','입금액 (원)','number','',[],true);
    amount.min='1';
    amount.max=String(summary.balance);
    amount.step='1';
   }
   const note=field(fields,'receipt_note',reversal?'취소 사유':'입금 메모','text','',[],Boolean(reversal));
   note.maxLength=500;
   const save=el('button',reversal?'취소 기록 저장':'입금 기록 저장','button primary');
   save.type='submit';
   form.append(fields,save);
   if(reversal)form.append(btn('돌아가기',()=>{
    if(form.dataset.dirty!=='true'||window.confirm('저장하지 않은 취소 사유를 닫을까요?'))render(summary);
   }));
   form.addEventListener('input',()=>{form.dataset.dirty='true';});
   form.addEventListener('submit',event=>{
    event.preventDefault();
    if(!form.reportValidity())return;
    void run(async()=>{
     const next=await rpc('erp_sales_record_receipt',{
      p_sale_id:saleId,p_request_id:requestId,p_recorded_on:recordedOn.value,
      p_amount:amount?Number(amount.value):null,p_note:note.value,p_reverses_id:reversal?.id??null
     });
     await showSaved(next,reversal?'오입금 취소를 기록했습니다.':'입금을 기록했습니다.');
    });
   });
   content.append(form);
  }
  return refresh;
 }
 // The list stays cheap. Only the visible five transactions load stage details.
 function salesProgress(allItems,host,focus=null){
  const activeTab=focus?'contracts':'sales';
  const perPage=5;
  const board=el('section','','erp-progress');
  host.append(board);
  let history=false,channel='all',lookup,request=0;
  async function refresh(offset=0){
   const id=++request;
   board.replaceChildren(el('p','거래별 진행 기록을 확인하고 있습니다.'));
   try{lookup=await rpc('erp_sales_tracking',{p_ids:allItems.map(x=>x.id)});}
   catch{lookup=null;}
   if(id===request&&board.isConnected&&allowed()&&tab===activeTab)show(offset);
  }
  function show(offset){
   const scoped=allItems.filter(item=>channel==='all'||(channel==='agent'?item.agent_id:!item.agent_id));
   const archived=scoped.filter(item=>lookup?.[item.id]?.closed_on);
   const items=focus?scoped:history?archived:scoped.filter(item=>!lookup?.[item.id]?.closed_on);
   if(offset>=items.length)offset=Math.max(0,offset-perPage);
   board.refresh=()=>refresh(offset);
   const header=el('div','','erp-progress-head');
   header.append(el('h3','매출 진행 현황'));
   const selector=el('select');
   selector.setAttribute('aria-label','판매 경로');
   for(const [value,label] of [['all','전체 판매'],['direct','직접 판매'],['agent','영업자 판매']]){
    const option=el('option',label);option.value=value;selector.append(option);
   }
   selector.value=channel;
   selector.onchange=()=>{channel=selector.value;show(0);};
   header.append(selector);
   if(lookup){
    for(const [mode,label] of [[false,'진행 중 '+(scoped.length-archived.length)+'건'],[true,'거래처별 마감 이력 '+archived.length+'건']]){
     const button=btn(label,()=>{history=mode;show(0);},mode===history);
     button.setAttribute('aria-pressed',String(mode===history));header.append(button);
    }
   }else header.append(el('span','발행일·마감 기록 조회 실패 · 전체 거래 표시'),btn('다시 조회',()=>refresh()));
   if(items.length>perPage)header.append(el('span',`${offset+1}–${Math.min(offset+perPage,items.length)} / ${items.length}건`));
   if(offset)header.append(btn('이전 거래',()=>show(offset-perPage)));
   if(offset+perPage<items.length)header.append(btn('다음 거래',()=>show(offset+perPage)));
   const rows=el('div');
   if(focus){
    board.replaceChildren(rows);
    if(!lookup)board.prepend(el('span','발행 기록을 확인하지 못했습니다.'),btn('다시 조회',()=>refresh(offset)));
    if(items.length>perPage){header.replaceChildren(...[...header.children].filter(n=>['이전 거래','다음 거래'].includes(n.textContent)));board.prepend(header);}
   }else board.replaceChildren(header,el('p','위 조회 기간과 거래처 기준입니다. 수금 마감 후에도 공급처 지급과 영업비는 지급 대기에서 관리합니다.','help'),rows);
   if(!items.length)rows.append(el('p',history?'마감한 거래가 없습니다.':'진행 중인 거래가 없습니다.','message'));
   const current=()=>rows.isConnected&&allowed()&&tab===activeTab;
   const months=new Map();
   function once(key,load){
    if(!months.has(key))months.set(key,load().catch(()=>null));
    return months.get(key);
   }
   async function documents(month){
    const [p_year,p_month]=month.split('-').map(Number);
    const record=await rpc('monthly_client_documents_get_month',{p_year,p_month});
    if(!record || record.status!=='confirmed')return null;
    const status=await rpc('monthly_dispatch_status',{p_year,p_month,p_expected_revision:record.revision,p_with_parts:true});
    if(!Array.isArray(status?.receipts))return null;
    return {...status,companies:record.payload.companies,total:record.payload.common.activities?.length};
   }
   async function load(item,row){
    const month=transactionMonth(item.sales_date);

    const sale=await rpc('erp_sales_get',{p_id:item.id});
    if(!current())return;
    const contract=sale.contract_id?state.contracts?.find(c=>c.id===sale.contract_id):null;
    const party=contract?state.parties.find(p=>p.id===contract.party_id):state.parties.find(p=>p.id===sale.party_id);
    const company=party?.document_company_id&&state.documentCompanies?.find(c=>c.id===party.document_company_id);
    const period=transactionMonth(sale.sales_month)||month;
    if(focus){
     if(company?.id!==focus.companyId||(sale.contract_id||null)!==(item.contract_id||null)||sale.party_id!==party?.id||
        transactionMonth(sale.sales_month)!==contractMonth||sale.kind!=='service')throw Error('ERP_LINK_MISMATCH');
     item={...item,...sale};
    }
    const confirmed=sale.status==='confirmed';
    const [receipt,payouts,docs]=await Promise.all([
     confirmed&&phase2?rpc('erp_sales_get_receipts',{p_sale_id:item.id}).catch(()=>null):null,
     confirmed&&phase2&&sale.kind==='product'?rpc('erp_sales_get_payouts',{p_sale_id:item.id}).catch(()=>null):null,
     company&&period&&window.TaejangApp.can('monthly_client_documents.manage')?once('doc'+period,()=>documents(period)):null
    ]);
    if(!current())return;
    const tracking=lookup?(lookup[item.id]||{}):null;
    const record=(action,date=null)=>{
     if(!current())return;
     const prompts={close:'고객 수금을 마감하고 이 거래를 이력으로 이동할까요? 공급처·영업비 지급과 월 마감은 별도입니다.',reopen:'진행 중으로 되돌릴까요?',invoice:date+' 발행 기록을 저장할까요? 전자세금계산서는 실제 발행되지 않습니다.',not_applicable:'이 거래의 세금계산서를 해당 없음으로 기록할까요?'};
     if(!window.confirm(item.party_name+' · '+prompts[action]))return;
     void run(async()=>{
      try{
       await rpc('erp_sales_track',{p_sale_id:item.id,p_revision:tracking.revision||'0',p_action:action,p_invoice_on:date});
       report(action==='close'?'마감 이력으로 옮겼습니다.':'거래 기록을 변경했습니다.');
      }catch{report('저장하지 못했습니다. 최신 발행일과 수금 잔액, 권한을 확인하세요.',true);}
      if(current())await refresh(offset);
     });
    };
    const data={sale,contract,company,period,receipt,payouts,tracking,record,docs:docs?.companies?.some(c=>c.enabled&&c.id===company.id)?docs:null};
    renderSaleProgress(row,item,data);
    if(focus){
     const target=!confirmed?'매출 확정':focus.step===4?'계산서':'수금';
     const cell=[...row.querySelectorAll('.erp-progress-cell')].find(c=>c.dataset.stage===target);
     if(cell)cell.click();
    }
   }
   for(const item of items.slice(offset,offset+perPage)){
    const row=el('article','','erp-progress-row');
    row.append(el('strong',item.party_name),el('span','단계 확인 중…'));
    rows.append(row);
    load(item,row).catch(()=>{
     if(current())row.replaceChildren(el('strong',item.party_name),el('span','거래 조회 실패'),btn('다시 조회',()=>show(offset)));
    });
   }
  }
  void refresh();
 }
 function renderSaleProgress(row,item,{sale,contract,company,period,receipt,payouts,tracking,record,docs}){
  const service=sale.kind==='service',confirmed=sale.status==='confirmed';
  const info=el('div','','erp-progress-info');
  info.append(el('strong',item.party_name),el('span',sale.sales_date+' · '+kinds[sale.kind]),
   el('b',money(receipt?.effective_total??item.effective_total??item.total_amount)));
  const lines=sale.lines||[];
  if(lines.length)info.append(el('span',lines[0].item_snapshot.name+(lines.length>1?' 외 '+(lines.length-1)+'건':' · '+lines[0].quantity+(lines[0].item_snapshot.unit||''))));
  info.append(el('span',item.agent_id?'영업자 · '+(item.agent_name||'이름 확인'):'직접 판매','erp-progress-channel'));
  const grid=el('div','','erp-progress-grid'),detail=el('div','','erp-progress-detail');
  detail.hidden=true;
  row.replaceChildren(info,grid,detail);
  function stage(title,label,tone,description,action){
   const n=grid.childElementCount+1;
   const cell=btn('',()=>{
    const expand=cell.getAttribute('aria-expanded')!=='true';
    for(const other of grid.children)other.setAttribute('aria-expanded','false');
    cell.setAttribute('aria-expanded',String(expand));
    detail.hidden=!expand;
    if(!expand)return;
    detail.replaceChildren(el('strong',title+' · '+label),el('span',description));
    if(action)detail.append(action);
   });
   cell.dataset.stage=title;cell.className='erp-progress-cell '+tone;
   cell.setAttribute('aria-expanded','false');
   cell.append(el('span',n+' '+title),el('strong',label));grid.append(cell);
  }
  const review=(label,target)=>{
   const link=saleReviewButton(item.id,target);link.textContent=label;return link;
  };
  const openDocs=contract&&period&&state.documentCompanies?.length?
   ()=>btn('월간 서류 열기',()=>openContractDocuments(contract,period)):()=>null;
  const sent=step=>docs?.receipts.find(r=>r.company===company?.id&&r.step===step);
  const first=sent(1),second=sent(2);
  const count=docs?.parts?.filter(p=>p.company===company?.id).length||0;
  const unknown=company&&!docs?'확인 필요':'미연결';
  function saleStage(){
    stage('매출 확정',confirmed?'확정':'작성 중',confirmed?'done':'ready',
   '원거래 금액 '+money(sale.total_amount)+' · '+sale.sales_date,review(confirmed?'매출 상세 보기':'매출 작성 열기'));
  }
  if(service){
   stage('견적',first?'발송 완료':docs?'발송 대기':unknown,first?'done':'',
   first?period+' 공문·견적서 발송 기록이 있습니다.':docs?'1차 발송 완료 기록이 없습니다.':'이 거래와 연결된 견적서 발송 기록을 확인할 수 없습니다.',openDocs());
  stage('계약',contract?'연결됨':service?'확인 필요':'해당 없음',contract?'done':'',
   contract?contract.title+' · '+contract.starts_on+' ~ '+contract.ends_on:service?'연결된 용역 계약을 찾지 못했습니다.':'상품 판매는 용역 계약 단계를 생략합니다.',
   contract?btn('계약 열기',()=>masterEditor('contract',contract)):null);
   stage('수행',second?'보고 완료':count&&docs.total?count+'/'+docs.total+' 완료':docs?'보고 대기':unknown,second?'done':count?'partial':'',
    docs?period+' 결과보고서 발송 기준입니다. 실제 수행 내역은 월간 서류에서 확인하세요.':'연결된 회사와 월간 서류 확정 여부를 확인하세요.',openDocs());
   saleStage();
  }else{
   saleStage();
   const shipping=sale.shippingCurrent||sale.shipping_status;
   stage('배송',kinds[shipping]||'확인 필요',shipping==='delivered'?'done':shipping==='shipped'?'partial':'ready',
    '이 상품 거래에 마지막으로 기록된 배송 상태입니다.',review('배송 내역 보기','shipping'));
  }
  const invoice=tracking?.invoice_on,archived=tracking?.closed_on;
  const bill=el('div','','erp-actions');
  if(confirmed&&tracking&&!archived&&state.canWrite){
   const date=field(bill,'invoice_on','실제 발행일','date',invoice||today(),[],true);
   date.min='2000-01-01';date.max=today();
   bill.append(btn('발행일 저장',()=>{if(date.reportValidity())record('invoice',date.value);},true),
    btn('해당 없음',()=>record('not_applicable')));
  }
  stage('계산서',!confirmed?'확정 대기':!tracking?'조회 필요':invoice|| (tracking.not_applicable?'해당 없음':'발행일 입력'),
   invoice?'done':confirmed&&tracking&&!tracking.not_applicable?'ready':'',
   '외부에서 발행한 세금계산서 날짜를 기록합니다. ERP에서 발행하거나 전송하지 않습니다.',bill);
  const balance=receipt?.balance,paid=receipt?.net_received??receipt?.received;
  const overdue=balance>0&&receipt.due_on&&receipt.due_on<today();
  const collection=!confirmed?'확정 대기':balance==null?'확인 필요':receipt.overpaid?'초과 수금':
   balance===0?(paid>0?'수금 완료':'잔액 없음'):overdue?'기한 경과':paid>0?'일부 수금':'입금 대기';
  const entries=receipt?.entries||[];
  const reversed=new Set(entries.map(e=>e.reverses_id).filter(Boolean));
  const last=entries.filter(e=>!e.reverses_id&&!reversed.has(e.id)).map(e=>e.recorded_on).sort().at(-1);
  stage('수금',collection+(last?' · '+last.slice(5):''),overdue||receipt?.overpaid?'late':balance===0?'done':paid>0?'partial':balance>0?'ready':'',
   balance==null?confirmed?'수금 내역을 확인하세요.':'매출 확정 후 수금을 기록할 수 있습니다.':
   (last?'최근 입금 '+last+' · ':'')+'순수금 '+money(paid)+' · 미수금 '+money(balance)+(receipt.overpaid?' · 초과 '+money(receipt.overpaid):'')+' · 예정일 '+(receipt.due_on||'미지정'),
   confirmed&&phase2?review('수금 내역 보기','receipts'):null);
  if(!service){
   for(const [key,label] of [['supplier','공급처 지급'],['commission','영업비']]){
    const value=payouts?.[key];
    const applies=key==='supplier'?sale.supplier_id:sale.agent_id&&Number(sale.commission?.value)>0;
    const due=value?.planned??value?.basis;
    const remainder=due==null?null:Number(due)-Number(value.paid);
    const recovery=value?.recovery_due>0||remainder<0;
    const status=!applies?'해당 없음':!confirmed?'확정 대기':!value?'조회 필요':recovery?'회수 확인':
     value.pending>0?'지급 대기':remainder===0?'정산 완료':remainder==null?'금액 확인':value.paid>0?'일부 지급':'승인 전';
    stage(label,status,recovery?'late':value?.pending>0?'partial':remainder===0?'done':value?'ready':'',
     value?value.name+' · 지급 완료 '+money(value.paid)+' · 승인 후 대기 '+money(value.pending)+(remainder==null?'':' · 잔액 '+money(remainder)):
     applies?'확정 매출의 지급 내역을 확인하세요.':'이 거래에는 연결된 지급 조건이 없습니다.',
     applies&&confirmed&&phase2?review('지급 내역 보기','payouts'):null);
   }
  }
  const canClose=confirmed&&balance===0&&!receipt.overpaid&&(invoice||tracking?.not_applicable);
  const closeActions=el('div','','erp-actions');
  if(state.canWrite&&state.canConfirm&&tracking&&(archived||canClose)){
   closeActions.append(btn(archived?'마감 해제':'거래 마감',()=>record(archived?'reopen':'close'),true));
  }
  const monthLink=monthCloseShortcut(sale.sales_date);
  if(monthLink)closeActions.append(monthLink);
  stage('수금 마감',archived||(!tracking?'조회 필요':canClose?'마감 가능':tracking.reopened?'재확인':'대기'),
   archived?'done':canClose?'ready':tracking?.reopened?'late':'',
   archived?'고객 수금을 마감했습니다.':!tracking?'마감 기록을 다시 조회하세요.':canClose?'수금 잔액이 없습니다. 마감하면 이력으로 이동합니다.':
   '매출 확정 후 계산서 처리와 수금 잔액을 확인하세요. 공급처·영업비와 월 마감은 별도입니다.',closeActions);
 }
 async function loadSales(){
  const generation=epoch;
  try{await drawSales();if(generation===epoch)report('');}
  catch(error){
   if(generation!==epoch||tab!=='sales')return;
   report(errorText(error,'매출 내역을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.'),true);
   if(!body.querySelector('form'))body.replaceChildren(btn('다시 조회',()=>void run(loadSales)));
  }
 }
 async function drawSales(){const showProgress=!!body.querySelector('.erp-progress');const list=await rpc('erp_sales_list',{p_from:filters.from,p_to:filters.to,p_party_id:filters.party||null,p_kind:filters.kind||null,p_status:filters.status||null,p_agent_id:filters.agent||null});if(tab!=='sales')return;body.replaceChildren();
  const f=el('form','','app-authoring');const grid=el('div','','erp-fields erp-sales-filters');const inputs=[field(grid,'from','시작일','date',filters.from,[],true),field(grid,'to','종료일','date',filters.to,[],true),field(grid,'party','거래처','select',filters.party,[['','전체 거래처'],...state.parties.map(p=>[p.id,p.name])]),field(grid,'kind','상품·용역','select',filters.kind,[['','전체 유형'],['service','용역'],['product','상품']]),field(grid,'status','거래 상태','select',filters.status,[['','전체 상태'],['draft','작성 중'],['confirmed','확정']]),field(grid,'agent','영업자','select',filters.agent,[['','전체 영업자'],...state.agents.map(a=>[a.id,a.name])])];
  inputs.forEach(input=>input.addEventListener('change',()=>filters[input.name]=input.value));
  const [from,to]=inputs;
  const search=el('button','조회','button primary');
  search.type='submit';
  const actions=el('div','','erp-actions');
  actions.append(search,btn('이번 달',()=>setMonthRange(false)),btn('지난달',()=>setMonthRange(true)));
  f.append(grid,actions);
  f.addEventListener('submit',event=>{
   event.preventDefault();
   if(!f.reportValidity())return;
   if(from.value>to.value){
    report('시작일은 종료일보다 늦을 수 없습니다.',true);
    return;
   }
   inputs.forEach(input=>filters[input.name]=input.value);
   void run(loadSales);
  });
  if(state.canWrite){
   const actions=el('div','','erp-actions');
   actions.append(btn('상품 판매 등록',()=>saleEditor(),true));
   body.append(actions);
  }
  body.append(f);

  function setMonthRange(previous){
   const current=today();
   const first=current.slice(0,7)+'-01';
   if(previous){
    const last=new Date(first+'T00:00:00Z');
    last.setUTCDate(0);
    to.value=last.toISOString().slice(0,10);
    from.value=to.value.slice(0,7)+'-01';
   }else{
    from.value=first;
    to.value=monthEnd(current);
   }
   f.requestSubmit();
  }
  body.append(el('p',`총 ${list.total}건${list.total>list.limit?' 중 최신 '+list.limit+'건 표시 · 기간을 좁혀 조회하세요.':''}`,'erp-list-count'));
  if(!list.items.length)body.append(el('p','해당 기간의 매출이 없습니다. 계약에서 월 매출을 생성하거나 상품 판매를 등록하세요.','message'));
  else {
   const results=table(['거래처','매출액','상태','상세','매출일','유형','영업자'],list.items.map(s=>{
    const amount=el('div',money(s.effective_total??s.total_amount),'erp-list-amount');
    if(s.effective_total==null)amount.append(el('p','원거래 기준','help'));
    else if(Number(s.effective_total)!==Number(s.total_amount))amount.append(el('p','원거래 '+money(s.total_amount),'help'));
    return [s.party_name,amount,saleStatus(kinds[s.status],s.status==='confirmed'?'is-confirmed':''),
     saleReviewButton(s.id),
     s.sales_date,kinds[s.kind],s.agent_name||'—'];
   }),true);
   results.classList.add('erp-sales-results','erp-review-results');
   enableSaleRowReview(results);
   const progress=el('div');
   const toggle=btn('매출 진행 현황',()=>displayProgress(progress.hidden));
   function displayProgress(active){
    results.hidden=active;results.style.display=active?'none':'';
    progress.hidden=!active;progress.replaceChildren();
    toggle.setAttribute('aria-pressed',String(active));
    if(active)salesProgress(list.items,progress);
   }
   toggle.setAttribute('aria-pressed','false');toggle.classList.add('erp-progress-toggle');
   progress.hidden=true;actions.append(toggle);body.append(progress,results);
   if(showProgress)displayProgress(true);
  }
 }
 async function drawPayoutQueue(){
  let parent=body.querySelector('.erp-parent-settlements');
  if(!parent){
   parent=el('section','','erp-parent-settlements');
   body.append(parent);
   const generation=epoch;
   const mount=async()=>{
    parent.replaceChildren(el('p','모회사 영업보상을 조회하고 있습니다.','message'));
    try{
     const {mountParentSettlements}=await import('./erp-parent-settlements.mjs');
     if(generation!==epoch||!parent.isConnected||!allowed())return;
     await mountParentSettlements(parent,{el,btn,field,formStart,clearEditor,report,rpc,run,money,today,
      prospectId:compensationId,canAct:()=>generation===epoch&&allowed()&&state.canWrite&&state.canConfirm,
      master:(kind,id)=>{
       const row=(kind==='party'?state.parties:state.agents)?.find(record=>record.id===id);
       return row?btn(kind==='party'?'거래처 보기':'영업자 보기',()=>masterEditor(kind,row)):null;
      }});
    }catch{
     parent.replaceChildren(el('p','모회사 영업보상을 불러오지 못했습니다.','message error'),btn('보상 다시 조회',mount));
    }
   };
   void mount();
  }
  const yesterday=new Date(today()+'T00:00:00Z');
  yesterday.setUTCDate(yesterday.getUTCDate()-1);
  const list=await rpc('erp_sales_list_pending_payouts',{
   p_kind:payoutFilters.kind||null,
   p_due_to:payoutFilters.overdue?yesterday.toISOString().slice(0,10):null
  });
  if(tab!=='payouts')return;
  const form=el('form','','app-authoring');
  const grid=el('div','','erp-fields');
  const kind=field(grid,'payout_filter_kind','지급 구분','select',payoutFilters.kind,
   [['','전체'],['commission','영업비'],['supplier','공급처 지급']]);
  const scope=field(grid,'payout_filter_scope','목표일','select',payoutFilters.overdue?'overdue':'all',
   [['all','전체 지급 대기'],['overdue','목표일 지남']]);
  const search=el('button','지급 대기 조회','button primary');
  search.type='submit';
  form.append(grid,search);
  form.addEventListener('submit',event=>{
   event.preventDefault();
   Object.assign(payoutFilters,{kind:kind.value,overdue:scope.value==='overdue'});
   void run(async()=>{await drawPayoutQueue();report('');});
  });
  body.replaceChildren(parent,el('h3','일반 영업비·공급처 지급'),form);
  const count=list.total>list.limit?' ('+list.limit+'건 표시)':'';
  body.append(el('p','지급 대기 '+list.total+'건 · 실제 지급 예정 합계 '+
   BigInt(list.total_cash).toLocaleString('ko-KR')+'원'+count,'erp-total'),
   el('p','승인 후 지급 결과가 기록되지 않은 건입니다. 상세에서 지급 완료 또는 미지급 승인 취소를 기록합니다.','help'));
  if(!list.items.length){
   body.append(el('p','조회 조건에 맞는 지급 대기 건이 없습니다.','message'));
  }else{
   const asOf=today();
   body.append(table(['구분','지급 대상','거래처','목표일','승인액','상계액','실제 지급 예정액','상태',''],
   list.items.map(row=>[
    row.kind==='commission'?'영업비':'공급처 지급',row.payee_name,row.party_name,
    row.due_on+(row.due_on<asOf?' · 기한 지남':row.due_on===asOf?' · 오늘 지급':''),money(row.amount),money(row.offset_amount),
    money(row.cash_amount),row.cancelled_sale?'거래 취소 승인 · 확인 필요':'지급 대기',
    btn('상세',()=>void run(async()=>saleEditor(await rpc('erp_sales_get',{p_id:row.sale_id}))))
   ])));
  }
  async function optionalSection(label,load){
   try{await load();}
   catch{body.append(el('p',label+'을 불러오지 못했습니다. 지급 대기 조회로 다시 시도할 수 있습니다.','message error'));}
  }
  await Promise.all([
   settlementAutomation&&payoutFilters.kind!=='commission'&&optionalSection('공급처 월 지급 요약',async()=>{
    const monthly=await rpc('erp_sales_list_monthly_supplier_payments');
    body.append(monthlySupplierPayments(monthly));
   }),
   productAutomation&&optionalSection('판매 연결 매입·지급 예정 내역',()=>drawAccruals(true))
  ]);
 }
 function monthlySupplierPayments(summary){
  const section=el('section','','app-form-section');
  section.append(el('h3','공급처 월 지급'));
  if(Number(summary.due_today)>0) section.append(el('p','오늘 공급처에 입금할 매입대금 '+money(summary.due_today),'message'));
  if(Number(summary.overdue)>0) section.append(el('p','지급일이 지난 미지급액 '+money(summary.overdue),'message error'));
  const rows=summary.items.filter(row=>!payoutFilters.overdue||row.due_on<summary.today);
  if(!rows.length){
   section.append(el('p','조회 조건에 맞는 월 지급 미지급액이 없습니다.','help'));
   return section;
  }
  section.append(table(['공급처','지급 예정일','누적 매입대금','승인 후 지급 대기','지급 완료','미지급액','상태',''],
   rows.map(row=>{
    const actions=el('div','','erp-actions');
    row.sale_ids.forEach((id,index)=>actions.append(btn('거래 '+(index+1),()=>void run(async()=>{
     saleEditor(await rpc('erp_sales_get',{p_id:id}));
    }))));
    const status=row.due_on<summary.today?'기한 지남':row.due_on===summary.today?'오늘 지급':'지급 예정';
    return [row.supplier,row.due_on,money(row.accrued),money(row.pending),money(row.paid),money(row.unpaid),status,actions];
   })));
  return section;
 }
 async function drawAdjustmentQueue(){
  const followups=adjustmentFollowups&&adjustmentStage==='followups';
  const list=await rpc(followups?'erp_sales_list_pending_followups':'erp_sales_list_pending_adjustments',{p_kind:adjustmentKind||null});
  if(tab!=='adjustments')return;
  const form=el('form','','app-authoring');
  const grid=el('div','','erp-fields');
  const stage=adjustmentFollowups?field(grid,'adjustment_filter_stage','대기 구분','select',adjustmentStage,
   [['approval','승인 대기'],['followups','회수·환불 대기']]):null;
  const kind=field(grid,'adjustment_filter_kind','조정 구분','select',adjustmentKind,
   [['','전체'],...Object.entries(adjustmentLabels)]);
  const search=el('button','조정 대기 조회','button primary');search.type='submit';
  form.append(grid,search);
  form.addEventListener('submit',event=>{
   event.preventDefault();adjustmentKind=kind.value;adjustmentStage=stage?.value||'approval';
   void run(async()=>{await drawAdjustmentQueue();report('');});
  });
  body.replaceChildren(form);
  const serviceRefunds=followups&&(adjustmentKind==='service_change'||list.items.some(row=>row.kind==='service_change'));
  const refundLabel=serviceRefunds?'남은 환불 예정액':'남은 환불';
  const total=followups?'회수·환불 대기 '+list.total+'건 · '+refundLabel+' '+BigInt(list.total_refund_remaining).toLocaleString('ko-KR')+'원':'조정 대기 '+list.total+'건';
  body.append(el('p',total+(list.total>list.limit?' ('+list.limit+'건 표시)':''),'erp-total'),
   el('p',followups?'승인 후 회수나 환불 기록이 남은 건입니다. 상세에서 실제 처리 내역을 기록하세요.':'승인·반려 전 요청을 오래된 순서로 표시합니다. 상세에서 요청 내용과 원거래를 확인한 뒤 처리하세요.','help'));
  if(serviceRefunds)body.append(el('p',refundLimitHelp,'help'));
  if(!list.items.length){body.append(el('p','조회 조건에 맞는 조정 대기 요청이 없습니다.','message'));return;}
  body.append(table([followups?'승인일':'요청일','거래처','구분',...(followups?['회수',refundLabel]:[]),'요청 사유',''],list.items.map(row=>[
   followups?row.approved_on:row.requested_on,row.party_name,adjustmentLabels[row.kind],
   ...(followups?[row.recall_pending?'회수 대기':row.kind==='return_goods'?'회수 기록 완료':'해당 없음',money(row.refund_remaining)]:[]),row.reason,
   btn('상세',()=>void run(async()=>saleEditor(await rpc('erp_sales_get',{p_id:row.sale_id}))))
  ])));
 }
 async function drawReceivables(){
  const list=await rpc('erp_sales_list_receivables',{
   p_party_id:receivableFilters.party||null,p_due_from:receivableFilters.from||null,p_due_to:receivableFilters.to||null
  });
  if(tab!=='receivables')return;
  const form=el('form','','app-authoring');
  const grid=el('div','','erp-fields');
  const party=field(grid,'receivable_party','거래처','select',receivableFilters.party,
   [['','전체 거래처'],...state.parties.map(p=>[p.id,p.name])]);
  const from=field(grid,'receivable_from','예정일 시작','date',receivableFilters.from);
  const to=field(grid,'receivable_to','예정일 종료','date',receivableFilters.to);
  const search=el('button','미수금 조회','button primary');
  search.type='submit';
  const actions=el('div','','erp-actions');
  actions.append(search,btn('기한 지난 미수금',()=>setDueRange(true)),
   btn('전체 미수금',()=>setDueRange(false)));
  form.append(grid,actions);
  function setDueRange(overdue){
   from.value='';
   if(overdue){
    const yesterday=new Date(today()+'T00:00:00Z');
    yesterday.setUTCDate(yesterday.getUTCDate()-1);
    to.value=yesterday.toISOString().slice(0,10);
   }else{
    to.value='';
   }
   form.requestSubmit();
  }
  form.addEventListener('submit',event=>{
   event.preventDefault();
   if(from.value&&to.value&&from.value>to.value){
    report('예정일의 시작일과 종료일을 확인해 주세요.',true);
    return;
   }
   Object.assign(receivableFilters,{party:party.value,from:from.value,to:to.value});
   void run(async()=>{await drawReceivables();report('');});
  });
  body.replaceChildren(form,el('p','날짜를 비우면 예정일이 없는 미수 거래도 표시됩니다.','help'));
  const count=list.total>list.limit?` (${list.limit}건 표시)`:'';
  body.append(el('p',`미수 거래 ${list.total}건 · 미수 합계 ${BigInt(list.total_balance).toLocaleString('ko-KR')}원${count}`,'erp-total'));
  if(!list.items.length){
   body.append(el('p','조회 조건에 맞는 미수 거래가 없습니다.','message'),
    el('p','매출을 확정한 뒤 남은 미수 잔액이 표시됩니다.','help'),
    btn('매출·판매로 이동',()=>root.querySelector('#erp-tab-sales')?.click()));
   return;
  }
  const asOf=today();
  const results=table(['거래처','유형','매출일','수금 예정일','매출액','수금액','미수금',''],list.items.map(item=>[
   item.party_name,kinds[item.kind],item.sales_date,
   item.due_on?(item.due_on<asOf?saleStatus(item.due_on+' · 기한 지남','is-overdue'):item.due_on):'미지정',
   el('span',money(item.total_amount),'erp-list-amount'),el('span',money(item.received),'erp-list-amount'),
   el('strong',money(item.balance),'erp-list-amount'),
   saleReviewButton(item.id)
  ]),true);
  results.classList.add('erp-review-results','erp-receivable-results');
  enableSaleRowReview(results);body.append(results);
 }
 const paymentMethods=[['company_card','법인카드'],['transfer','이체'],['cash','현금'],['other','기타']];
 const purchaseKinds=[['expense','비용'],['purchase','매입']];
 const supportRpc=(kind,request,data)=>rpc('erp_sales_record_support',{p_kind:kind,p_request_id:request,p_data:data});
 function datedField(grid,label){
  const date=field(grid,'date',label,'date',today(),[],true);
  date.max=today();
  return date;
 }
 function amountField(grid,label,min='1'){
  const amount=field(grid,'amount',label,'number','',[],true);
  amount.min=min;amount.max='2000000000000';amount.step='1';
  return amount;
 }
 function supportSubmit(form,label,save){
  const button=el('button',label,'button primary');
  button.type='submit';
  form.append(button);
  form.addEventListener('input',()=>{form.dataset.dirty='true';});
  form.addEventListener('submit',event=>{
   event.preventDefault();
   if(form.reportValidity())void run(save);
  });
 }
 function supportEditor(title,kind){
  const parts=formStart(title);
  if(!parts)return;
  const {f,grid}=parts;
  const request=crypto.randomUUID();
  return {f,grid,save:async(data,refresh)=>{
   await supportRpc(kind,request,data);
   f.dataset.dirty='false';
   clearEditor();
   report('기록을 저장했습니다.');
   await refresh().catch(()=>report('저장했습니다. 목록 조회를 다시 시도해 주세요.',true));
  }};
 }
 async function drawPurchases(){
  const result=await rpc('erp_sales_list_purchases',{p_from:purchaseRange.from,p_to:purchaseRange.to});
  if(tab!=='purchases')return;
  const search=el('form','','app-authoring');
  const grid=el('div','','erp-fields');
  const from=field(grid,'purchase_from','구매일 시작','date',purchaseRange.from,[],true);
  const to=field(grid,'purchase_to','구매일 종료','date',purchaseRange.to,[],true);
  search.append(grid);
  supportSubmit(search,'구매 내역 조회',async()=>{
   Object.assign(purchaseRange,{from:from.value,to:to.value});
   await drawPurchases();report('');
  });
  body.replaceChildren(search);
  if(state.canWrite)body.append(btn('일반 구매 등록',purchaseEditor,true));
  body.append(el('p',`${productAutomation?'일반 구매':'구매'} ${result.total}건 · 합계 ${BigInt(result.total_amount).toLocaleString('ko-KR')}원`+
   (result.total>200?' · 최근 200건 표시':'') ,'erp-total'));
  if(!result.items.length)body.append(el('p',productAutomation?'등록된 일반 구매가 없습니다.':'등록된 구매가 없습니다.','message'));
  else body.append(table(['구매일','구분','구매처','품목·내역','결제 수단','금액','증빙'],result.items.map(row=>[
   row.purchased_on,Object.fromEntries(purchaseKinds)[row.purchase_kind],row.supplier,
   [row.item,row.description].filter(Boolean).join(' · '),Object.fromEntries(paymentMethods)[row.method],money(row.total_amount),row.evidence||'—'
  ])));
  if(productAutomation)await drawAccruals();
 }
 function purchaseEditor(){
  const edit=supportEditor('일반 구매 등록','purchase');
  if(!edit)return;
  const {f,grid,save}=edit;
  const date=datedField(grid,'구매일');
  const kind=field(grid,'purchase_kind','구분','select','expense',purchaseKinds,true);
  const supplier=field(grid,'supplier_id','등록된 공급처 (선택)','select','',options('parties',p=>p.active&&p.relationships.includes('supplier')));
  const merchant=field(grid,'merchant','구매처 이름','text','',[],true);
  merchant.maxLength=150;
  const sync=()=>{merchant.disabled=Boolean(supplier.value);merchant.required=!supplier.value;};
  supplier.addEventListener('change',sync);
  const item=field(grid,'item_id','품목 (선택)','select','',options('items',i=>i.active));
  const desc=field(grid,'description','구매 내역','text','',[],true);desc.maxLength=200;
  const method=field(grid,'method','결제 수단','select','company_card',paymentMethods,true);
  const amount=amountField(grid,'결제 금액 (원)');
  const evidence=field(grid,'note','영수증·결제 증빙 (선택)','text');evidence.maxLength=500;
  supportSubmit(f,'구매 저장',()=>save({date:date.value,purchase_kind:kind.value,supplier_id:supplier.value||null,
   merchant:merchant.value,item_id:item.value||null,description:desc.value,method:method.value,
   amount:Number(amount.value),note:evidence.value},drawPurchases));
  f.append(btn('닫기',clearEditor));
 }
 async function drawStock(){
  const data=await rpc('erp_sales_get_stock');
  if(tab!=='stock')return;
  body.replaceChildren(el('p','태장이 직접 보유하는 재고를 기록합니다. 공급처 직배송은 재고에 반영되지 않습니다.','help'));
  if(state.canWrite)body.append(btn('입출고 기록',stockEditor,true));
  body.append(el('h3','현재고'),table(['코드','품목','현재고','상태'],data.balances.map(r=>[
   r.code,r.name,r.quantity+' '+r.unit,r.active&&r.inventory_managed?'관리 중':'관리 중지'
  ])));
  body.append(el('h3','최근 입출고'),table(['날짜','품목','구분','수량','근거'],data.movements.map(r=>[
   r.moved_on,r.name,r.quantity>0?'입고':'출고',Math.abs(r.quantity)+' '+r.unit,r.reason
  ])));
 }
 function stockEditor(){
  const edit=supportEditor('입출고 기록','stock');
  if(!edit)return;
  const {f,grid,save}=edit;
  const date=datedField(grid,'입출고일');
  const item=field(grid,'stock_item','재고관리 품목','select','',
   options('items',i=>i.active&&i.inventory_managed&&i.kind!=='service'),true);
  const direction=field(grid,'direction','구분','select','in',[['in','입고'],['out','출고']],true);
  const quantity=field(grid,'quantity','수량','number','',[],true);
  quantity.min='0.001';quantity.max='1000000000';quantity.step='0.001';
  const note=field(grid,'note','기록 근거','text','',[],true);note.maxLength=500;
  supportSubmit(f,'입출고 저장',()=>save({date:date.value,item_id:item.value,
   quantity:Number(quantity.value)*(direction.value==='out'?-1:1),note:note.value},drawStock));
  f.append(btn('닫기',clearEditor));
 }
 let giftQuery='', giftOffset=0;
 async function drawGifts(){
  const query=giftQuery,offset=giftOffset;
  let records;
  try{records=await rpc('erp_sales_list_gift_dispatches',{p_query:query,p_offset:offset});}
  catch(error){
   if(tab==='gifts')body.replaceChildren(el('p',errorText(error),'message error'),btn('다시 조회',()=>void run(drawGifts)));
   return;
  }
  if(tab!=='gifts')return;
  const toolbar=el('div','','erp-actions');
  const search=el('form','','app-authoring erp-actions');
  const recipient=field(search,'gift_query','받는 분 검색','search',query);
  recipient.maxLength=200;
  supportSubmit(search,'조회',async()=>{giftQuery=recipient.value.trim();giftOffset=0;await drawGifts();});
  toolbar.append(search);
  if(state.canWrite)toolbar.append(btn('+ 발송 기록',()=>giftEditor(),true));
  body.replaceChildren(toolbar);
  if(!records.length)body.append(el('p','조회된 선물 발송 기록이 없습니다.','message'));
  else body.append(table(['발송일','받는 분','품목·수량',''],records.slice(0,50).map(record=>[
   record.sent_on,record.recipient,record.lines.map(line=>line.name+' '+line.quantity+' '+line.unit).join(' · '),
   btn(state.canWrite?'수정':'보기',()=>giftEditor(record))
  ])));
  const pages=el('div','','erp-actions');
  if(offset)pages.append(btn('이전',()=>{giftOffset=Math.max(0,offset-50);void run(drawGifts);}));
  if(records.length>50)pages.append(btn('다음',()=>{giftOffset=offset+50;void run(drawGifts);}));
  if(pages.childElementCount)body.append(pages);
 }
 function giftEditor(record){
  const parts=formStart(record?'선물 발송 기록':'선물 발송 등록');
  if(!parts)return;
  const {f,grid}=parts;
  const date=field(grid,'gift_sent_on','발송일','date',record?.sent_on||today(),[],true);
  const recipient=field(grid,'gift_recipient','받는 분','text',record?.recipient,[],true);
  recipient.maxLength=200;
  recipient.placeholder='거래처명 또는 받는 분 이름';
  const recipients=el('datalist');
  recipients.id='erp-gift-recipients';
  for(const name of new Set(state.parties.filter(party=>party.active&&party.relationships.includes('customer')).map(party=>party.name))) {
   recipients.append(new Option(name));
  }
  recipient.setAttribute('list',recipients.id);
  grid.append(recipients);
  const id=record?.id||crypto.randomUUID();
  const rows=el('fieldset','','app-form-section');
  rows.disabled=!state.canWrite;
  rows.append(el('legend','발송 품목'));
  const lines=[];
  const add=btn('+ 품목 추가',()=>appendLine());
  function appendLine(line={}){
   const row=el('div','','erp-fields erp-line');
   const choices=options('items',item=>item.kind==='product'&&item.active);
   if(line.item_id&&!choices.some(([key])=>key===line.item_id))choices.push([line.item_id,line.name]);
   const item=field(row,'gift_item','품목','select',line.item_id||'',choices,true);
   const qty=field(row,'gift_quantity','수량','number',line.quantity??1,[],true);
   qty.min='0.001';qty.step='0.001';qty.max='1000000';
   const showUnit=()=>{
    const unit=state.items.find(entry=>entry.id===item.value)?.unit||line.unit;
    qty.closest('label').querySelector('span').textContent=unit?'수량 ('+unit+')':'수량';
   };
   item.addEventListener('change',showUnit);showUnit();
   const detail={row,item,qty};
   const remove=btn('품목 제거',()=>{
    if(lines.length===1)return;
    lines.splice(lines.indexOf(detail),1);row.remove();f.dataset.dirty='true';refresh();
   });
   detail.remove=remove;
   lines.push(detail);row.append(remove);rows.insertBefore(row,add);
   refresh();
  }
  function refresh(){
   add.disabled=lines.length>=20;
   for(const line of lines)line.remove.disabled=lines.length===1;
  }
  rows.append(add);f.append(rows);
  for(const line of record?.lines||[{}])appendLine(line);
  add.addEventListener('click',()=>f.dataset.dirty='true');
  if(state.canWrite)supportSubmit(f,'발송 기록 저장',async()=>{
   await rpc('erp_sales_save_gift_dispatch',{p_id:id,p_revision:record?.revision||0,p_sent_on:date.value,
    p_recipient:recipient.value,p_lines:lines.map(({item,qty})=>({item_id:item.value,quantity:qty.value}))});
   f.dataset.dirty='false';clearEditor();giftOffset=0;giftQuery='';await drawGifts();report('발송 기록을 저장했습니다.');
  });
  f.append(btn('닫기',clearEditor));
 }
 const adjustmentLabels={cancel_order:'배송 전 취소',return_goods:'반품',service_change:'용역 매출 조정',
  sales_change:'확정 매출 조정',commission_change:'지급 영업비 조정'};
 const adjustmentActions={approve:'승인',reject:'반려',recall:'공급처 회수 확인',refund:'실제 환불 기록'};
 const serviceRefundHelp='승인 감액과 확인된 초과입금 중 적은 금액까지 실제 고객 환불을 수동으로 기록합니다. 자동 송금은 없습니다.';
 const refundLimitHelp='용역 조정 승인 후 매출 증액이나 입금 취소로 실제 환불 가능액이 남은 예정액보다 줄어들 수 있습니다. 환불 기록 전에 현재 초과입금을 확인하세요.';
 function adjustmentEffect(kind,commissionAction,events=null){
  if(kind==='service_change'||kind==='sales_change'){
   const decision=events?.find(event=>['approve','reject'].includes(event.action));
   if(decision?.action==='reject')return '반려된 조정은 잔액에 반영되지 않습니다.';
   if(decision?decision.sales_delta!=null:amountAdjustments)return '승인한 매출을 기준으로 미수금·초과 수금을 다시 계산합니다. 원거래와 입금 이력은 보존됩니다.';
  }
  if(kind==='cancel_order'||kind==='return_goods')return '취소·반품 승인액은 미수금에, 실제 환불은 순수금에 반영됩니다.';
  if(kind==='commission_change'&&commissionAction==='offset')return '승인된 상계액은 같은 영업자의 다음 지급 승인에 적용됩니다.';
  return '금액과 승인 이력을 보관합니다. 수금·미수금·지급액은 자동 변경되지 않습니다.';
 }

 const commissionActions=[['offset','다음 영업비에서 상계'],['return','별도 반환'],['difference','차액 조정'],['waive','면제']];
 function drawAdjustments(sale,refreshReceipts){
  const panel=el('section','','app-form-section');
  const content=el('div');
  const preview=el('div');
  const previewButton=btn('정산 잔액 미리보기',()=>void run(async()=>{
   const receipt=await rpc('erp_sales_get_receipts',{p_sale_id:sale.id});
   renderReconciliationPreview(preview,sale,receipt);
  }));
  previewButton.hidden=true;
  const show=btn('취소·반품·조정 조회',()=>void run(async()=>{
   const rows=await rpc('erp_sales_list_adjustments',{p_sale_id:sale.id});
   show.hidden=true;render(rows);
  }));
  panel.append(el('h4','취소·반품·조정'),show,previewButton,content,preview);
  editor.append(panel);
  function render(rows){
   previewButton.hidden=false;
   preview.replaceChildren();
   content.replaceChildren();
   const switchForm=factory=>{
    if(content.querySelector('form[data-dirty="true"]')&&!window.confirm('저장하지 않은 조정 입력을 닫을까요?'))return;
    content.querySelector('form')?.remove();
    const form=factory();
    content.append(form);
    form.tabIndex=-1;
    form.focus();
   };
   if(state.canWrite)content.append(btn('조정 요청 작성',()=>switchForm(()=>requestForm(rows))));
   for(const row of rows){
    const box=el('section','','app-form-section');
    const decision=row.events.find(event=>['approve','reject'].includes(event.action));
    const refunded=row.events.filter(e=>e.action==='refund').reduce((sum,e)=>sum+e.amount,0);
    const planned=row.detail.refund_plan||0;
    const stateLabel=decision?.action==='approve'?'승인':decision?.action==='reject'?'반려':'검토 대기';
    box.append(el('h5',adjustmentLabels[row.kind]+' · '+stateLabel),
     el('p',row.requested_on+' · '+row.reason,'help'));
    if(row.kind==='return_goods'){
     const line=(sale.lines||[]).find(item=>item.id===row.detail.line_id);
     box.append(el('p',line?'부분 반품 · '+line.item_snapshot.name+' '+row.detail.quantity:'전체 반품','help'),
      el('p','반품 승인 요청액 '+money(row.detail.credit_amount),'help'));
    }
    if(row.kind==='commission_change'){
     box.append(el('p',Object.fromEntries(commissionActions)[row.detail.commission_action]+' · '+money(row.detail.amount),'help'));
    }else if(row.detail.amount!=null){
     box.append(el('p','원거래 매출 '+money(row.before.total_amount)+' · 요청한 매출 '+money(row.detail.amount),'help'));
    }
    if(decision?.sales_delta!=null)box.append(el('p','잔액 반영 완료','help'));
    box.append(el('p',adjustmentEffect(row.kind,row.detail.commission_action,row.events),'help'));
    if(planned)box.append(el('p','환불 예정 '+money(planned)+' · 실제 환불 '+money(refunded),'help'));
    if(row.events.length)box.append(table(['일자','처리','금액','근거'],row.events.map(event=>[
     event.recorded_on,adjustmentActions[event.action],event.amount===null?'—':money(event.amount),event.note
    ])));
    if(state.canWrite&&state.canConfirm){
     const actions=!decision?['approve','reject']:decision.action==='approve'?[
      ...(row.kind==='return_goods'&&!row.events.some(e=>e.action==='recall')?['recall']:[]),
      ...(planned>refunded?['refund']:[])
     ]:[];
     for(const action of actions)box.append(btn(adjustmentActions[action],()=>switchForm(()=>eventForm(rows,row,action))));
    }
    content.append(box);
   }
  }
  function requestForm(rows){
   const f=el('form','','app-authoring');
   const grid=el('div','','erp-fields');
   const kinds=sale.kind==='product'?['cancel_order','return_goods','sales_change']:['service_change'];
   if(sale.agent_id)kinds.push('commission_change');
   const kind=field(grid,'adjustment_kind','구분','select',kinds[0],kinds.map(key=>[key,adjustmentLabels[key]]),true);
   const line=field(grid,'return_line','반품 품목','select','',
    [['','전체 반품'],...sale.lines.map(item=>[item.id,item.item_snapshot.name+' · '+item.quantity])]);
   const quantity=field(grid,'return_quantity','부분 반품 수량','number','');
   quantity.min='0.001';quantity.step='0.001';
   const credit=field(grid,'credit_amount','반품 매출 차감액 (원)','number','');
   credit.min='1';credit.step='1';credit.max=String(sale.total_amount);
   const refund=field(grid,'refund_plan','환불 예정액 (원)','number','0');refund.step='1';
   const refundNotice=el('p',serviceRefundHelp,'help');
   const amount=amountField(grid,'조정 후 매출 (원)','0');
   const commission=field(grid,'commission_action','지급 영업비 처리','select','offset',commissionActions);
   const reason=field(grid,'adjustment_reason','요청 사유','text','',[],true);reason.maxLength=500;
   const effect=el('p','','help');
   const toggle=(input,visible,required=false)=>{
    input.closest('label').hidden=!visible;input.disabled=!visible;input.required=visible&&required;
   };
   function sync(){
    const returns=kind.value==='return_goods';
    const productAction=returns||kind.value==='cancel_order';
    refundNotice.hidden=kind.value!=='service_change';
    toggle(line,returns);toggle(quantity,returns&&Boolean(line.value),true);
    toggle(credit,returns,true);toggle(refund,productAction||kind.value==='service_change',true);toggle(amount,!productAction,true);
    toggle(commission,kind.value==='commission_change',true);
    amount.closest('label').querySelector('span').textContent=kind.value==='commission_change'?'영업비 조정액 (원)':'조정 후 매출 (원)';
    effect.textContent=adjustmentEffect(kind.value,commission.value);
   }
   kind.addEventListener('change',sync);line.addEventListener('change',sync);commission.addEventListener('change',sync);sync();
   f.append(grid,effect,refundNotice);
   const id=crypto.randomUUID();
   supportSubmit(f,'조정 요청 저장',async()=>{
    const returns=kind.value==='return_goods';
    const productAction=returns||kind.value==='cancel_order';
    const updated=await rpc('erp_sales_request_adjustment',{p_sale_id:sale.id,p_request_id:id,
     p_kind:kind.value,p_reason:reason.value,p_detail:{
      line_id:returns?line.value||null:null,quantity:returns&&line.value?Number(quantity.value):null,
      credit_amount:returns?Number(credit.value):null,refund_plan:productAction||kind.value==='service_change'?Number(refund.value):0,amount:productAction?null:Number(amount.value),
      commission_action:kind.value==='commission_change'?commission.value:null
     }});
    render(updated);report('조정 요청을 저장했습니다.');
    if(tab==='adjustments')await drawAdjustmentQueue().catch(()=>report('조정 요청을 저장했습니다. 조정 대기 조회를 다시 눌러 주세요.',true));
   });
   f.append(btn('닫기',()=>{if(f.dataset.dirty!=='true'||window.confirm('입력을 닫을까요?'))render(rows);}));
   return f;
  }
  function eventForm(rows,row,action){
   const f=el('form','','app-authoring');
   const grid=el('div','','erp-fields');
   const date=datedField(grid,'처리일');
   const note=field(grid,'event_note','처리 근거','text','',[],true);note.maxLength=500;
   const amount=action==='refund'?amountField(grid,'실제 환불액 (원)'):null;
   f.append(el('h5',adjustmentActions[action]),grid,el('p',adjustmentEffect(row.kind,row.detail.commission_action,row.events),'help'));
   if(row.kind==='service_change'&&row.detail.refund_plan>0&&action!=='reject'){
    const remaining=row.detail.refund_plan-row.events.filter(event=>event.action==='refund').reduce((sum,event)=>sum+Number(event.amount),0);
    f.append(el('p','남은 환불 예정액 '+money(remaining)+' · '+serviceRefundHelp,'help'));
    if(amount){
     const balance=el('p','','help');
     balance.setAttribute('role','status');
     const refreshBalance=async()=>{
      balance.textContent='현재 초과입금 조회 중';
      amount.max='0';
      try{
       const receipt=await rpc('erp_sales_get_receipts',{p_sale_id:sale.id});
       if(receipt.overpaid==null||!Number.isFinite(Number(receipt.overpaid)))throw new Error();
       const limit=Math.min(remaining,Number(receipt.overpaid));
       amount.max=String(limit);
       balance.textContent='현재 초과입금 '+money(receipt.overpaid)+' · 환불 기록 가능액 '+money(limit);
      }catch{balance.textContent='초과입금을 확인하지 못했습니다. 다시 조회해 주세요.';}
     };
     const reload=btn('초과입금 다시 조회',()=>void run(refreshBalance));
     f.append(el('p',refundLimitHelp,'help'),balance,reload);
     void run(refreshBalance);
    }
   }
   const id=crypto.randomUUID();
   supportSubmit(f,'처리 저장',async()=>{
    const applies=amountAdjustments&&action==='approve'&&['service_change','sales_change'].includes(row.kind);
    const params={p_sale_id:sale.id,p_adjustment_id:row.id,p_request_id:id,p_on:date.value,p_note:note.value};
    const updated=await rpc(applies?'erp_sales_approve_amount_adjustment':'erp_sales_record_adjustment_event',
     applies?params:{...params,p_action:action,p_amount:amount?Number(amount.value):null});
    render(updated);report('처리 내역을 저장했습니다.');
    if(tab==='adjustments')await drawAdjustmentQueue().catch(()=>report('처리 내역을 저장했습니다. 조정 대기 조회를 다시 눌러 주세요.',true));
    if(action==='approve'||action==='refund'){
     try{
      await refreshReceipts();
      if(tab==='receivables')await drawReceivables();
     }catch{report('처리 내역을 저장했습니다. 수금·미수금 조회를 다시 열어 주세요.',true);}
    }
   });
   f.append(btn('닫기',()=>{if(f.dataset.dirty!=='true'||window.confirm('입력을 닫을까요?'))render(rows);}));
   return f;
  }
 }
 function renderReconciliationPreview(host,sale,receipt){
  const form=el('form','','app-authoring');
  const grid=el('div','','erp-fields');
  const refunded=Number(receipt.refunded);
  const received=Number(receipt.received);
  const net=Number(receipt.net_received);
  const revised=amountField(grid,'검수용 조정 후 매출 (원)','0');
  revised.value=String(receipt.effective_total??sale.total_amount);
  const refund=amountField(grid,'검수용 추가 환불 (원)','0');
  refund.value='0';
  refund.max=String(Math.max(0,net));
  let nextFee,offset;
  if(sale.agent_id){
   nextFee=amountField(grid,'검수용 다음 영업비 (원)','0');
   offset=amountField(grid,'검수용 영업비 상계액 (원)','0');
   nextFee.value='0';
   offset.value='0';
  }
  const output=el('div','','erp-total');
  output.setAttribute('aria-live','polite');
  form.append(el('h5','정산 잔액 검수'),
   el('p','입력한 금액은 미리보기에만 사용됩니다. 원장 반영 기준을 확인하는 화면입니다.','help'),
   el('p','원매출 '+money(sale.total_amount)+' · 실제 수금 '+money(received)+' · 실제 환불 '+money(refunded),'help'),
   grid,output,btn('미리보기 닫기',()=>host.replaceChildren()));
  form.addEventListener('submit',event=>event.preventDefault());
  form.addEventListener('input',calculate);
  host.replaceChildren(form);
  calculate();

  function calculate(){
   if(offset)offset.max=String(Number(nextFee.value)||0);
   if(net<0){
    output.textContent='실제 환불이 현재 수금 기록을 초과합니다. 입금 정정 내역을 확인해 주세요.';
    return;
   }
   if(!form.checkValidity()){
    output.textContent='원 단위 금액을 확인해 주세요. 추가 환불은 현재 순수금, 상계는 다음 영업비를 초과할 수 없습니다.';
    return;
   }
   const projectedNet=net-Number(refund.value);
   const difference=Number(revised.value)-projectedNet;
   output.replaceChildren(el('p','예상 순수금 '+money(projectedNet)+' · 예상 미수금 '+money(Math.max(0,difference))+
    ' · 예상 초과 수금 '+money(Math.max(0,-difference))));
   if(offset)output.append(el('p','상계 후 예상 영업비 '+money(Number(nextFee.value)-Number(offset.value))));
  }
 }
 async function drawCloseReview(host){
  const groups=[
   ...(adjustmentQueue?[{label:'승인 대기',rpc:'erp_sales_list_pending_adjustments',tab:'adjustments',stage:'approval'}]:[]),
   ...(payoutQueue?[{label:'지급 대기',rpc:'erp_sales_list_pending_payouts',tab:'payouts'}]:[]),
   ...(adjustmentFollowups?[{label:'회수·환불 대기',rpc:'erp_sales_list_pending_followups',tab:'adjustments',stage:'followups'}]:[])
  ];
  if(!groups.length)return;
  host.replaceChildren(el('h4','현재 처리 대기'),el('p','전체 기간에 남아 있는 업무입니다. 각 목록에서 건별 내용을 확인하세요.','help'));
  const results=await Promise.allSettled(groups.map(group=>rpc(group.rpc)));
  if(!host.isConnected)return;
  host.append(table(['업무','대기 건수',''],groups.map((group,index)=>{
   const view=btn('목록',()=>{
    if(!clearEditor())return;
    if(group.tab==='payouts')Object.assign(payoutFilters,{kind:'',overdue:false});
    else {adjustmentKind='';adjustmentStage=group.stage;}
    root.querySelector('#erp-tab-'+group.tab)?.click();
   });
   view.setAttribute('aria-label',group.label+' 목록');
   return [group.label,results[index].status==='fulfilled'?results[index].value.total+'건':'조회 실패',view];
  })));
  if(results.some(result=>result.status==='rejected'))host.append(el('p','일부 대기 현황을 불러오지 못했습니다. 새로 조회하거나 각 목록에서 확인하세요.','message error'));
  host.append(btn('대기 현황 새로 조회',()=>void run(()=>drawCloseReview(host))));
 }
 async function drawMonthClose(){
  const result=await rpc('erp_sales_get_month_close',{p_month:closeMonth+'-01'});
  if(tab!=='close')return;
  const search=el('form','','app-authoring');
  const grid=el('div','','erp-fields');
  const month=field(grid,'close_month','조회 월','month',closeMonth,[],true);
  search.append(grid);
  supportSubmit(search,'마감 이력 조회',async()=>{if(clearEditor()){closeMonth=month.value;await drawMonthClose();report('');}});
  body.replaceChildren(search,el('p',closeMonth+' · '+(result.closed?'마감됨':'열림'),'erp-total'),
   el('p','월 매출 합계는 확정 매출 기준입니다. 매출은 매출일, 입금·지급·증빙·조정은 해당 기록일의 월에 잠깁니다. 후속 거래는 해당 월에 기록할 수 있습니다.','help'));
  if(result.current_positions){const p=result.current_positions;body.append(el('p','선택 월 매출의 현재 현황 · 원매출 '+money(p.sales)+' · 조정 후 '+money(p.effective_sales)+' · 미수금 '+money(p.receivables)+' · 자동 연결 공급처 미지급 '+money(p.supplier_unpaid)+' · 자동 연결 영업비 미지급 '+money(p.commission_unpaid),'erp-total'));}
  if(result.accruals)body.append(el('p','연결 매입 공급가액 '+money(result.accruals.purchase_supply)+' · 매입 부가세 '+money(result.accruals.purchase_tax)+' · 영업비 예정 '+money(result.accruals.commission_amount),'erp-total'));
  const review=adjustmentQueue||payoutQueue||adjustmentFollowups?el('section','','app-form-section erp-month-review'):null;
  if(review)body.append(review);
  if(state.canWrite&&state.canConfirm)body.append(btn(result.closed?'예외 해제':'월 마감 처리',()=>{
   const parts=formStart(result.closed?'월 마감 예외 해제':'월 마감');
   if(!parts)return;
   const {f,grid}=parts;
   const note=field(grid,'close_reason','처리 사유','text','',[],true);note.maxLength=500;
   const id=crypto.randomUUID();
   supportSubmit(f,'마감 상태 저장',async()=>{
    await rpc('erp_sales_set_month_close',{p_month:closeMonth+'-01',p_request_id:id,p_closed:!result.closed,
     p_expected_closed:result.closed,p_reason:note.value});
    f.dataset.dirty='false';clearEditor();
    await drawMonthClose().catch(()=>{report('저장했습니다. 마감 이력을 다시 조회해 주세요.',true);});
   });
   f.append(btn('닫기',clearEditor));
  }));
  if(result.events.length)body.append(table(['처리','일시','사유'],result.events.map(row=>[
   row.closed?'마감':'예외 해제',new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Seoul'}).format(new Date(row.created_at)),row.reason
  ])));
  if(review)await drawCloseReview(review);
 }
 function draw(){if(!body)return;body.classList.toggle('erp-review-list',['sales','receivables'].includes(tab));body.replaceChildren();if(tab==='parties')drawMasters();else if(tab==='items')drawItems();else if(tab==='contracts')drawContracts();else if(tab==='sales')void run(loadSales);else if(tab==='receivables')void run(drawReceivables);else if(tab==='payouts')void run(drawPayoutQueue);else if(tab==='adjustments')void run(drawAdjustmentQueue);else if(tab==='purchases')void run(drawPurchases);else if(tab==='stock')void run(drawStock);else if(tab==='gifts')void run(drawGifts);else void run(drawMonthClose);}
 // Only reuse positive feature probes. Bootstrap still checks access and loads
 // current master records on every visit. Never retain balances or permissions.
 const featureLifetime=60_000;
 let features;
 function featureChecks(owner,actor){
  const now=performance.now();
  if(!actor){
   features=null;
   return new Set();
  }
  if(!features||features.owner!==owner||features.actor!==actor||now>=features.until){
   features={owner,actor,until:now+featureLifetime,available:new Set()};
  }
  return features.available;
 }
 async function open(view){if(!allowed())return;payoutBack=null;
  const owner=window.TaejangApp,actor=owner.getSession?.()?.user?.id;
  const available=featureChecks(owner,actor);
  if(tab!=='contracts')salesTab=tab;
  tab=view==='contracts'?'contracts':salesTab;const generation=++epoch;const main=document.getElementById('dashboard-main');if(!main)return;root=el('section','','erp-sales');status=el('p','불러오는 중입니다.','message');status.setAttribute('role','status');status.tabIndex=-1;root.append(el('h2',view==='contracts'?'용역 계약·월 매출':'매출·정산',view==='contracts'?'':'sr-only'),status);main.replaceChildren(root);
  try{
   const failedChecks=[];
   const readyCheck=async(rpcName,label)=>{
    if(available.has(rpcName))return true;
    try{
     const ready=await rpc(rpcName);
     if(ready===true)available.add(rpcName);
     return ready;
    }catch(error){
     if(!/PGRST202|does not exist|Could not find the function/.test(String(error?.code)+' '+String(error?.message)))failedChecks.push(label);
     return false;
    }
   };
   const [bootstrap,ready,purchasingReady,adjustmentsReady,queueReady,monthLookupReady,adjustmentQueueReady,followupsReady,amountReady,productReady,settlementReady]=await Promise.all([
    rpc('erp_sales_bootstrap'),
    readyCheck('erp_sales_phase2_ready','미수금·지급'),
    readyCheck('erp_sales_phase3_ready','구매·매입·재고'),
    readyCheck('erp_sales_adjustments_ready','거래 조정·월 마감'),
    readyCheck('erp_sales_payout_queue_ready','지급 대기'),
    readyCheck('erp_sales_contract_month_ready','용역 계약 월 매출'),
    readyCheck('erp_sales_adjustment_queue_ready','조정 대기'),
    readyCheck('erp_sales_adjustment_followups_ready','조정 후속 처리'),
    readyCheck('erp_sales_amount_adjustments_ready','금액 조정'),
    readyCheck('erp_sales_product_automation_ready','상품 판매 자동 연결'),
    readyCheck('erp_sales_settlement_automation_ready','정산 자동 연결')
   ]);
   if(generation!==epoch||window.TaejangApp!==owner||owner.getSession?.()?.user?.id!==actor||!allowed())return;
   state=bootstrap;
   phase2=ready===true;
   phase3=purchasingReady===true;
   phase4=adjustmentsReady===true;
   amountAdjustments=phase4&&amountReady===true;
   payoutQueue=ready===true&&queueReady===true;
   productAutomation=productReady===true;
   settlementAutomation=productAutomation&&settlementReady===true;
   contractMonthLookup=monthLookupReady===true;
   adjustmentQueue=phase4&&adjustmentQueueReady===true;
   adjustmentFollowups=adjustmentQueue&&followupsReady===true;
   if(!adjustmentFollowups)adjustmentStage='approval';
   if(!adjustmentQueue&&tab==='adjustments')tab='sales';
   const target=new URLSearchParams(window.location.search).get('compensation');
   compensationId=view!=='contracts'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(target)?target.toLowerCase():null;
   if(compensationId&&payoutQueue)tab='payouts';
   if(!payoutQueue&&tab==='payouts')tab='sales';
   if(!phase4&&tab==='close')tab='sales';
   if(!phase3&&['purchases','stock'].includes(tab))tab='sales';
   if(!phase2&&tab==='receivables')tab='sales';const tabs=el('div','','erp-tabs');tabs.setAttribute('role','tablist');body=el('div','','erp-body');body.id='erp-sales-panel';if(view!=='contracts'){body.setAttribute('role','tabpanel');body.setAttribute('aria-labelledby','erp-tab-'+tab);}editor=el('section','','erp-editor');
   billing=null;
   if(view==='contracts'){
    const params=new URL(location.href).searchParams;
    const companyId=params.get('serviceCompany'),month=params.get('serviceMonth'),step=Number(params.get('billingStep'));
    if([4,5].includes(step)&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)&&state.documentCompanies?.some(c=>c.id===companyId)){
     contractMonth=month;billing={companyId,step};
    }
   }
   const salesViews=[
    ['sales','매출·판매'],['receivables','미수금',phase2],['payouts','지급 대기',payoutQueue],
    ['purchases','구매·매입',phase3],['stock','재고',phase3],['adjustments','조정 대기',adjustmentQueue],
    ['parties','거래처·영업자'],['items','품목·서비스'],['gifts','선물 발송'],['close','월 마감',phase4]
   ];
   if(view!=='contracts')for(const [key,label,visible=true] of salesViews){
    if(!visible)continue;
    const button=btn(label,()=>selectSalesTab(key));
    button.id='erp-tab-'+key;
    button.setAttribute('role','tab');button.setAttribute('aria-controls',body.id);
    button.tabIndex=tab===key?0:-1;button.setAttribute('aria-selected',String(tab===key));tabs.append(button);
   }
   tabs.addEventListener('keydown',event=>{const buttons=[...tabs.querySelectorAll('button')];const i=buttons.indexOf(document.activeElement);if(i<0)return;const index=event.key==='Home'?0:event.key==='End'?buttons.length-1:event.key==='ArrowRight'?(i+1)%buttons.length:event.key==='ArrowLeft'?(i+buttons.length-1)%buttons.length:null;if(index===null)return;event.preventDefault();buttons[index].focus();buttons[index].click();if(buttons[index].getAttribute('aria-selected')!=='true')buttons[i].focus();});
   editorDialog=el('dialog','','erp-editor-dialog');
   editorDialog.setAttribute('aria-labelledby','erp-editor-dialog-title');
   dialogStatus=el('p','','message');dialogStatus.setAttribute('role','status');dialogStatus.hidden=true;
   editorDialog.append(dialogStatus,editor);
   editorDialog.addEventListener('close',event=>{
    if(event.target===editorDialog&&(tab==='sales'||billing)&&allowed()&&root.isConnected)
     body.querySelector('.erp-progress')?.refresh();
   });
   editorDialog.addEventListener('cancel',event=>{
    event.preventDefault();
    if(busy)return;
    if(payoutBack){payoutBack();return;}
    const close=editor.querySelector('[data-erp-editor-close]');
    if(close)close.click();else clearEditor();
   });
   if(failedChecks.length){
    const recovery=el('div');
    const warning=el('p','일부 기능의 상태를 확인하지 못했습니다: '+failedChecks.join(', ')+'.','message error');
    warning.setAttribute('role','status');
    recovery.append(warning,btn('기능 상태 다시 확인',()=>{if(!busy&&clearEditor())void open(view);}));
    root.append(recovery);
   }
   if(view!=='contracts')root.append(tabs);
   root.append(body,editorDialog);report('');draw();
  }catch(e){if(generation!==epoch)return;features=null;report(errorText(e,'목록을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.'),true);root.append(btn('다시 조회',()=>void open(view)));}
 }
 function scrub(){features=null;if(root?.isConnected&&!allowed()){epoch++;state=null;root.replaceChildren(el('p','접근 권한을 다시 확인해 주세요.','message error'));}}
 for(const event of ['taejang-capabilities-ready','taejang-menu-authority-changed','taejang-app-ready'])document.addEventListener(event,scrub);
 window.TaejangErpSales={open,hasUnsavedChanges:()=>Boolean(root?.isConnected&&editor?.querySelector('form[data-dirty="true"],form[data-retained-item-dirty="true"]'))};
})();
