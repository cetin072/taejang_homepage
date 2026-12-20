import {printErpPdf, erpDocumentName} from './erp-pdf.mjs';
import {
  calculateQuotation, calculateQuotationAmounts, calculateQuotationLine, isQuotationItemEntered,
  quotationHtml, TAX_MODES, MAX_QUOTE_ITEMS
} from './general-quotation-document.mjs';

const money=new Intl.NumberFormat('ko-KR');
const dayInSeoul=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date());
const defaultSupplier={
  supplier:'농업회사법인 태장 주식회사',businessNumber:'157-86-03535',representative:'이영희',
  address:'경남 창원시 의창구 평산로 33, 신화 더 플렉스시티 422·423호'
};
const allowed=()=>{
  const app=window.TaejangApp;
  const sales=app?.hasCapabilityContract?.() && app.can?.('erp_sales.read')===true;
  return !!sales && (window.TaejangMenuAuthority?.allowed('erp_sales.manage',sales) ?? sales);
};

function el(tag,text='',className=''){
  const node=document.createElement(tag);
  node.textContent=text;
  if(className)node.className=className;
  return node;
}
function button(label,action,primary=false){
  const node=el('button',label,primary?'button primary':'button secondary');
  node.type='button';
  node.addEventListener('click',action);
  return node;
}
function field(parent,label,key,{type='text',value='',maxLength=120,min,max,step,options,required=false}={}){
  const entry=el(options?'select':type==='textarea'?'textarea':'input');
  entry.name=key;
  entry.required=required;
  if(options){
    entry.setAttribute('aria-label',label);
    for(const [code,name] of Object.entries(options))entry.append(new Option(name,code));
  }else if(type!=='textarea')entry.type=type;
  if(type==='text'||type==='textarea')entry.maxLength=maxLength;
  if(type==='number'){
    entry.min=String(min);
    entry.max=String(max);
    entry.step=String(step);
  }
  if(type==='textarea')entry.rows=3;
  entry.value=value;
  const wrap=el('label','','gq-field');
  wrap.append(el('span',label,'gq-field-label'),entry);parent.append(wrap);
  return entry;
}
function card(title,parent){
  const section=el('section','','platform-settings-card gq-card');
  const grid=el('div','','gq-fields');
  section.append(el('h3',title),grid);
  parent.append(section);
  return grid;
}
function style(){
  if(document.querySelector('link[data-general-quotation]'))return;
  const link=el('link');
  link.rel='stylesheet';
  link.href=new URL('./general-quotation.css',import.meta.url).href;
  link.dataset.generalQuotation='1';
  document.head.append(link);
}
async function downloadExcel(quote){
  const [{quotationXlsx}]=await Promise.all([
    import('./general-quotation-xlsx.mjs'),
    window.JSZip ? Promise.resolve() : import('./vendor/jszip-3.10.1.min.js')
  ]);
  if(!allowed())throw new Error('견적서를 출력할 권한을 확인해 주세요.');
  const data=await quotationXlsx(quote,window.JSZip);
  if(!allowed())throw new Error('견적서를 출력할 권한을 확인해 주세요.');
  const url=URL.createObjectURL(new Blob([data],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const anchor=el('a');
  anchor.href=url;
  anchor.download=erpDocumentName(quote.customer,quote.date)+'.xlsx';
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function partyStore(kind,nameField){
  const actor=window.TaejangApp?.getSession?.()?.user?.id;
  const key='taejang.quotation.parties.v1:'+actor+':'+kind;
  const active=()=>Boolean(actor && allowed() && window.TaejangApp?.getSession?.()?.user?.id===actor);
  function read(){
    if(!active())return null;
    try{
      const data=JSON.parse(localStorage.getItem(key));
      const valid=record=>typeof record?.id==='string' && typeof record.values?.[nameField]==='string';
      return {
        records:Array.isArray(data?.records)?data.records.filter(valid):[],
        recent:valid(data?.recent)?data.recent:null
      };
    }catch{return null;}
  }
  function write(data){
    if(!active())return false;
    try{localStorage.setItem(key,JSON.stringify(data));return true;}
    catch{return false;}
  }
  return {read,write};
}
function partyValues(fields){
  return Object.fromEntries(Object.entries(fields).map(([name,control])=>[name,control.value.trim()]));
}
function fillParty(fields,values){
  for(const [name,control] of Object.entries(fields)){
    control.value=typeof values?.[name]==='string'?values[name].slice(0,control.maxLength):'';
  }
}
function customerDetailsFields(parent){
  return {
    customerBusinessNumber:field(parent,'거래처 사업자등록번호','customerBusinessNumber'),
    customerContact:field(parent,'거래처 담당자·연락처','customerContact'),
    customerAddress:field(parent,'거래처 주소','customerAddress',{maxLength:200})
  };
}

function mountSupplierProfiles(parent,fields,refresh){
  const {read,write}=partyStore('supplier','supplier');
  const builtIn=defaultSupplier;
  const label='공급자';
  const nameField='supplier';
  const controls=el('div','','gq-party-picker gq-full');
  const picker=field(controls,'등록 '+label,'supplierProfile',{options:{'':'직접 입력'}});
  picker.removeAttribute('name');
  const save=button(label+' 등록',saveProfile);
  const status=el('p','','gq-party-status');
  status.setAttribute('role','status');
  status.hidden=true;
  controls.append(save,status);
  parent.prepend(controls);
  function report(message){
    status.textContent=message;
    status.hidden=!message;
  }
  function savedRecord(data,id){
    return data.records.find(record=>record.id===id);
  }
  function draw(data,id){
    picker.replaceChildren(new Option('직접 입력',''));
    picker.append(new Option('태장 기본 정보','default'));
    for(const record of data.records){
      const number=record.values.businessNumber||record.values.customerBusinessNumber;
      const name=record.values[nameField];
      picker.append(new Option(number?name+' ('+number+')':name,record.id));
    }
    picker.value=savedRecord(data,id)||id==='default'?id:'';
    updateButton(data);
  }
  function updateButton(data){
    save.textContent=label+(savedRecord(data,picker.value)?' 수정 저장':' 등록');
  }
  function remember(){
    const current=partyValues(fields);
    if(!current[nameField])return;
    const data=read();
    if(!data)return;
    data.recent={id:picker.value,values:current};
    write(data);
  }
  function saveProfile(){
    const current=partyValues(fields);
    if(!current[nameField]){
      report(label+' 이름을 입력해 주세요.');
      fields[nameField].focus();
      return;
    }
    const data=read();
    if(!data){report('등록 정보를 읽을 수 없습니다. 입력은 유지했습니다.');return;}
    const existing=savedRecord(data,picker.value);
    const record={id:existing?.id??crypto.randomUUID(),values:current};
    if(existing)data.records=data.records.map(old=>old.id===record.id?record:old);
    else data.records.push(record);
    data.recent=record;
    if(!write(data)){report('이 브라우저에 저장할 수 없습니다. 입력은 유지했습니다.');return;}
    draw(data,record.id);
    report(existing?'등록 정보를 수정했습니다.':'등록했습니다.');
  }
  picker.addEventListener('change',()=>{
    const data=read();
    if(!data)return;
    fillParty(fields,picker.value==='default'?builtIn:savedRecord(data,picker.value)?.values);
    updateButton(data);
    remember();
    report('');
    refresh();
  });
  for(const control of Object.values(fields))control.addEventListener('input',()=>{remember();report('');});
  const data=read()??{records:[],recent:null};
  draw(data,data.recent?.id??'default');
  fillParty(fields,data.recent?.values??builtIn);
}

const CUSTOMER_PAGE_SIZE=20;
const compactSearch=value=>String(value??'').normalize('NFKC').toLocaleLowerCase('ko-KR').replace(/[\s-]+/g,'');

function customerList(parent,store,actionLabel,onAction){
  const search=field(parent,'거래처 검색','customerSearch',{type:'search'});
  search.placeholder='거래처명, 사업자번호, 담당자·연락처';
  const summary=el('p','','gq-party-note');
  summary.setAttribute('role','status');
  const list=el('ul','','gq-customer-list');
  const pager=el('div','','gq-actions gq-pager');
  const previous=button('이전',()=>{page--;draw();});
  const next=button('다음',()=>{page++;draw();});
  const pageInfo=el('span');
  pager.append(previous,pageInfo,next);
  parent.append(summary,list,pager);
  let page=0;
  function draw(){
    const data=store.read();
    const terms=search.value.trim().split(/\s+/).map(compactSearch);
    const records=(data?.records??[]).filter(({values})=>{
      const keys=[values.customer,values.customerBusinessNumber,values.customerContact].map(compactSearch);
      return terms.every(term=>keys.some(key=>key.includes(term)));
    }).sort((a,b)=>a.values.customer.localeCompare(b.values.customer,'ko-KR',{numeric:true}));
    const pages=Math.max(1,Math.ceil(records.length/CUSTOMER_PAGE_SIZE));
    page=Math.min(page,pages-1);
    list.replaceChildren();
    for(const record of records.slice(page*CUSTOMER_PAGE_SIZE,(page+1)*CUSTOMER_PAGE_SIZE)){
      const row=el('li');
      const info=el('div','','gq-customer-info');
      const {customer,customerBusinessNumber,customerContact}=record.values;
      info.append(el('strong',customer));
      const description=[customerBusinessNumber,customerContact].filter(Boolean).join(' · ');
      if(description)info.append(el('span',description,'gq-party-note'));
      const action=button(actionLabel,()=>onAction(record,draw));
      action.setAttribute('aria-label',customer+' '+actionLabel);
      row.append(info,action);
      list.append(row);
    }
    summary.textContent=!data?'등록 정보를 읽을 수 없습니다.':
      records.length?'검색 결과 '+money.format(records.length)+'건':
      data.records.length?'검색 조건에 맞는 거래처가 없습니다.':'등록된 거래처가 없습니다.';
    pager.hidden=pages===1;
    previous.disabled=page===0;
    next.disabled=page===pages-1;
    pageInfo.textContent=(page+1)+' / '+pages+' 페이지';
  }
  search.addEventListener('input',()=>{page=0;draw();});
  draw();
  return {draw,search};
}

function customerDialog(root,titleText,fallback){
  const opener=document.activeElement;
  const dialog=el('dialog','','gq-customer-dialog');
  const title=el('h3',titleText);
  title.id='gq-customer-dialog-title';
  dialog.setAttribute('aria-labelledby',title.id);
  dialog.append(title);
  dialog.addEventListener('close',()=>{
    dialog.remove();
    (opener?.isConnected?opener:fallback)?.focus({preventScroll:true});
  },{once:true});
  return {dialog,show:()=>{root.append(dialog);dialog.showModal();}};
}

function mountCustomers(root,panel,quoteFields,onUse){
  const store=partyStore('customer','customer');
  const selected=store.read()?.recent;
  let selectedId=selected?.id??'';
  fillParty(quoteFields,selected?.values);
  function remember(){
    const values=partyValues(quoteFields);
    if(!values.customer)return;
    const data=store.read();
    if(!data)return;
    data.recent={id:selectedId,values};
    store.write(data);
  }
  for(const control of Object.values(quoteFields))control.addEventListener('input',remember);

  const manage=el('section','','platform-settings-card gq-card');
  const manageStatus=el('p','','gq-party-note');
  manageStatus.setAttribute('role','status');
  const register=button('거래처 등록',()=>editCustomer(),true);
  const tools=el('div','','gq-toolbar');
  tools.append(el('h3','거래처 목록'),register);
  manage.append(tools,el('p','등록 정보는 로그인 계정별로 이 브라우저에 저장됩니다.','gq-party-note'),manageStatus);
  const directory=customerList(manage,store,'수정',record=>editCustomer(record));
  panel.append(manage);

  function editCustomer(record){
    manageStatus.textContent='';
    const {dialog,show}=customerDialog(root,record?'거래처 정보 수정':'거래처 등록',directory.search);
    const form=el('form','','gq-customer-form');
    const fields=el('div','','gq-fields');
    const name=field(fields,'거래처명','customer',{required:true});
    const controls={customer:name,...customerDetailsFields(fields)};
    fillParty(controls,record?.values);
    const status=el('p','','message');
    status.setAttribute('role','status');
    status.hidden=true;
    function report(message){status.textContent=message;status.hidden=false;}
    const actions=el('div','','gq-actions');
    const save=el('button','저장','button primary');
    save.type='submit';
    if(!record)actions.append(button('현재 견적의 거래처 가져오기',()=>{fillParty(controls,partyValues(quoteFields));name.focus();}));
    actions.append(save,button('닫기',()=>dialog.close()));
    form.append(fields,status,actions);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      const values=partyValues(controls);
      if(!values.customer){report('거래처명을 입력해 주세요.');name.focus();return;}
      const data=store.read();
      if(!data){report('등록 정보를 읽을 수 없습니다. 입력은 유지했습니다.');return;}
      if(record){
        const index=data.records.findIndex(saved=>saved.id===record.id);
        if(index<0||JSON.stringify(data.records[index].values)!==JSON.stringify(record.values)){
          report('다른 화면에서 거래처 정보가 변경되었습니다. 목록에서 다시 열어 주세요.');
          return;
        }
        data.records[index]={id:record.id,values};
      }else{
        data.records.push({id:crypto.randomUUID(),values});
      }
      if(!store.write(data)){report('이 브라우저에 저장할 수 없습니다. 입력은 유지했습니다.');return;}
      manageStatus.textContent=record?'거래처 정보를 수정했습니다.':'거래처를 등록했습니다.';
      if(!record){
        directory.search.value=values.customer;
        directory.search.dispatchEvent(new Event('input'));
      }else{
        directory.draw();
      }
      dialog.close();
    });
    dialog.append(form);
    show();
    name.focus();
  }

  function openPicker(){
    const {dialog,show}=customerDialog(root,'거래처 불러오기');
    const list=customerList(dialog,store,'선택',(record,draw)=>{
      const latest=store.read()?.records.find(saved=>saved.id===record.id);
      if(!latest){draw();list.search.focus();return;}
      selectedId=latest.id;
      fillParty(quoteFields,latest.values);
      remember();
      onUse();
      dialog.close();
    });
    dialog.append(button('닫기',()=>dialog.close()));
    show();
    list.search.focus();
  }
  return {openPicker,refreshDirectory:directory.draw};
}

function mountTabs(root,entries,onSelect){
  const tabs=el('div','','gq-tabs');
  tabs.setAttribute('role','tablist');
  tabs.setAttribute('aria-label','공용 견적서 메뉴');
  const controls=entries.map(([key,label,panel],index)=>{
    const tab=button(label,()=>select(index));
    tab.id='gq-tab-'+key;
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',panel.id='gq-panel-'+key);
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-labelledby',tab.id);
    tabs.append(tab);
    return tab;
  });
  function select(index){
    entries.forEach(([, ,panel],i)=>{
      panel.hidden=i!==index;
      controls[i].tabIndex=i===index?0:-1;
      controls[i].setAttribute('aria-selected',String(i===index));
    });
    onSelect(index);
  }
  tabs.addEventListener('keydown',event=>{
    const index=controls.indexOf(event.target);
    const target={ArrowLeft:(index+controls.length-1)%controls.length,ArrowRight:(index+1)%controls.length,Home:0,End:controls.length-1}[event.key];
    if(index<0||target===undefined)return;
    event.preventDefault();
    select(target);
    controls[target].focus();
  });
  root.prepend(tabs);
  select(0);
}

const COMMON_UNITS=['개','세트','박스','포','병','묶음','kg','g','L','mL','m','㎡','월','회','건'];
const ITEM_COLUMNS=['품명','규격·모델','단위','수량','단가 (원)','금액 (원)','비고'];

function quantityStepper(row){
  const input=field(row,'수량','quantity',{type:'number',value:'1',min:0.001,max:1000000,step:0.001});
  const control=el('div','','gq-quantity');
  const label=input.parentElement;
  label.before(control);
  control.append(label);
  function step(delta){
    const current=input.valueAsNumber;
    const next=(Math.round((Number.isFinite(current)?current:0)*1000)+delta*1000)/1000;
    if(next<Number(input.min)||next>Number(input.max))return;
    input.value=String(next);
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  const arrows=el('div','','gq-stepper');
  for(const [symbol,label,delta] of [['▴','수량 늘리기',1],['▾','수량 줄이기',-1]]){
    const arrow=button(symbol,()=>step(delta));
    arrow.setAttribute('aria-label',label);
    arrow.tabIndex=-1;
    arrows.append(arrow);
  }
  control.append(arrows);
  input.addEventListener('keydown',event=>{
    if(event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;
    event.preventDefault();
    step(event.key==='ArrowUp'?1:-1);
  });
}

export function mountGeneralQuotation(host){
  if(!allowed())throw new Error('GENERAL_QUOTATION_FORBIDDEN');
  style();
  const root=el('section','','general-quotation');
  const form=el('form','','app-authoring gq-editor');
  const directory=el('div');
  const heading=el('h2','공용 견적서');
  const meta=card('견적 정보',form);
  const customer=field(meta,'거래처','customer',{required:true});
  const customerDetails=el('details','','gq-full');
  customerDetails.append(el('summary','거래처 상세 정보'));
  const customerFields=el('div','','gq-fields');
  const customerParty={customer,...customerDetailsFields(customerFields)};
  customerDetails.append(customerFields);
  field(meta,'건명','subject');
  field(meta,'견적일','date',{type:'date',value:dayInSeoul(),required:true});
  field(meta,'유효기간','validity',{value:'견적일로부터 30일'});
  field(meta,'결제 조건','payment');
  field(meta,'부가세 기준','taxMode',{options:TAX_MODES,value:'included'});
  meta.append(customerDetails);
  const customers=mountCustomers(root,directory,customerParty,refresh);
  const customerActions=el('div','','gq-actions gq-full');
  customerActions.append(button('거래처 불러오기',customers.openPicker));
  meta.prepend(customerActions);
  const itemCard=el('section','','platform-settings-card gq-card');
  const items=el('div','','gq-items');
  const add=button('+ 품목 추가',()=>addItem(true));
  add.classList.add('gq-add-item');
  const itemHeader=el('div','','gq-item gq-item-header');
  itemHeader.setAttribute('aria-hidden','true');
  for(const label of ITEM_COLUMNS)itemHeader.append(el('span',label));
  itemCard.append(el('h3','품목'),itemHeader,items,add);
  form.append(itemCard);
  const details=el('details','','platform-settings-card gq-card');
  details.append(el('summary','공급자 정보 · 배송·입금 안내'));
  const supplierFields=el('div','','gq-fields');
  const supplierParty={
    supplier:field(supplierFields,'공급자 상호','supplier',{required:true}),
    businessNumber:field(supplierFields,'사업자등록번호','businessNumber'),
    representative:field(supplierFields,'대표자','representative'),
    contact:field(supplierFields,'담당자·연락처','contact'),
    address:field(supplierFields,'주소','address',{maxLength:200}),
    bank:field(supplierFields,'입금 계좌','bank',{maxLength:180})
  };
  mountSupplierProfiles(supplierFields,supplierParty,refresh);
  field(supplierFields,'배송·기타사항','notes',{type:'textarea',maxLength:500}).parentElement.classList.add('gq-full');
  details.append(supplierFields);
  const amountFields=card('견적 금액',form);
  const discount=field(amountFields,'할인·절사 (원)','discount',{type:'number',value:'0',min:0,max:1000000000000,step:1});
  discount.parentElement.classList.add('gq-discount');
  const amounts=el('dl','','gq-totals');
  const totals={};
  for(const [key,label] of [['subtotal','품목 합계'],['supply','공급가액'],['vat','부가세'],['total','최종 견적액']]){
    const block=el('div');
    totals[key]=el('dd','—');
    block.append(el('dt',label),totals[key]);
    amounts.append(block);
  }
  amountFields.append(amounts);
  const amountStatus=el('p','','gq-party-note gq-full');
  amountStatus.hidden=true;
  amountFields.append(amountStatus);
  form.append(details);
  const status=el('p','','message');
  status.setAttribute('role','status');
  status.hidden=true;
  function report(message){
    status.textContent=message;
    status.hidden=!message;
  }
  function readItem(row){
    const item=Object.fromEntries(Array.from(row.querySelectorAll('[data-item-field]'),
      input=>[input.dataset.itemField,input.value.trim()]));
    if(item.unit==='custom')item.unit=row.querySelector('[data-custom-unit]').value.trim();
    return item;
  }
  function snapshot(){
    return calculateQuotation({...Object.fromEntries(new FormData(form)),items:Array.from(items.children,readItem)});
  }
  function refresh(){
    add.disabled=items.childElementCount>=MAX_QUOTE_ITEMS;
    report('');
    let subtotal=0, calculated=0, incomplete=0;
    for(const row of items.children){
      const item=readItem(row);
      const output=row.querySelector('output');
      output.textContent='—';
      if(!isQuotationItemEntered(item))continue;
      try{
        const {amount}=calculateQuotationLine(item.quantity,item.unitPrice);
        output.textContent=money.format(amount);
        subtotal+=amount;
        calculated++;
      }catch{incomplete++;}
    }
    let amounts={};
    let warning=incomplete?'수량과 단가가 입력된 품목만 합계에 반영됩니다.':'';
    if(calculated){
      amounts={subtotal};
      try{amounts=calculateQuotationAmounts(subtotal,discount.value,form.elements.taxMode.value);}
      catch(error){warning=error.message;}
    }
    for(const [key,output] of Object.entries(totals))output.textContent=Object.hasOwn(amounts,key)?money.format(amounts[key])+'원':'—';
    amountStatus.textContent=warning;
    amountStatus.hidden=!warning;
  }
  function addItem(focus=false){
    if(items.childElementCount>=MAX_QUOTE_ITEMS)return;
    const row=el('div','','gq-item');
    const name=field(row,'품명','name');
    field(row,'규격·모델','spec');
    const unitCell=el('div','','gq-unit');
    row.append(unitCell);
    const unit=field(unitCell,'단위','unit',{options:{'':'선택',...Object.fromEntries(COMMON_UNITS.map(value=>[value,value])),custom:'직접 입력'}});
    const custom=field(unitCell,'직접 입력 단위','customUnit',{maxLength:12});
    custom.dataset.customUnit='1';
    custom.placeholder='단위 입력';
    function syncUnit(){
      custom.parentElement.hidden=unit.value!=='custom';
      custom.required=unit.value==='custom';
    }
    syncUnit();
    unit.addEventListener('change',()=>{syncUnit();if(!custom.parentElement.hidden)custom.focus();});
    quantityStepper(row);
    field(row,'단가 (원)','unitPrice',{type:'number',min:0,max:1000000000,step:1});
    const amount=el('div','','gq-item-amount');
    const output=el('output','—');
    output.setAttribute('aria-label','품목 금액 (원)');
    output.setAttribute('aria-live','off');
    amount.append(el('span','금액 (원)','gq-field-label'),output);
    row.append(amount);
    field(row,'비고','memo');
    for(const input of row.querySelectorAll('input,select')){
      if(input!==custom)input.dataset.itemField=input.name;
      input.removeAttribute('name');
    }
    const remove=button('삭제',()=>{
      const next=row.nextElementSibling||row.previousElementSibling;
      row.remove();
      if(!items.childElementCount)addItem(true);
      else next.querySelector('input')?.focus();
      refresh();
    });
    remove.setAttribute('aria-label','품목 행 삭제');
    row.append(remove);items.append(row);
    if(focus)name.focus();
    refresh();
  }
  function exportFromForm(action){
    if(!allowed()){report('견적서를 출력할 권한을 확인해 주세요.');return;}
    if(!form.checkValidity()){
      const invalid=form.querySelector(':invalid');
      const collapsed=invalid?.closest('details');
      if(collapsed)collapsed.open=true;
      form.reportValidity();
      return;
    }
    let quote;
    try{quote=snapshot();}catch(error){report(error.message);return;}
    report('');
    action(quote);
  }
  function excel(quote,control,onError=report){
    control.disabled=true;
    void downloadExcel(quote).catch(()=>onError('엑셀 파일을 만들지 못했습니다. 입력은 유지했습니다. 다시 시도해 주세요.'))
      .finally(()=>{control.disabled=false;});
  }
  function preview(quote){
    const opener=document.activeElement;
    const modal=el('dialog','','gq-preview');
    const title=el('h3','견적서 미리보기');
    title.id='gq-preview-title';modal.setAttribute('aria-labelledby',title.id);
    const frame=el('iframe');
    frame.title='견적서 인쇄 미리보기';
    frame.setAttribute('sandbox','allow-same-origin allow-modals');
    const scrollHint=el('p','표를 좌우로 밀어 확인할 수 있습니다.','gq-preview-scroll');
    const actions=el('div','','gq-actions');
    const feedback=el('p','','message');
    feedback.setAttribute('role','status');
    feedback.hidden=true;
    const show=message=>{feedback.textContent=message;feedback.hidden=false;};
    const print=button('인쇄 · PDF로 저장',()=>{
      if(!allowed()){show('견적서를 출력할 권한을 확인해 주세요.');return;}
      try{printErpPdf(quote.customer,quote.date,undefined,frame.contentWindow);}
      catch{show('인쇄창을 열지 못했습니다. 다시 시도해 주세요.');}
    },true);
    print.disabled=true;
    frame.addEventListener('load',async()=>{
      const doc=frame.contentDocument;
      if(!doc?.querySelector('table'))return;
      await doc.fonts.ready;
      if(frame.contentDocument===doc)print.disabled=false;
    });
    frame.srcdoc=quotationHtml(quote);
    const download=button('엑셀 다운로드',()=>excel(quote,download,show));
    actions.append(print,download,button('닫기',()=>modal.close()));
    modal.append(title,actions,feedback,scrollHint,frame);form.append(modal);
    modal.addEventListener('close',()=>{modal.remove();opener?.focus();},{once:true});
    modal.showModal();
  }
  const actions=el('div','','gq-actions');
  const download=button('엑셀 다운로드',()=>exportFromForm(quote=>excel(quote,download)));
  actions.append(button('견적서 미리보기',()=>exportFromForm(preview),true),download,
    button('새 견적서',()=>{if(window.confirm('품목과 견적 조건을 비우고 새 견적서를 작성할까요?'))mountGeneralQuotation(host);}));
  form.append(status,actions);
  form.addEventListener('input',refresh);
  form.addEventListener('submit',event=>{event.preventDefault();exportFromForm(preview);});
  root.append(form,directory);
  mountTabs(root,[['quote','견적서 작성',form],['customers','거래처 목록',directory]],index=>{
    if(index===1)customers.refreshDirectory();
  });
  host.replaceChildren(heading,root);
  addItem();
  customer.focus();
}
