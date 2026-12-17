/* The ERP owns auth/navigation. Logistics owns only its workspace and document. */
import './logistics-core.js';
import {inbox,fromInquiry,members,topups} from './logistics-site.mjs';
import { printErpPdf } from './erp-pdf.mjs';
const C=window.TaejangLogisticsCore;
const money=n=>Number(n||0).toLocaleString('ko-KR')+'원';
const el=(tag,value='',cls='')=>{const n=document.createElement(tag);n.textContent=value;if(cls)n.className=cls;return n;};
let root,status,content,tabs,state,quote,confirmed=null,tab='quote',customer='',query='',page=0,busy=false,epoch=0,dirty=false,settingsDirty=false,pending=null,sessionOwner='',customerSearch='',walletDirty=false,quoteReturn=null;
const app=()=>window.TaejangApp;
const permitted=()=>C.allowed(app());
const actor=()=>app()?.getAccessContext?.()?.id||'';
const pendingKey=()=>`taejang-logistics-pending-v1:${actor()}`;
const clone=C.copy;
const draftKey=()=>`taejang-logistics-quote-drafts-v1:${actor()}`;
let activeDraft=null;
function readDrafts(){
 const raw=sessionStorage.getItem(draftKey());
 const drafts=raw?JSON.parse(raw):[];
 if(!Array.isArray(drafts))throw Error('Invalid local drafts');
 return drafts;
}
function storeDrafts(drafts){if(drafts.length)sessionStorage.setItem(draftKey(),JSON.stringify(drafts));else sessionStorage.removeItem(draftKey());}
function removeDraft(id){storeDrafts(readDrafts().filter(item=>item.id!==id));}
function saveDraft(){
 if(!permitted()||!actor()||confirmed||pending)return;
 try{
  const drafts=readDrafts(),id=activeDraft||crypto.randomUUID(),others=drafts.filter(item=>item.id!==id);
  if(others.length>=20){report('임시 견적은 최대 20개입니다. 쓰지 않는 초안을 먼저 버리세요.',true);return;}
  storeDrafts([{id,savedAt:new Date().toISOString(),quote:clone(quote)},...others]);
  activeDraft=id;dirty=false;render();report('임시 저장했습니다. 거래 내역과 고객 화면에는 표시되지 않습니다.');
 }catch{report('임시 저장에 실패했습니다. 입력은 현재 화면에 남아 있습니다.',true);}
}
function openDraft(item){
 if(!permitted()||pending)return;
 if(dirty&&!confirm('저장하지 않은 변경을 버리고 이 초안을 불러올까요?'))return;
 activeDraft=item.id;quote=clone(item.quote);customer=quote.customerId;confirmed=null;quoteReturn=null;dirty=false;render();
 report('임시 견적을 불러왔습니다.');
}
function discardDraft(item){
 if(!permitted()||pending||!confirm('이 임시 견적만 버릴까요? 거래 내역과 충전금은 변경되지 않습니다.'))return;
 try{
  removeDraft(item.id);
  if(activeDraft===item.id){dirty=false;newQuote();}else render();
  report('임시 견적을 버렸습니다.');
 }catch{report('임시 견적을 버리지 못했습니다.',true);}
}
function renderDrafts(target){
 const panel=el('section','','lg-panel lg-no-print'),heading=el('h3','임시 견적');
 panel.append(heading,el('p','이 계정의 현재 브라우저 탭에만 저장됩니다. 다른 기기와 공유되지 않으며, 탭을 닫으면 사라질 수 있습니다.','lg-help'));
 let drafts=[];
 try{drafts=readDrafts();}catch{panel.append(el('p','임시 저장 공간을 읽지 못했습니다.','lg-help'));}
 if(drafts.length){
  const list=el('ul');
  for(const item of drafts){
   const row=el('li'),actions=el('div','','lg-actions');
   const name=state.customers.find(c=>c.id===item.quote.customerId)?.name||'고객 미선택';
   const date=new Date(item.savedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
   const open=button('불러오기',()=>openDraft(item)),discard=button('초안 버리기',()=>discardDraft(item));
   open.disabled=discard.disabled=!!pending;
   open.setAttribute('aria-label',name+' '+date+' 임시 견적 불러오기');
   discard.setAttribute('aria-label',name+' '+date+' 임시 견적 버리기');
   actions.append(el('span',name+' · '+date+(item.id===activeDraft?' · 작성 중':'')),open,discard);row.append(actions);list.append(row);
  }
  panel.append(list);
 }
 target.append(panel);
}
let cancelPrint, reviewDialog, reviewOpener, reviewListStale;
let balanceStale=false;
let walletHistoryDraft=null;
let storageData, storageDraft, storageDirty=false, storageView={released:false,page:0};
function report(text,error=false,nearWallet=false){
 if(!root?.isConnected)return;
 const feedback=root.querySelector('dialog[open] [data-customer-feedback],dialog[open] [data-quote-review-feedback]')||(nearWallet&&root.querySelector('[data-wallet-feedback]'))||status;
 if(feedback&&feedback!==status){status.textContent='';status.hidden=true;}
 feedback.textContent=text;feedback.className='lg-status'+(error?' error':'');feedback.hidden=!text;
}
function message(error){const m=String(error?.message||error);const codes={TOPUP_PENDING:'진행 중인 홈페이지 충전 신청이 있습니다. 충전 관리에서 확인하세요.',LOGISTICS_FORBIDDEN:'이 메뉴는 부서팀장급 이상만 사용할 수 있습니다.',LOGISTICS_CONFLICT:'다른 직원이 변경했습니다. 입력은 보존했습니다. 새로고침 후 확인하세요.',LOGISTICS_FUNDS:'충전금이 부족합니다. 입금 확인 후 충전하세요.',LOGISTICS_DUPLICATE_CHARGE:'이미 차감한 견적입니다.',LOGISTICS_REVERSED:'이미 정정된 거래입니다.',LOGISTICS_REQUEST_REUSE:'저장 요청이 기존 기록과 다릅니다. 담당자에게 확인하세요.',LOGISTICS_CUSTOMER:'고객을 선택하거나 등록하세요.',LOGISTICS_INVALID:'입력값을 확인하세요.',LOGISTICS_DUPLICATE_CUSTOMER:'같은 이름의 고객이 이미 등록되어 있습니다.'};
 if(error?.code==='PGRST202'||/does not exist|Could not find the function/.test(m))return '물류 데이터 준비 전입니다. 운영 적용 후 사용할 수 있습니다.';
 return Object.entries(codes).find(([key])=>m.includes(key))?.[1]||'처리 결과를 확인하지 못했습니다. 입력은 보존했습니다.';
}
function button(label,fn,primary=false){const n=el('button',label,'lg-btn'+(primary?' lg-primary':''));n.type='button';n.addEventListener('click',()=>{if(!busy)void fn();});return n;}
function field(parent,label,value,onchange,{type='text',options=null,min=0,max=null,step='1'}={}){
 const wrap=el('label');wrap.append(el('span',label));const n=el(options?'select':'input');
 if(options)options.forEach(([v,t])=>n.append(new Option(t,v)));else{n.type=type;if(type==='number'){n.min=String(min);n.step=step;if(max!==null)n.max=String(max);}}
 if(type==='checkbox')n.checked=!!value;else n.value=value??'';
 n.setAttribute('aria-label',label);n.addEventListener(options||type==='checkbox'?'change':'input',()=>onchange(type==='checkbox'?n.checked:n.value,n));wrap.append(n);parent.append(wrap);return n;
}
function section(parent,no,title){const n=el('section','','lg-section');const h=el('h3');h.append(el('span',no,'lg-no'),document.createTextNode(title));n.append(h);parent.append(n);return n;}
function table(headers,rows){const wrap=el('div','','lg-table-wrap'),t=el('table'),thead=el('thead'),h=el('tr'),body=el('tbody');headers.forEach(x=>h.append(el('th',x)));thead.append(h);rows.forEach(row=>{const tr=el('tr');row.forEach(x=>{const td=el('td');td.append(x instanceof Node?x:document.createTextNode(String(x??'—')));tr.append(td);});body.append(tr);});t.append(thead,body);wrap.append(t);return wrap;}
async function read({selectedCustomer=customer,search=query,pageIndex=page}={}){const generation=epoch,owner=actor();if(!permitted())throw Error('LOGISTICS_FORBIDDEN');const data=await app().rpc('get_logistics_workspace',{p_customer_id:selectedCustomer||null,p_query:search,p_page:pageIndex});if(generation!==epoch||owner!==actor()||!permitted()||!root?.isConnected)throw Error('LOGISTICS_FORBIDDEN');state=data;balanceStale=false;return data;}
function persistPending(){if(pending)sessionStorage.setItem(pendingKey(),JSON.stringify(pending));else sessionStorage.removeItem(pendingKey());}
function applyResult(action,result){
 if(action==='quote.confirm'){confirmed=result.quote;quote=clone(result.quote.snapshot);dirty=false;tab='quote';customer=result.quote.customer_id;}
 if(action==='customer.save'){customer=result.customer.id;}
 if(action==='settings.save')settingsDirty=false;
}
async function mutate(action,payload){
 if(busy||!permitted())return;
 if(pending&&(pending.action!==action||JSON.stringify(pending.payload)!==JSON.stringify(payload))){report('미확인 저장 요청이 있습니다. 먼저 처리 결과를 확인하세요.',true,action.startsWith('wallet.'));return;}
 pending=pending||{id:crypto.randomUUID(),action,payload:clone(payload),...(action==='quote.confirm'&&activeDraft?{draftId:activeDraft}:{})};
 try{persistPending();}catch{pending=null;report('임시 저장 공간을 사용할 수 없어 거래를 시작하지 않았습니다.',true,action.startsWith('wallet.'));return;}
 busy=true;const generation=epoch,owner=actor();root.setAttribute('aria-busy','true');content.inert=true;
 try{
  const storageAction=action.startsWith('storage.');
  const result=await app().rpc(storageAction?'mutate_logistics_storage':'mutate_logistics_workspace',{p_request_id:pending.id,p_action:pending.action,p_payload:pending.payload});
  if(generation!==epoch||owner!==actor()||!permitted()||!root?.isConnected)return;
  const done=pending.action, chargedQuote=pending.payload.quoteId, draftId=pending.draftId;
  pending=null;persistPending();applyResult(done,result);
  if(done==='quote.confirm'){
   activeDraft=null;
   if(draftId)try{removeDraft(draftId);}catch{/* Formal confirmation already succeeded. */}
  }
  if(done==='wallet.charge'&&confirmed?.id===chargedQuote)confirmed={...confirmed,charged:true};
  if(storageAction){storageDraft=null;storageDirty=false;}
  try{
   if(storageAction&&tab==='storage'){storageData=null;await readStorage();}else if(!storageAction)await read();
   render(done==='wallet.reverse');report(done==='storage.release'?'출고를 완료했습니다.':'저장했습니다.',false,action.startsWith('wallet.'));
  }catch(e){render(done==='wallet.reverse');report('저장은 완료됐습니다. 목록은 새로고침으로 다시 확인하세요.',true,action.startsWith('wallet.'));}
 }catch(e){
  if(generation!==epoch||owner!==actor())return;
  // Only a definite server rejection clears the idempotency key. Network/5xx keeps it.
  if(e?.status&&e.status<500){pending=null;persistPending();}
  if(action.startsWith('storage.'))render();
  report(message(e),true,action.startsWith('wallet.'));showRetry();
 }finally{busy=false;if(root){root.removeAttribute('aria-busy');content.inert=false;}}
}
function showRetry(){
 const wallet=root?.querySelector('.lg-wallet-editor');
 wallet?.querySelectorAll(':scope > .lg-wallet-switch,:scope > form,:scope > [data-wallet-history]').forEach(node=>node.inert=!!pending);
 root?.querySelector('[data-logistics-retry]')?.remove();if(!pending)return;const retry=button('저장 결과 확인 / 같은 요청 재시도',()=>mutate(pending.action,pending.payload));retry.dataset.logisticsRetry='1';(root.querySelector('dialog[open] [data-customer-feedback],dialog[open] [data-quote-review-feedback]')||(pending.action.startsWith('wallet.')&&root.querySelector('[data-wallet-feedback]'))||status).after(retry);}
function newQuote(nextCustomer=customer){if(pending)return;if(dirty&&!confirm('작성 중인 입력을 버리고 새 견적을 만들까요?'))return;customer=nextCustomer;activeDraft=null;quoteReturn=null;quote=C.draft(state.settings.data);quote.customerId=customer;confirmed=null;dirty=false;tab='quote';render();}
async function changeTab(next){
 if(busy||next===tab)return;
 if(tab==='customers'&&!leaveCustomerInputs())return;
 if(tab==='settings'&&settingsDirty&&!confirm('저장하지 않은 단가 변경을 버릴까요?'))return;
 // A quote can also be opened directly from a website inquiry. Refresh balances on both paths.
 if(['customers','members','history'].includes(next)||(balanceStale&&['quote','inbox'].includes(next))){
  busy=true;content.inert=true;
  try{await read(next==='customers'?{search:'',pageIndex:0}:undefined);}
  catch(error){report(message(error),true);return;}
  finally{busy=false;content.inert=false;}
 }
 if(next==='customers'){query='';page=0;}
 settingsDirty=false;tab=next;quoteReturn=null;
 if(next==='storage'){await loadStorage();return;}
 render();report('');
}
async function siteRpc(action,item=null,proof=null){
 const owner=actor();
 if(!permitted())throw Error('LOGISTICS_FORBIDDEN');
 const approving=action==='topup.approve'?root:null;
 if(approving)approving.inert=true;
 try{
  const result=await app().rpc('logistics_site_staff',{p_action:action,p_item:item,p_proof:proof});
  if(owner!==actor()||!permitted())throw Error('LOGISTICS_FORBIDDEN');
  return result;
 }finally{
  if(approving){balanceStale=true;approving.inert=false;}
 }
}
function loadInquiry(request){
 if(pending||busy||!permitted())return;
 if(dirty&&!confirm('작성 중인 견적을 버리고 문의를 불러올까요?'))return;
 quote=fromInquiry(C,state.settings.data,request);
 customer='';confirmed=null;activeDraft=null;quoteReturn=null;dirty=true;tab='quote';render();
 report('현재 ERP 단가로 계산했습니다. 고객·발송지·수량·단가를 확인한 뒤 확정하세요.');
}
function render(keepWalletHistory=false){if(!permitted()||!root?.isConnected)return;
 if(reviewDialog?.isConnected){
  if(confirmed&&tab==='quote'){
   reviewListStale=true;
   const scroll=reviewDialog.scrollTop;reviewDialog.replaceChildren();renderReviewBody(reviewDialog);reviewDialog.scrollTop=scroll;showRetry();return;
  }
  dismissReview();
 }
 // A copied quote can temporarily replace the history it was opened from.
 const returningToWallet=tab==='quote'&&quoteReturn==='customers';
 if(!returningToWallet&&(!keepWalletHistory||tab!=='customers'||walletHistoryDraft?.id!==customer))walletHistoryDraft=null;
 walletDirty=tab==='customers'&&!!walletHistoryDraft?.dirty;
 tabs.querySelectorAll('button').forEach(b=>{const selected=b.dataset.tab===tab;b.classList.toggle('active',selected);b.setAttribute('aria-selected',String(selected));});content.replaceChildren();if(tab==='quote')renderQuote();else if(tab==='customers')renderCustomers();else if(tab==='history')renderHistory();else if(tab==='storage')renderStorage();else if(tab==='topups')void topups(content,siteRpc);else if(tab==='members')void members(content,siteRpc,state.customers,read);else if(tab==='inbox')void inbox(content,siteRpc,loadInquiry,C);else renderSettings();showRetry();}
const wrapPaid = 'wrap-paid';
const wrapFree = 'wrap-free:';
const wrapRate = 200;
const protectionPaid = 'protection-paid';
const protectionFree = 'protection-free:';
function protectionTerms(line){
 const option=line.option||'';
 if(option===wrapPaid)return {wrap:true,rate:Number(line.unitPrice),free:false};
 if(option.startsWith(wrapFree))return {wrap:true,rate:Number(option.slice(wrapFree.length)),free:true};
 if(option===protectionPaid)return {rate:Number(line.unitPrice),free:false};
 if(option.startsWith(protectionFree))return {rate:Number(option.slice(protectionFree.length)),free:true};
 // Quotes confirmed before the rate became configurable retain their old display.
 if(option==='accessory-protection'){
  const free=Number(line.unitPrice)===0;
  return {rate:free?1000:Number(line.unitPrice),free};
 }
 return null;
}
function rowCost(id,value){root.querySelectorAll(`[data-amount="${id}"]`).forEach(node=>node.textContent=value);}
const unusedAddon=l=>l.kind==='extra'&&C.ADDONS.some(([key])=>key===l.option)&&Number(l.quantity)===0;
function totals(){try{const t=confirmed&&quote.calculation?quote.calculation:C.calculate(quote);for(const line of t.lines){
  rowCost(line.key,money(line.amount));
  const terms=protectionTerms(line);
  if(terms?.free)rowCost('service-'+line.key,'할인 −'+money(terms.rate*line.quantity));
 }for(const key of ['workSubtotal','storageAmount','subtotal','supply','vat','platform','total'])rowCost(key,money(t[key]));
 const selected=state.customers.find(c=>c.id===quote.customerId);rowCost('balance',selected?money(selected.balance):'고객 미선택');rowCost('remaining',selected?money(Number(selected.balance)-(isCharged()?0:t.total)):'—');
 const summary=root.querySelector('[data-wallet-summary]');if(summary)summary.replaceChildren(walletSummary(selected,t.total));
 const b=root.querySelector('[data-confirm]');if(b)b.disabled=!quote.customerId||!!pending;
 const preview=root.querySelector('[data-draft-preview]');if(preview)preview.disabled=!quote.customerId||!!pending;return t;
 }catch(e){rowCost('total','입력 확인');const b=root.querySelector('[data-confirm]');if(b)b.disabled=true;const preview=root.querySelector('[data-draft-preview]');if(preview)preview.disabled=true;return null;}}
function isCharged(){return !!(state.quotes.find(q=>q.id===confirmed?.id)?.charged||confirmed?.charged);}
function lowBalance(c){return Number(c.balance)<=30000;}
function balanceDisplay(c){const box=el('span',money(c.balance));if(lowBalance(c))box.append(el('span','충전 안내 필요','lg-low-balance'));return box;}
function walletSummary(c,total){
 const box=el('div','','lg-wallet-summary');box.append(el('h3','고객 충전금'));
 if(!c){box.append(el('p','고객을 선택하세요.'));return box;}
 const row=(label,value)=>{const n=el('div','','lg-billrow');n.append(el('span',label),el('strong',value));box.append(n);};
 row('현재 충전 잔액',money(c.balance));
 if(lowBalance(c))box.append(el('p','충전 안내 필요 · 잔액 30,000원 이하','lg-low-balance lg-no-print'));
 const latest=c.latest_debit;
 row('최근 차감',latest?money(latest.amount)+' · '+new Date(latest.created_at).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'}):c.latest_debit===null?'차감 내역 없음':'조회 정보 없음');
 row('이번 견적',money(total)+(isCharged()?' · 차감 기록 있음':' · 미차감'));
 if(!isCharged())row('이번 견적 차감 후 예상 잔액',money(Number(c.balance)-total));
 box.append(el('p','충전금은 조회 시점 기준이며, 견적 확정 당시 금액과 다를 수 있습니다. 정정된 차감은 최근 차감에서 제외합니다.','lg-help'));
 return box;
}
function out(key,initial='—'){const n=el('output',initial);n.dataset.amount=key;return n;}
function quoteChange(){dirty=true;totals();}
function renderQuote(target=content){
 if(!quote)quote=C.draft(state.settings.data);
 const actions=el('div','','lg-toolbar lg-no-print');if(target===content)actions.append(button('+ 새 견적',()=>newQuote()));actions.append(el('span',confirmed?'확정 당시 저장 내용 · PDF 재생성':'임시 저장·검토 → 금액 확정 → 별도 차감','lg-muted'));
 if(quoteReturn)actions.append(button('거래 목록으로 돌아가기',returnToQuoteList));
 target.append(actions);
 if(target===content)renderDrafts(target);
 const sheet=el('article','','lg-panel lg-sheet');sheet.dataset.quoteSheet='1';
 const header=el('header','','lg-header'),title=el('div');title.append(el('h2','물류 견적서'),el('p',confirmed?.number||'견적번호 자동 발급','lg-muted'));header.append(title);sheet.append(header);
 if(target!==content){const heading=title.querySelector('h2');heading.id='lg-quote-review-title';heading.tabIndex=-1;}
 const fields=el('div','','lg-fields');
 const choices=[['','고객 선택'],...state.customers.map(c=>[c.id,c.name])];
 if(confirmed){const label=el('label','고객명');label.append(el('span',quote.customerName));fields.append(label);}else field(fields,'고객명',quote.customerId,v=>{quote.customerId=v;customer=v;quoteChange();},{options:choices});
 field(fields,'견적일',quote.issueDate,v=>{quote.issueDate=v;quoteChange();},{type:'date'});
 field(fields,'유효기간',quote.validity,v=>{quote.validity=v;quoteChange();});sheet.append(fields);
 const route=section(sheet,'01','작업 범위와 진행 순서'),routeFields=el('div','','lg-route');
 field(routeFields,'입고지',quote.pickup,v=>{quote.pickup=v;quoteChange();});routeFields.append(el('span','→'));field(routeFields,'발송지',quote.dropoff,v=>{quote.dropoff=v;quoteChange();});route.append(routeFields);
 const work=section(sheet,'02','작업 내역');
 const quick=el('div','','lg-fields lg-no-print');
 const setQuantity=(keys,value)=>{quote.lines.filter(l=>keys.includes(l.key)).forEach(l=>{l.quantity=value;const input=root.querySelector(`[data-row="${l.key}"] .lg-qty input`);if(input)input.value=value;});};
 const innerBoxes=quote.lines.filter(l=>C.isInnerBox(l.key));
 const boxCount=()=>innerBoxes.reduce((sum,line)=>sum+Number(line.quantity),0);
 const split=innerBoxes.length>1;
 const individualChecks=quote.lines.some(l=>l.key==='arrivalPhoto');
 const measurementKeys=['packedDimensions','packedWeight'];
 const repackCount=field(quick,'개별 재포장 수량',split?boxCount():quote.lines.find(l=>l.key==='repack').quantity,v=>{setQuantity(['innerBox','repack',...measurementKeys],v);quoteChange();},{type:'number'});
 repackCount.readOnly=split;
 repackCount.addEventListener('focus',e=>e.target.select());
 const syncBoxCount=()=>{
  const count=boxCount();
  repackCount.value=count;
  setQuantity(['repack',...measurementKeys],count);
 };
 let addBox;
 if(!confirmed){
  const available=C.INNER_BOX_GROUPS.find(key=>!innerBoxes.some(line=>line.key===key));
  addBox=button('+ 재포장 박스 규격 추가',()=>{
   const donor=innerBoxes.find(line=>Number(line.quantity)>1);
   if(donor)donor.quantity=Number(donor.quantity)-1;
   const used=new Set(innerBoxes.map(line=>line.option));
   const option=Object.keys(C.BOXES).find(key=>!used.has(key))||'basic';
   const line={...innerBoxes[0],key:available,quantity:1,option,unitPrice:state.settings.data.boxes[option]};
   quote.lines.splice(quote.lines.indexOf(innerBoxes.at(-1))+1,0,line);
   innerBoxes.push(line);
   syncBoxCount();dirty=true;render();
   root.querySelector(`[data-row="${available}"] select`)?.focus();
  });
  addBox.disabled=!available;
 }
 field(quick,'최종 출고 박스 수',quote.lines.find(l=>l.key==='ship').quantity,v=>{setQuantity(['bundle','outerBox','photo','ship'],v);quoteChange();},{type:'number'});
 if(!individualChecks)field(quick,'사진·실측 서비스',quote.photoMonth,v=>{quote.photoMonth=Number(v);dirty=true;render();},{options:[['1','첫 달 무료'],['2','이후 유료']]});
 work.append(quick);quick.style.marginBottom='10px';
 if(!confirmed){
  const service=button(individualChecks?'개별 촬영·계측 빼기':'+ 개별 촬영·계측 추가',()=>{
   if(individualChecks)quote.lines=quote.lines.filter(line=>!C.ITEM_CHECKS.some(([key])=>key===line.key));
   else for(const [key,stage,label] of C.ITEM_CHECKS){
    const nextStage=quote.lines.findIndex(line=>line.stage>stage);
    const quantity=key==='arrivalPhoto'?(boxCount()||1):boxCount();
    quote.lines.splice(nextStage<0?quote.lines.length:nextStage,0,{key,stage,label,kind:'normal',quantity,unitPrice:C.optionalRate(state.settings.data,key)});
   }
   dirty=true;render();root.querySelector('[data-individual-checks]')?.focus();
  });
  service.dataset.individualChecks='1';service.classList.add('lg-no-print');work.append(service);
 }
 if(!confirmed){
  const choices=el('details','','lg-no-print lg-addons');
  choices.append(el('summary','선택 부가서비스 · 작업별 단가'));
  const buttons=el('div','','lg-actions');
  for(const [option,label,unitPrice,unit] of C.ADDONS){
   const add=button(label+' · '+money(unitPrice)+'/'+unit,()=>{
    let item=quote.lines.find(l=>l.option===option&&l.kind==='extra');
    if(!item){
     if(quote.lines.filter(l=>l.kind==='extra').length>=40)return report('기타 항목은 최대 40개입니다.',true);
     item={key:'extra-'+crypto.randomUUID(),stage:5,kind:'extra',quantity:1,label:label+' ('+unit+')',unitPrice,option};
     quote.lines.push(item);dirty=true;render();
    }
    root.querySelector('[data-row="'+item.key+'"] .lg-qty input')?.select();
   });
   buttons.append(add);
  }
  choices.append(buttons);
  for(const note of [
   '반품 사유를 화주와 확인한 뒤 외관과 사진을 공유합니다. 재입고 요금에는 기본 검수와 OPP 교체가 포함됩니다. 같은 건은 한 번만 청구하세요.',
   '정밀 검수·복원 내부 기준: 추가 작업 5분당 1,500원, 5분 단위 올림. 예상 시간과 자재비를 화주가 승인한 후 진행하세요.',
   '새 박스·리본·특수 자재는 별도입니다. 본품 손상 우려가 있거나 15분을 넘기면 중단 후 재협의하세요.'
  ])choices.append(el('p',note,'lg-help'));
  work.append(choices);
  work.append(el('p','기본·화주 제공 발송 운송장은 무료입니다. 내부 박스 등에 별도로 붙이는 서류·송장만 수량을 입력하세요.','lg-help lg-no-print'));
 }
 if(individualChecks)work.append(el('p','입고 상태를 받은 그대로 개별 촬영합니다. 제품 보호에 필요한 범위에서 포장 크기를 줄이고, 재포장한 박스마다 치수와 실중량을 기록합니다. 합배송 박스는 촬영·계측 대상에서 제외합니다.','lg-help'));
 if(individualChecks&&!confirmed)work.append(el('p','단가 설정의 기본값을 불러왔습니다. 이 견적의 단가는 별도로 바꿀 수 있습니다.','lg-help lg-no-print'));
 const tw=el('div','','lg-table-wrap'),t=el('table'),th=el('thead'),hr=el('tr');['No.','작업 항목','구분','수량','단가(원)','금액(원)'].forEach(x=>hr.append(el('th',x)));th.append(hr);t.append(th);const tbody=el('tbody');let stage=0;
 // Rebuild the display order from the operation, including saved extras whose
 // server calculation uses the generic extra-cost stage.
 const protectiveLines=quote.lines.filter(line=>protectionTerms(line));
 const visibleLines=quote.lines.filter(line=>!(confirmed&&line.key==='individualLabel'&&!Number(line.quantity))&&!protectionTerms(line)&&(!individualChecks||line.key!=='photo'));
 visibleLines.splice(visibleLines.findIndex(line=>line.key==='repack')+1,0,...protectiveLines);
 visibleLines.forEach((line,i)=>{
  const protection=protectionTerms(line);
  const lineStage=protection?2:line.stage;
  if(stage!==lineStage){stage=lineStage;const sr=el('tr','','lg-stage'),td=el('td',C.STAGES[stage-1]);td.colSpan=6;sr.append(td);tbody.append(sr);}
  const tr=el('tr'),no=el('td',String(i+1).padStart(2,'0')),name=el('td','','lg-line-label'),kind=el('td'),qty=el('td','','lg-num lg-qty'),price=el('td','','lg-num lg-price'),amount=el('td','','lg-num');
  if(line.kind==='extra'&&!confirmed){if(protection||C.ADDONS.some(([key])=>key===line.option))name.append(document.createTextNode(line.label),el('br'));else field(name,'항목명',line.label,v=>{line.label=v;quoteChange();});name.append(button('삭제',()=>{quote.lines=quote.lines.filter(l=>l!==line);dirty=true;render();}));}else name.textContent=line.label;
 if(line.key==='repack'&&!confirmed){
  function addPacking(wrap){
   let item=quote.lines.find(row=>{
    const terms=protectionTerms(row);
    return terms&&Boolean(terms.wrap)===wrap;
   });
   if(!item){
    if(quote.lines.filter(row=>row.kind==='extra').length>=40)return report('기타 항목은 최대 40개입니다.',true);
    item={key:'extra-'+crypto.randomUUID(),stage:2,kind:'extra',quantity:1,
     label:wrap?'고객 제공 봉투·박스 추가 포장 (회)':'부속품 개별 보호포장',
     option:wrap?wrapPaid:protectionPaid,
     unitPrice:wrap?wrapRate:C.optionalRate(state.settings.data,'accessoryProtection')};
    quote.lines.push(item);dirty=true;render();
   }
   const row=root.querySelector(`[data-row="${item.key}"]`);
   if(wrap)row?.querySelector('input')?.select();
   else row?.querySelector('select')?.focus();
  }
  const addProtection=button('+ 부속품 개별 보호포장',()=>addPacking(false));
  const addWrap=button('+ 봉투·박스 추가 포장',()=>addPacking(true));
  addWrap.classList.add('lg-no-print');
  name.append(el('br'),addWrap,el('br'),el('small','한 겹 추가 시 '+money(wrapRate)+'/회 · 대체 시 제외','lg-muted lg-no-print'));
  addProtection.classList.add('lg-no-print');name.append(el('br'),addProtection);
 }
  if(line.key==='innerBox'&&addBox){
   const option='box-height-repack';
   const existing=quote.lines.find(item=>item.kind==='extra'&&item.option===option);
   const shortcut=button(existing?'박스 높이 조절 재포장 항목으로 이동':'+ 박스 높이 조절 재포장',()=>{
    let item=existing;
    if(!item){
     if(quote.lines.filter(l=>l.kind==='extra').length>=40)return report('기타 항목은 최대 40개입니다.',true);
     item={key:'extra-'+crypto.randomUUID(),stage:5,label:'박스 높이 조절 재포장',kind:'extra',quantity:1,unitPrice:C.optionalRate(state.settings.data,'boxHeightRepack'),option};
     quote.lines.push(item);dirty=true;render();
    }
    root.querySelector(`[data-row="${item.key}"] .lg-qty input`)?.focus();
   });
   shortcut.classList.add('lg-no-print');
   name.append(el('br'),addBox,el('br'),shortcut);
   if(existing)name.append(el('p','같은 박스에 일반 재포장 작업비가 중복되지 않도록 수량을 확인하세요.','lg-help lg-no-print'));
  }
  if(!confirmed&&C.INNER_BOX_GROUPS.includes(line.key)){
   const remove=button('규격 행 삭제',()=>{
    quote.lines=quote.lines.filter(l=>l!==line);
    innerBoxes.splice(innerBoxes.indexOf(line),1);
    syncBoxCount();dirty=true;render();
    root.querySelector('[data-row="innerBox"] select')?.focus();
   });
   name.append(remove);
  }
  tr.dataset.row=line.key;const free=line.kind==='free'||line.kind==='photo'&&Number(quote.photoMonth)===1;kind.textContent=line.kind==='free'?'무료 서비스':free?'첫 달 무료':line.kind==='extra'?'추가 비용':'작업비 / 자재';if(free)kind.className='lg-free';
  if(protection){
   const {rate,free}=protection;
   kind.textContent=confirmed?(free?'무료 서비스':'작업비'):'';
   kind.classList.toggle('lg-free',free);
   if(!confirmed)field(kind,protection.wrap?'추가 포장 청구 방식':'보호포장 청구 방식',free?'free':'paid',v=>{
    line.option=protection.wrap?(v==='free'?wrapFree+rate:wrapPaid):(v==='free'?protectionFree+rate:protectionPaid);
    line.unitPrice=v==='free'?0:rate;
    dirty=true;render();
   },{options:[['paid','유료'],['free','이번 견적 무료']]});
   price.textContent=money(rate);
   if(free)kind.append(el('br'),out('service-'+line.key));
   if(confirmed)qty.textContent=line.quantity;
   else field(qty,'수량',line.quantity,v=>{line.quantity=v;quoteChange();},{type:'number'});
  }else if(line.kind==='free'){qty.textContent='—';price.textContent='무료';price.className+=' lg-free';}
  else if(confirmed){qty.textContent=line.quantity;price.textContent=money(line.unitPrice);
   if(C.isInnerBox(line.key))kind.textContent=C.BOXES[line.option]||(line.option==='manual'?'직접 입력':kind.textContent);
  }
  else{
   field(qty,'수량',line.quantity,v=>{line.quantity=v;if(split&&C.isInnerBox(line.key))syncBoxCount();quoteChange();},{type:'number'});
   if(['box','shipping'].includes(line.kind)){
    const chosen=line.option||(line.kind==='shipping'?('ship-'+state.settings.data.shipping.indexOf(Number(line.unitPrice))):'manual');
    const displayedRate=(key,currentRate)=>money(key===chosen?line.unitPrice:currentRate);
    const options=line.kind==='box'?Object.entries(C.BOXES).map(([key,label])=>[key,label+' · '+displayedRate(key,state.settings.data.boxes[key])]):state.settings.data.shipping.map((rate,i)=>['ship-'+i,(i+1)+'구간 · '+displayedRate('ship-'+i,rate)]);
    options.push(['manual','직접 입력']);
    field(price,'규격 / 운임',options.some(o=>o[0]===chosen)?chosen:'manual',v=>{line.option=v;if(v!=='manual')line.unitPrice=line.kind==='box'?state.settings.data.boxes[v]:state.settings.data.shipping[Number(v.slice(5))];dirty=true;render();},{options});
    if(line.option==='manual'||!options.some(o=>o[0]===chosen))field(price,'직접 단가',line.unitPrice,v=>{line.unitPrice=v;quoteChange();},{type:'number'});
   }else field(price,'단가',line.unitPrice,v=>{line.unitPrice=v;quoteChange();},{type:'number'});
  }
  qty.querySelectorAll('label>span').forEach(n=>n.hidden=true);price.querySelectorAll('label>span').forEach(n=>n.hidden=true);amount.append(out(line.key));tr.append(no,name,kind,qty,price,amount);tbody.append(tr);
 });t.append(tbody);tw.append(t);work.append(tw);
 if(!confirmed){const extra=button('+ 기타 항목 추가',()=>{if(quote.lines.filter(l=>l.kind==='extra').length>=40)return report('기타 항목은 최대 40개입니다.',true);quote.lines.push({key:'extra-'+crypto.randomUUID(),stage:5,label:'기타 비용',kind:'extra',quantity:1,unitPrice:0});dirty=true;render();});extra.classList.add('lg-no-print');work.append(extra);}
 const storage=section(sheet,'03','선반 보관료'),shelf=el('div','','lg-shelf');
 for(const [key,label,min] of [['shelves','사용 칸 수',0],['startMonth','시작 월차',1],['months','청구 개월',1],['rate','칸당 월 단가',0]])field(shelf,label,quote.storage[key],v=>{quote.storage[key]=v;quoteChange();},{type:'number',min});shelf.append(out('storageAmount'));
 const monthsFree=quote.storage.freeMonths??3;
 if(!confirmed){
  const terms=el('div','','lg-no-print');
  field(terms,'기본 칸 적용 조건',monthsFree,v=>{quote.storage.freeMonths=Number(v);dirty=true;render();},
   {options:[['2','신규 · 2개월 무료'],['3','기존 약정 고객 · 3개월 무료']]});
  storage.append(terms);
 }
 storage.append(shelf,el('p','기본 1칸 최초 '+monthsFree+'개월 무료 · 추가 칸은 첫 달부터 과금','lg-help'));
 const tax=section(sheet,'04','부가세 적용');field(tax,'금액 기준',quote.vatMode,v=>{quote.vatMode=v;quoteChange();},{options:[['exclusive','부가세 별도 (+10%)'],['inclusive','부가세 포함']]});
 const summary=section(sheet,'05','금액 계산'),grid=el('div','','lg-summary'),left=el('div','','lg-card'),right=el('div','','lg-card');
 for(const [key,label] of [['workSubtotal','작업 · 자재 · 택배'],['storageAmount','선반 보관료'],['subtotal','소계']]){const r=el('div','','lg-billrow');r.append(el('span',label),out(key));left.append(r);}
 field(left,'할인액',quote.discount,v=>{quote.discount=v;quoteChange();},{type:'number'});
 const fee=field(left,'플랫폼 수수료 적용',quote.feeEnabled,v=>{quote.feeEnabled=v;quoteChange();},{type:'checkbox'});fee.parentElement.classList.add('lg-check');field(left,'수수료율 (%)',quote.feeRate,v=>{quote.feeRate=v;quoteChange();},{type:'number',max:100,step:'0.01'});
 for(const [key,label] of [['supply','공급가액'],['vat','부가세 (10%)'],['platform','플랫폼 수수료']]){const r=el('div','','lg-billrow');r.append(el('span',label),out(key));right.append(r);}
 const total=el('div','','lg-total'),strong=el('strong');strong.append(out('total'));total.append(el('span','최종 견적금액'),strong);right.append(total);grid.append(left,right);summary.append(grid);
 const controls=el('div','','lg-actions lg-section lg-no-print');
 if(!confirmed){const confirmButton=button('금액 확정하기',()=>{const calc=totals();if(!calc||!quote.customerId)return;
  const payload=clone(quote);
  payload.lines=payload.lines.filter(l=>!unusedAddon(l));
  void mutate('quote.confirm',{quote:payload});},true);confirmButton.dataset.confirm='1';
  const save=button('임시 저장',saveDraft),preview=button('검토용 PDF',()=>{
   if(!permitted()||pending||!quote.customerId)return;
   if(!totals()){report('검토용 PDF를 열기 전에 입력값을 확인하세요.',true);return;}
   printConfirmed(undefined,true);
  });
  preview.dataset.draftPreview='1';save.disabled=preview.disabled=!!pending;
  controls.append(save,preview,confirmButton);}
 else{controls.append(button('견적서 인쇄 / PDF 저장',printQuote,true),button('복사해 새 견적',()=>{confirmed=null;activeDraft=null;quote=clone(quote);delete quote.number;delete quote.calculation;
 if(quote.storage.freeMonths===undefined){
  for(const line of quote.lines)if(['individualLabel','finalLabel'].includes(line.key))line.label=C.ROWS.find(r=>r[0]===line.key)[2];
  quote.storage.freeMonths=3;
 }
 dirty=true;render();}));}
 sheet.append(controls);
 if(quote.storage.freeMonths!==undefined){
  const notes=el('div','','lg-help lg-terms');
  for(const note of ['당일 출고는 사전 안내한 마감 시각까지 작업이 완료된 건에 한하며 물량에 따라 달라질 수 있습니다.',
    '제주·도서산간 추가 운임과 특수 포장재 비용은 별도입니다.',
    '파손·분실 시 귀책사유와 관련 법령 및 적용 운송약관에 따라 보상 절차를 진행합니다.'])notes.append(el('div',note));
  sheet.append(notes);
 }
 if(confirmed)sheet.append(el('p','보관된 원본 PDF 파일이 아닌 확정 당시 저장 내용으로 다시 생성합니다. 인쇄창에서 PDF로 저장을 선택하세요. A4 · 배율 100% · 머리글/바닥글 해제 권장.','lg-help lg-no-print'));
 target.append(sheet);
 const wallet=el('section','','lg-panel lg-no-print');wallet.append(el('h3','고객 충전금'));
 const walletBody=el('div');walletBody.dataset.walletSummary='1';wallet.replaceChildren(walletBody);
 if(confirmed){const charged=state.quotes.find(q=>q.id===confirmed.id)?.charged||confirmed.charged;const b=button(charged?'차감 기록 있음':'충전금에서 차감',()=>{if(confirm('이 견적 금액을 충전금에서 차감할까요?'))void mutate('wallet.charge',{quoteId:confirmed.id});},true);b.disabled=!!charged||Number(confirmed.total)===0;wallet.append(b);}
 target.append(wallet);
 if(confirmed)sheet.querySelectorAll('input,select').forEach(n=>n.disabled=true);
 totals();
}
function customerChoices(parent,onchange){field(parent,'고객',customer,v=>{customer=v;page=0;void reload();},{options:[['','전체 고객'],...state.customers.map(c=>[c.id,c.name])]});}
async function reload(pageIndex=page){
 const paging=tab==='customers'&&pageIndex!==page;
 if(busy||content.querySelector('dialog[data-customer-editor][open]'))return;
 if(tab==='customers'&&pending){report('먼저 저장 결과를 확인하세요.',true,true);return;}
 if(!paging&&!mayDiscardInputs())return;
 if(tab==='storage'){await loadStorage(storageView,true);return;}
 busy=true;content.inert=true;
 try{
  await read({pageIndex});page=pageIndex;settingsDirty=false;render(paging);report('');
  if(paging){content.inert=false;content.querySelector('[data-wallet-heading]')?.focus();}
 }catch(e){report(message(e),true,paging);}
 finally{busy=false;content.inert=false;}
}
const customerInputsDirty=()=>walletDirty||Boolean(root?.querySelector('[data-customer-editor][data-dirty="true"]'));
function mayDiscardInputs(){
 return !(customerInputsDirty()||settingsDirty)||confirm('저장하지 않은 입력을 버리고 다시 조회할까요?');
}
function leaveCustomerInputs(){
 if(pending){report('미확인 저장 요청이 있습니다. 먼저 처리 결과를 확인하세요.',true,true);return false;}
 return !customerInputsDirty()||confirm('저장하지 않은 입력을 버리고 이동할까요?');
}
async function selectCustomer(id){
 if(busy)return;
 if(id===customer){root.querySelector('[data-wallet-heading]')?.focus();return;}
 if(!leaveCustomerInputs())return;
 const previous=customer,previousPage=page,generation=epoch;busy=true;customer=id;page=0;
 root.setAttribute('aria-busy','true');content.inert=true;
 try{await read();render();report('');content.inert=false;const heading=root.querySelector('[data-wallet-heading]');heading?.focus();heading?.scrollIntoView({block:'nearest'});}
 catch(e){if(generation===epoch){customer=previous;page=previousPage;report(message(e),true);}}
 finally{busy=false;root?.removeAttribute('aria-busy');content.inert=false;}
}
function renderCustomers(){
 const panel=el('section','','lg-panel'),head=el('div','','lg-toolbar');head.append(el('h3','고객 관리'),button('+ 고객 등록',()=>customerEditor()));panel.append(head);
 const stats=el('div','','lg-fields');for(const [label,value] of [['등록 고객',state.customers.length+'명'],['충전금 잔액 합계',money(state.customers.reduce((s,c)=>s+Number(c.balance),0))]]){const box=el('div','','lg-card');box.append(el('span',label,'lg-muted'),el('div',value,'lg-stat'));stats.append(box);}panel.append(stats);
 const low=state.customers.filter(lowBalance).length;if(low)panel.append(el('p','충전 안내 필요 '+low+'명 · 잔액 30,000원 이하','lg-low-balance'));
 panel.append(el('p','고객을 선택한 뒤 충전·차감하거나 거래 이력을 확인하세요.','lg-help'));
 const search=el('input');search.type='search';search.placeholder='고객명 검색';search.setAttribute('aria-label','고객명 검색');search.className='lg-search';search.value=customerSearch;panel.append(search);
 const list=el('div');panel.append(list);
 const profiles=new Map();
 function showProfiles(){
  for(const item of list.querySelectorAll('[data-member-customer]')){
   item.replaceChildren(...(profiles.get(item.dataset.memberCustomer)||[]));
  }
 }
 const draw=()=>{
  const customers=state.customers.filter(c=>c.name.includes(search.value));
  const grid=table(['고객명','연락처','충전 잔액','관리'],customers.map(c=>{
   const name=button(c.name,()=>selectCustomer(c.id));name.classList.add('lg-customer-name');name.setAttribute('aria-label',c.name+' 충전·사용 내역 보기');name.setAttribute('aria-pressed',String(c.id===customer));
   const actions=el('div','','lg-actions');actions.append(button('충전·사용',()=>selectCustomer(c.id)),button('수정',()=>customerEditor(c)),button('새 견적',()=>{if(!leaveCustomerInputs())return;newQuote(c.id);}));
   return [name,c.phone||'—',balanceDisplay(c),actions];
  }));
  grid.querySelectorAll('tbody tr').forEach((row,i)=>{
   const c=customers[i];row.classList.add('lg-customer-row');row.classList.toggle('is-selected',c.id===customer);
   if(c.id===customer)row.cells[0].append(el('span','선택됨','lg-selected-label'));
   const profile=el('div','','lg-member-profile');profile.dataset.memberCustomer=c.id;row.cells[0].append(profile);
   row.addEventListener('click',event=>{if(event.target.closest('button,a,input,select,textarea,label,[role="button"]'))return;void selectCustomer(c.id);});
  });list.replaceChildren(grid);showProfiles();
 };
 search.addEventListener('input',()=>{customerSearch=search.value;draw();});draw();content.append(panel);
 void siteRpc('members').then(rows=>{
  if(!panel.isConnected)return;
  for(const member of rows){
   if(member.status!=='approved'||!member.customer_id)continue;
   if(!profiles.has(member.customer_id))profiles.set(member.customer_id,[]);
   profiles.get(member.customer_id).push(el('div','홈페이지 · '+member.company+' · '+member.email));
  }
  showProfiles();
 }).catch(()=>{if(panel.isConnected)panel.append(el('p','홈페이지 회원 정보 조회 실패 · 새로고침해 주세요.','lg-help'));});
 if(customer){const c=state.customers.find(x=>x.id===customer);if(c)walletEditor(c);}
}
function customerEditor(c={}){
 if(content.querySelector('dialog[data-customer-editor][open]')||!leaveCustomerInputs())return;
 const trigger=document.activeElement;
 const dialog=el('dialog','','lg-customer-dialog');
 dialog.dataset.customerEditor='1';
 const title=el('h3',c.id?'고객 정보 수정':'고객 등록');
 title.id='lg-customer-dialog-title';
 dialog.setAttribute('aria-labelledby',title.id);
 const panel=el('form','','lg-panel');
 const data={id:c.id||null,name:c.name||'',phone:c.phone||'',memo:c.memo||'',revision:c.revision||0};
 const grid=el('div','','lg-fields');
 for(const [key,label] of [['name','고객명'],['phone','연락처'],['memo','메모']])field(grid,label,data[key],v=>data[key]=v);
 panel.addEventListener('input',()=>{dialog.dataset.dirty='true';});
 const feedback=el('p','','lg-status');feedback.dataset.customerFeedback='1';feedback.setAttribute('role','status');feedback.hidden=true;
 const close=()=>{
  if(busy)return;
  if(dialog.dataset.dirty==='true'&&!confirm('저장하지 않은 고객 정보를 버릴까요?'))return;
  dialog.close();dialog.remove();showRetry();if(trigger?.isConnected)trigger.focus();
 };
 const actions=el('div','','lg-actions');
 const save=button('저장',()=>{},true);save.type='submit';
 actions.append(save,button('닫기',close));
 panel.addEventListener('submit',e=>{e.preventDefault();void mutate('customer.save',data);});
 dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
 panel.append(title,grid,feedback,actions);dialog.append(panel);content.append(dialog);dialog.showModal();
}
function walletEditor(c){
 const panel=el('section','','lg-panel lg-wallet-editor');
 const head=el('div','','lg-wallet-head');
 const heading=el('h3',c.name+' · 충전금');heading.tabIndex=-1;heading.dataset.walletHeading='1';
 const amountDisplay=balanceDisplay(c);amountDisplay.classList.add('lg-stat');
 head.append(heading,amountDisplay);panel.append(head);
 const form=el('form'),fields=el('div','','lg-fields');form.addEventListener('input',()=>walletDirty=true);form.addEventListener('change',()=>walletDirty=true);
 let {type='deposit',amount='',memo='',preset=''}=walletHistoryDraft||{};
 field(fields,'거래 종류',type,value=>{
  type=value;amountInput.value=amount=preset='';update();
 },{options:[['deposit','입금 확인 · 충전'],['manual','건별 작업비 차감']]});
 const amountGroup=el('div','','lg-wallet-amount');fields.append(amountGroup);
 const amountInput=field(amountGroup,'금액 (원)',amount,value=>{amount=value;preset='';update();},{type:'number',min:1,max:1000000000000});
 amountInput.required=true;amountInput.inputMode='numeric';
 const presets=el('div','','lg-wallet-presets');
 presets.setAttribute('role','group');presets.setAttribute('aria-label','충전 금액 선택');
 for(const value of ['100000','200000','500000','']){
  const choice=button(value?Number(value)/10000+'만원':'직접 입력',()=>{
   if(value||preset){
    amountInput.value=amount=preset=value;walletDirty=true;update();
   }
   if(!value)amountInput.focus();
  });
  choice.value=value;presets.append(choice);
 }
 amountGroup.append(presets);
 const memoInput=field(fields,'메모 (선택)',memo,value=>memo=value);
 memoInput.maxLength=500;
 const preview=el('p','','lg-wallet-preview');preview.setAttribute('aria-live','polite');
 const save=button('충전금 저장',()=>{},true);
 save.type='submit';
 const actions=el('div','','lg-wallet-actions');actions.append(preview,save);
 const feedback=el('p','','lg-status');feedback.dataset.walletFeedback='1';feedback.setAttribute('role','status');feedback.hidden=true;
 function update(){
  const deposit=type==='deposit';
  presets.hidden=!deposit;
  for(const choice of presets.children)choice.setAttribute('aria-pressed',String(choice.value===preset));
  amountInput.min=deposit?'100000':'1';
  save.textContent=deposit?'충전금 저장':'작업비 차감 저장';
  const memoLabel=deposit?'메모 (선택)':'작업 내용 (필수)';
  memoInput.previousElementSibling.textContent=memoLabel;
  memoInput.setAttribute('aria-label',memoLabel);memoInput.required=!deposit;
  const value=Number(amount);
  if(deposit&&value<100000)preview.textContent='최소 충전금은 100,000원입니다.';
  else if(!amountInput.validity.valid||!Number.isSafeInteger(value)||value<=0)preview.textContent=deposit?'입금액을 입력하세요.':'차감액을 입력하세요.';
  else {
   const after=Number(c.balance)+(deposit?value:-value);
   preview.replaceChildren(el('span',(deposit?'입금 ':'차감 ')+money(value)),el('strong','저장 후 잔액 '+money(after),after<0?'lg-shortfall':''));
  }
 }
 form.addEventListener('submit',event=>{
  event.preventDefault();
  if(busy||pending||form.hidden||!form.reportValidity())return;
  const note=memo.trim()||(type==='deposit'?'입금 확인 · 충전':'');
  if(!note){memoInput.focus();report('작업 내용을 입력하세요.',true,true);return;}
  if(confirm(`${c.name}\n${type==='deposit'?'입금 확인 · 충전':'작업비 차감'} ${money(amount)}\n저장할까요?`))
   void mutate(type==='deposit'?'wallet.deposit':'wallet.manual',{customerId:c.id,amount:Number(amount),memo:note});
 });
 const modes=el('div','','lg-wallet-switch'),history=el('div');
 history.dataset.walletHistory='1';
 modes.setAttribute('role','group');modes.setAttribute('aria-label','충전금 업무');
 const write=button('충전·차감',()=>switchView(false)),list=button('거래 이력',()=>switchView(true));
 function switchView(showHistory){
  // Capture only while browsing history. Never reuse these inputs on another customer or a completed payment.
  walletHistoryDraft=showHistory?{id:c.id,type,amount,memo,preset,dirty:walletDirty}:null;
  form.hidden=showHistory;history.hidden=!showHistory;
  write.setAttribute('aria-pressed',String(!showHistory));
  list.setAttribute('aria-pressed',String(showHistory));
  if(showHistory&&!history.childElementCount){
   if(state.entries.length)renderEntries(history);
   else history.append(el('p','거래 이력이 없습니다.','lg-muted'));
   if(page||state.entryCount>50)pager(history);
  }
 }
 modes.append(write,list);update();form.append(fields,actions);
 panel.append(modes,form,history,feedback);content.append(panel);
 switchView(!!walletHistoryDraft);
}

function dismissReview(){
 if(reviewDialog?.open)reviewDialog.close();
 reviewDialog?.remove();reviewDialog=null;
}
function returnToQuoteList(){
 if(busy||!quoteReturn||!permitted())return;
 if(dirty&&!confirm('작성 중인 견적을 버리고 거래 목록으로 돌아갈까요?'))return;
 const retain=reviewDialog?.isConnected&&!reviewListStale;
 dismissReview();tab=quoteReturn;quoteReturn=null;dirty=false;
 if(!retain)render(true);
 const opener=reviewOpener?.isConnected?reviewOpener:root.querySelector('[data-wallet-heading],#lg-history-title');
 opener?.focus({preventScroll:true});reviewOpener=null;
}
function renderReviewBody(dialog){
 const feedback=el('p','','lg-status');feedback.dataset.quoteReviewFeedback='1';feedback.setAttribute('role','status');feedback.hidden=true;
 dialog.append(feedback);
 renderQuote(dialog);
}
function showQuoteReview(found,opener){
 quoteReturn=tab;activeDraft=null;quote=clone(found.snapshot);confirmed=found;dirty=false;tab='quote';
 const dialog=el('dialog','','erp-record-review erp-quote-review');
 dialog.setAttribute('aria-labelledby','lg-quote-review-title');
 dialog.addEventListener('cancel',event=>{event.preventDefault();returnToQuoteList();});
 reviewOpener=opener;reviewListStale=false;reviewDialog=dialog;root.append(dialog);
 renderReviewBody(dialog);dialog.showModal();dialog.querySelector('h2')?.focus({preventScroll:true});
}

async function openEntryQuote(entry,opener){
 if(busy||!entry.quote_id||!leaveCustomerInputs())return;
 const generation=epoch,owner=actor();busy=true;root.setAttribute('aria-busy','true');content.inert=true;
 try{
  let found=state.quotes.find(q=>q.id===entry.quote_id&&q.customer_id===entry.customer_id);
  for(let index=0;!found;index++){
   const data=await app().rpc('get_logistics_workspace',{p_customer_id:entry.customer_id,p_query:'',p_page:index});
   if(generation!==epoch||owner!==actor()||!permitted()||!root?.isConnected)return;
   found=data.quotes.find(q=>q.id===entry.quote_id&&q.customer_id===entry.customer_id);
   if((index+1)*50>=data.quoteCount)break;
  }
  if(!found?.snapshot?.calculation){report('이 거래의 확정 당시 저장 내용을 찾을 수 없습니다. 원본 PDF는 보관되지 않아 복원할 수 없습니다.',true,true);return;}
  if(dirty&&!confirm('작성 중인 견적을 버리고 확정 견적을 볼까요?'))return;
  showQuoteReview(found,opener);
 }catch(e){report(message(e),true,true);}
 finally{busy=false;root?.removeAttribute('aria-busy');content.inert=false;}
}
function renderEntries(parent){
 const rows=state.entries.map(t=>{
  const reverse=button(t.reversed||t.reversal_of?'정정 완료':'정정',()=>{const reason=prompt('정정 사유 (원 거래는 보존됩니다)');if(reason?.trim())void mutate('wallet.reverse',{entryId:t.id,reason:reason.trim()});});reverse.disabled=!!t.reversed||!!t.reversal_of;
  const view=t.quote_id?button('확정 견적 / PDF',()=>openEntryQuote(t,view)):el('span',t.source==='manual'?'수기 사용 · 연결 견적 없음':'연결 견적 없음','lg-muted');
  return [new Date(t.created_at).toLocaleString('ko-KR'),t.customer_name,t.reversal_of?'정정':t.type==='deposit'?'충전':'사용',(t.type==='deposit'?'+':'−')+money(t.amount),t.memo,t.actor,view,reverse];
 });const grid=table(['일시','고객','구분','금액','메모','담당자','확정 견적','정정'],rows);
 grid.querySelectorAll('tbody tr').forEach((row,i)=>{const entry=state.entries[i];if(!entry.quote_id)return;row.classList.add('lg-entry-row');row.addEventListener('click',event=>{if(event.target.closest('button,a,input,select,textarea,[role="button"]'))return;if(window.getSelection()?.isCollapsed)void openEntryQuote(entry,row.querySelector('button'));});});parent.append(grid);
}
function renderHistory(){
 const panel=el('section','','lg-panel');const heading=el('h3','거래 내역');heading.id='lg-history-title';heading.tabIndex=-1;panel.append(heading);const filters=el('div','','lg-fields');customerChoices(filters);const search=field(filters,'견적번호 / 고객 / 메모',query,v=>query=v);search.addEventListener('keydown',e=>{if(e.key==='Enter'){page=0;void reload();}});filters.append(button('조회',()=>{page=0;void reload();}));panel.append(filters,el('h3','확정 견적'));panel.append(table(['견적번호','고객','금액','담당자','충전금','보기'],state.quotes.map(q=>{
  const open=button('견적 보기 / 인쇄',()=>openEntryQuote({quote_id:q.id,customer_id:q.customer_id},open));
  return [q.number,q.snapshot.customerName,money(q.total),q.actor,q.charged?'차감 기록 있음':'미차감',open];
 })));panel.append(el('h3','충전 · 사용 · 정정'));renderEntries(panel);content.append(panel);pager(panel);
}

async function readStorage(view=storageView){
 const generation=epoch,owner=actor();
 const data=await app().rpc('get_logistics_storage',{p_released:view.released,p_page:view.page});
 if(generation!==epoch||owner!==actor()||!permitted()||!root?.isConnected)throw Error('LOGISTICS_FORBIDDEN');
 if(view.page>0&&!data.items.length)return readStorage({...view,page:0});
 storageData=data;
 storageView=view;
}
async function loadStorage(view=storageView,refreshCustomers=false){
 const currentRoot=root,currentContent=content;
 busy=true;currentContent.inert=true;currentRoot.setAttribute('aria-busy','true');
 render();report('보관 내역을 불러오는 중입니다.');
 try{
  if(refreshCustomers)await read();
  await readStorage(view);
  render();report(pending?'미확인 저장 요청이 있습니다. 처리 결과를 확인하세요.':'');
 }catch(error){if(currentRoot===root&&permitted()){render();report(message(error),true);}}
 finally{busy=false;currentContent.inert=false;currentRoot.removeAttribute('aria-busy');}
}
const storageToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date());
function editStorage(item){
 storageDraft=item?{
  id:item.id,revision:item.revision,customerId:item.customer_id,itemName:item.item_name,quantity:item.quantity,
  shelf:item.shelf,startedOn:item.started_on,expectedOn:item.expected_on??'',note:item.note
 }:{customerId:'',itemName:'',quantity:1,shelf:'',startedOn:storageToday(),expectedOn:'',note:''};
 storageDirty=false;
 render();
 content.querySelector('[name=customerId]')?.focus();
}
function renderStorageForm(target){
 const draft=storageDraft, form=el('form','','lg-panel'),fields=el('div','','lg-fields');
 form.append(el('h3',draft.id?'보관 정보 수정':'보관 물품 등록'),fields);
 const input=(key,label,config={},required=true,maxLength)=>{
  const node=field(fields,label,draft[key],value=>{draft[key]=value;storageDirty=true;},config);
  node.name=key;
  node.required=required;
  node.disabled=!!pending;
  if(maxLength)node.maxLength=maxLength;
  return node;
 };
 input('customerId','고객',{options:[['','고객 선택'],...state.customers.map(c=>[c.id,c.name])]});
 input('itemName','상품명',{},true,120);
 input('quantity','수량',{type:'number',min:1,max:1000000});
 input('shelf','선반 위치',{},true,80);
 const started=input('startedOn','보관 시작일',{type:'date'});
 const expected=input('expectedOn','보관 종료 예정일 (선택)',{type:'date'},false);
 started.max=storageToday();
 expected.min=started.value;
 started.addEventListener('input',()=>{expected.min=started.value;});
 input('note','메모 (선택)',{},false,500);
 const actions=el('div','','lg-pager');
 const save=el('button','저장','lg-btn lg-primary');
 save.type='submit';
 save.disabled=!!pending;
 const cancel=button('취소',()=>{
  if(storageDirty&&!confirm('작성 중인 보관 정보를 버릴까요?'))return;
  storageDraft=null;storageDirty=false;render();content.querySelector('[data-storage-add]')?.focus();
 });
 cancel.disabled=!!pending;
 actions.append(cancel,save);
 form.append(actions);
 form.addEventListener('submit',event=>{
  event.preventDefault();
  if(busy||pending)return;
  if(!draft.itemName.trim()||!draft.shelf.trim()){report('상품명과 선반 위치를 입력하세요.',true);return;}
  void mutate('storage.save',draft);
 });
 target.append(form);
}
function renderStorage(){
 if(!storageData)return;
 const {released,page}=storageView;
 if(storageDraft)return renderStorageForm(content);
 const panel=el('section','','lg-panel'), toolbar=el('div','','lg-toolbar'), filters=el('div','','lg-actions');
 for(const [value,label] of [[false,'보관 중'],[true,'출고 완료']]){
  const filter=button(label,()=>{if(value!==released)return loadStorage({released:value,page:0});},value===released);
  filter.setAttribute('aria-pressed',String(value===released));
  filters.append(filter);
 }
 const add=button('+ 보관 등록',()=>editStorage(),true);
 add.dataset.storageAdd='1';
 add.disabled=!!pending||!state.customers.length;
 toolbar.append(filters,add);
 panel.append(toolbar);
 if(!state.customers.length)panel.append(el('p','고객 관리에서 고객을 먼저 등록하세요.','lg-muted'));
 if(!storageData.items.length)panel.append(el('p',released?'출고 완료 내역이 없습니다.':'보관 중인 물품이 없습니다.','lg-muted'));
 const list=el('div','','lg-summary');
 list.dataset.storageList='1';
 for(const item of storageData.items){
  const card=el('article','','lg-card');
  card.append(el('h3',item.item_name),el('p',item.customer_name+' · '+item.quantity.toLocaleString('ko-KR')+'개'));
  card.append(el('p','선반 위치 · '+item.shelf),el('p','보관 시작일 · '+item.started_on));
  if(item.expected_on)card.append(el('p','보관 종료 예정일 · '+item.expected_on,'lg-muted'));
  if(item.note)card.append(el('p',item.note,'lg-muted'));
  if(released){
   const date=new Date(item.released_at).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'});
   card.append(el('p','출고일 · '+date));
  }else{
   const actions=el('div','','lg-pager');
   const edit=button('수정',()=>editStorage(item));
   const release=button('출고 처리',()=>{
    if(confirm(item.item_name+' '+item.quantity+'개를 출고 완료로 기록할까요?')){
     return mutate('storage.release',{id:item.id,revision:item.revision});
    }
   });
   edit.disabled=release.disabled=!!pending;
   actions.append(edit,release);card.append(actions);
  }
  list.append(card);
 }
 panel.append(list);
 if(page||storageData.more){
  const pager=el('div','','lg-pager');
  const previous=button('이전',()=>loadStorage({released,page:page-1}));
  const next=button('다음',()=>loadStorage({released,page:page+1}));
  previous.disabled=page===0;
  next.disabled=!storageData.more;
  pager.append(previous,el('span',String(page+1)),next);panel.append(pager);
 }
 content.append(panel);
}

function pager(parent){const bar=el('div','','lg-pager'),back=button('이전',()=>reload(page-1)),next=button('다음',()=>reload(page+1));back.disabled=page===0;next.disabled=(page+1)*50>=(tab==='customers'?state.entryCount:Math.max(state.quoteCount,state.entryCount));bar.append(back,el('span',(page+1)+'페이지'),next);parent.append(bar);}
function renderSettings(){
 const panel=el('section','','lg-panel');panel.append(el('h3','기본 단가 설정'),el('p','새 견적부터 적용','lg-muted'));const data=clone(state.settings.data),fields=el('div','','lg-fields');
 for(const [key,label] of [['shelf','선반 1칸 · 월'],['repack','재포장'],['individualLabel','개별 상품·내부 박스 서류·송장 추가 부착'],['bundle','합포장'],['photo','사진·실측']])field(fields,label,data[key],v=>{data[key]=Number(v);settingsDirty=true;},{type:'number'});
 for(const [key,label] of C.OPTIONAL_RATES){
  data[key]=C.optionalRate(data,key);
  field(fields,label,data[key],v=>{data[key]=v;settingsDirty=true;},{type:'number',max:100000000});
 }
 for(const [key,label] of Object.entries(C.BOXES))field(fields,label,data.boxes[key],v=>{data.boxes[key]=Number(v);settingsDirty=true;},{type:'number'});
 data.shipping.forEach((v,i)=>field(fields,'택배 '+(i+1)+'구간',v,n=>{data.shipping[i]=Number(n);settingsDirty=true;},{type:'number'}));panel.append(fields,button('기본 단가 저장',async()=>{const next=clone(data);
  try{for(const [key,label] of C.OPTIONAL_RATES)next[key]=C.integer(data[key],label,0,100000000);}
  catch(error){report(error.message,true);return;}
  await mutate('settings.save',{data:next,revision:state.settings.revision});},true));content.append(panel);
}
async function printQuote(){
 if(!confirmed||!permitted()||pending)return;
 const generation=epoch,owner=actor(),id=confirmed.id;
 busy=true;content.inert=true;
 try{
  const fresh=await app().rpc('get_logistics_workspace',{p_customer_id:confirmed.customer_id,p_query:confirmed.number,p_page:0});
  if(generation!==epoch||owner!==actor()||!permitted()||!root?.isConnected||confirmed?.id!==id)return;
  const current=fresh.quotes.find(q=>q.id===id),c=fresh.customers.find(c=>c.id===confirmed.customer_id);
  if(!current||!c||!Object.hasOwn(c,'latest_debit'))throw Error('WALLET_SUMMARY_UNAVAILABLE');
  state.customers=fresh.customers;confirmed={...confirmed,charged:current.charged};
  state.quotes=state.quotes.map(q=>q.id===id?{...q,charged:current.charged}:q);totals();
 }catch{report('충전금 최신 정보를 확인하지 못해 인쇄를 중단했습니다. 다시 시도해 주세요.',true);return;}
 finally{busy=false;if(content)content.inert=false;}
 printConfirmed();
}
function printConfirmed(onClose,review=false){
 cancelPrint?.();const printed=el('div','','lg');printed.id='logistics-print';const source=root.querySelector('[data-quote-sheet]'),sheet=source.cloneNode(true);
 // cloneNode does not preserve the live selection of a select element.
 const selections=source.querySelectorAll('select');sheet.querySelectorAll('select').forEach((n,i)=>{n.value=selections[i].value;});
 if(!Number(quote.discount))sheet.querySelector('[aria-label="할인액"]')?.closest('label')?.remove();
 const unused=new Set(quote.lines.filter(l=>(l.key==='individualLabel'&&!Number(l.quantity))||unusedAddon(l)).map(l=>l.key));
 let rowNo=0;
 for(const tr of sheet.querySelectorAll('tr[data-row]')){
  if(unused.has(tr.dataset.row))tr.remove();
  else tr.cells[0].textContent=String(++rowNo).padStart(2,'0');
 }
 sheet.querySelectorAll('.lg-no-print,button').forEach(n=>n.remove());sheet.querySelectorAll('input[type=checkbox]').forEach(n=>n.closest('label')?.remove());sheet.querySelector('[aria-label="수수료율 (%)"]')?.closest('label')?.remove();if(!quote.feeEnabled)sheet.querySelector('[data-amount=platform]')?.closest('.lg-billrow')?.remove();sheet.querySelectorAll('input,select,textarea').forEach(n=>{const value=n.tagName==='SELECT'?n.selectedOptions[0]?.textContent:n.type==='checkbox'?(n.checked?'적용':'미적용'):n.value;const text=el('span',n.getAttribute('aria-label')==='칸당 월 단가'?money(n.value):value||'—','lg-print-value');n.replaceWith(text);});
 const lastStage=Array.from(sheet.querySelectorAll('.lg-stage')).at(-1);
 if(lastStage&&!lastStage.nextElementSibling)lastStage.remove();
 if(review){
  sheet.querySelector('.lg-header h2').textContent='검토용 물류 견적서';
  sheet.querySelector('.lg-header .lg-muted').textContent='미확정 · 거래 및 충전금 차감 없음';
 }else{
  const summary=root.querySelector('[data-wallet-summary]').firstElementChild.cloneNode(true);
  summary.querySelectorAll('.lg-no-print').forEach(n=>n.remove());
  summary.append(el('p','조회: '+new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' (한국시간)','lg-help'));sheet.append(summary);
 }
 const notes=sheet.querySelector('.lg-terms');if(notes)sheet.append(notes);
 printed.append(sheet);document.body.append(printed);document.body.classList.add('lg-printing');
 const {customerName,issueDate}=review?{customerName:'검토용 '+(state.customers.find(c=>c.id===quote.customerId)?.name||'물류 견적서'),issueDate:quote.issueDate}:confirmed.snapshot;
 try{cancelPrint=printErpPdf(customerName||'물류 견적서',issueDate,()=>{clearPrint();onClose?.();});}catch(error){if(onClose)throw error;report('인쇄창을 열지 못했습니다. 다시 눌러 주세요.',true);}
}
function clearPrint(){cancelPrint=null;document.body.classList.remove('lg-printing');document.getElementById('logistics-print')?.remove();}
function resetStorage(){storageData=null;storageDraft=null;storageDirty=false;storageView={released:false,page:0};}
function revoke(){if(permitted()&&sessionOwner===actor())return;epoch++;pending=null;walletHistoryDraft=null;state=null;quote=null;confirmed=null;activeDraft=null;dirty=false;resetStorage();dismissReview();reviewOpener=null;root?.replaceChildren(el('p','이 메뉴를 사용할 권한이 없습니다.'));cancelPrint?.();}
for(const event of ['taejang-app-ready','taejang-capabilities-changed','taejang-menu-authority-changed'])document.addEventListener(event,revoke);
window.addEventListener('storage',event=>{if(event.key==='taejang-staff-session-v1')revoke();});
async function open(){
 if(!permitted())throw Error('LOGISTICS_FORBIDDEN');if(reviewDialog?.isConnected){tab=quoteReturn||'history';quoteReturn=null;}dismissReview();reviewOpener=null;if(sessionOwner!==actor()){state=null;quote=null;confirmed=null;activeDraft=null;dirty=false;pending=null;tab='quote';customer='';query='';page=0;customerSearch='';quoteReturn=null;resetStorage();}sessionOwner=actor();epoch++;root=el('section','','lg');const host=document.getElementById('dashboard-main');host.replaceChildren(root);
 const head=el('header','','lg-toolbar');head.append(el('h2','물류 관리'),button('새로고침',reload));tabs=el('nav','','lg-tabs');tabs.setAttribute('aria-label','물류 업무');tabs.setAttribute('role','tablist');for(const [key,label] of [['quote','견적 작성'],['customers','고객 관리'],['inbox','홈페이지 문의'],['members','회원 승인'],['topups','충전 관리'],['history','거래 내역'],['storage','보관 관리'],['settings','단가 설정']]){const b=button(label,()=>changeTab(key));b.dataset.tab=key;b.setAttribute('role','tab');tabs.append(b);}status=el('p','','lg-status');status.setAttribute('role','status');content=el('div');root.append(head,tabs,status,content);
 if(!document.querySelector('[data-logistics-style]')){const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('./logistics.css',import.meta.url).href;link.dataset.logisticsStyle='1';document.head.append(link);}
 try{const saved=sessionStorage.getItem(pendingKey());pending=saved?JSON.parse(saved):null;}catch{pending=null;}
 report('불러오는 중');try{await read();if(!quote)quote=C.draft(state.settings.data);if(tab==='storage'){await loadStorage();return;}render();report(pending?'미확인 저장 요청이 있습니다. 처리 결과를 확인하세요.':'');showRetry();}catch(e){report(message(e),true);}
}
window.TaejangLogistics={open,hasUnsavedChanges:()=>Boolean(root?.isConnected&&(dirty||settingsDirty||storageDirty||customerInputsDirty()||pending))};

// The customer print frame has its own module instance, no ERP session or RPC.
export function printCustomerQuote(doc,onClose){
 if(window===parent||window.TaejangApp||root||!doc.snapshot?.calculation)throw Error('Invalid print context');
 root=content=el('main');
 quote={...doc.snapshot,customerId:'self'};
 confirmed={id:'print',number:doc.number,snapshot:quote,charged:doc.charged};
 state={quotes:[confirmed],customers:[{id:'self',name:quote.customerName,balance:doc.balance,latest_debit:doc.latest_debit}]};
 renderQuote();
 if(!totals())throw Error('Invalid quote');
 printConfirmed(onClose);
}
