import assert from 'node:assert/strict';
export async function checkOrgRoster(browser) {
  const page = await browser.newPage();
  await page.setContent('<main></main>');
  for (const name of ['employee-organization','employee-management-views']) {
    await page.addScriptTag({path:'app/assets/'+name+'.js'});
  }
  for (const can_edit of [false,true]) {
    await page.evaluate(async can_edit => {
      const a = {person_id:'1',full_name:'가상직원',title:'사원',unit_id:'u',site_id:'s'};
      const review = {...a,person_id:'review',full_name:'[PLAY-REVIEW] Google Play Reviewer'};
      window.TaejangApp = {rpc:async () => ({
        can_edit, sites:[{name:'본사',id:'s'}], units:[{id:'u',name:'운영팀',kind:'team'}],
        people:can_edit ? [{id:'review',name:review.full_name},{id:'1',name:'가상직원',position_name:'사원',worksite_id:'s'}] : [],
        placements:[review,{...a,person_id:'2',full_name:'강사예시',title:'민화 강사',external_instructor:true}],
        automatic:[a,review,{...a,person_id:'2'}, {...a,person_id:'3',unit_id:null,site_id:null,full_name:'신규직원'},
          {...a,person_id:'4',unit_id:null,department:'생산',full_name:'생산직원'}]
      })};
      await window.TaejangEmployeeOrganization.open(document.querySelector('main'),()=>{});
    },can_edit);
    const body = await page.locator('main').innerText();
    assert.doesNotMatch(body,/PLAY-REVIEW/);
    for (const label of ['부서 미배정','생산','구성원 4명','외부 강사','신규직원']) assert.ok(body.includes(label),label);
    assert.equal(await page.locator('.org-person').count(),4);
    assert.equal(body.includes('조직도 편집'), can_edit);
    await page.locator('main select').selectOption('s');
    assert.equal(await page.locator('.org-person').count(),3);
    if (can_edit) {
      await page.getByText('조직도 편집').click();
      await page.getByText('배치 지정').click();
      assert.equal(await page.locator('dialog select').nth(1).inputValue(),'1');
      assert.doesNotMatch(await page.locator('dialog select').nth(1).textContent(),/PLAY-REVIEW/);
      await page.keyboard.press('Escape');
    }
  }
  // A direct placement preserves its original title in storage, but the chart
  // must follow the current HR position on every fresh open, even for readers.
  await page.addStyleTag({path:'app/assets/employee-management.css'});
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:900});
    for (const canEdit of [true,false]) {
      await page.evaluate(async canEdit => {
        const root = document.querySelector('main');
        const a={person_id:'a',full_name:'가상 인턴',title:'일반 근로자',unit_id:'u',site_id:'s',id:'p1',revision:1};
        const b={person_id:'b',full_name:'가상 인턴',title:'일반 근로자',unit_id:'u',site_id:'s',id:'p2',revision:1};
        const c={person_id:'c',full_name:'가상 겸직',title:'운영팀장',unit_id:'u',site_id:'s',position_name:'팀장',placement_role:'운영팀장'};
        const d={...c,title:'홍보팀장',unit_id:'v',placement_role:'홍보팀장'};
        const e={person_id:'e',full_name:'가상 강사',title:'민화 강사',unit_id:'u',site_id:'s',external_instructor:true};
        const g={person_id:'g',full_name:'가상 반장',title:'민화 직원',unit_id:'u',site_id:'s',position_name:'업무 반장',placement_role:'민화 직원'};
        const h={person_id:'h',full_name:'가상 지원 겸임',title:'근로지원인',unit_id:'u',site_id:'s',position_name:'사원',placement_role:'근로지원인',concurrent_work_assistant:true,remote_work:true};
        const i={person_id:'i',full_name:'가상 지원인',title:'근로지원인',unit_id:'u',site_id:'s',position_name:'근로지원인',concurrent_work_assistant:true};
        window.hrPositions={a:'일반 근로자',b:'일반 근로자'};
        window.TaejangApp={rpc:async name=>{
          if(name!=='get_employee_org_chart') throw Error('unexpected write: '+name);
          return {can_edit:canEdit,sites:[{id:'s',name:'본사'}],units:[{id:'u',kind:'team',name:'민화팀'},{id:'v',kind:'team',name:'홍보팀'}],
            people:canEdit?[a,b,c,e,g,h,i].map(m=>({id:m.person_id,name:m.full_name,position_name:hrPositions[m.person_id] || m.position_name,worksite_id:'s'})):[],
            placements:[{...a,position_name:hrPositions.a},{...b,position_name:hrPositions.b},c,d,e,g,h,i],
            automatic:[]};
        }};
        await window.TaejangEmployeeOrganization.open(root,()=>{});
      },canEdit);
      const roster=page.locator('main .org-members');
      assert.equal(await roster.getByText('일반 근로자',{exact:true}).count(),2);
      await page.evaluate(async ()=>{
        window.hrPositions.a='인턴';
        await window.TaejangEmployeeOrganization.open(document.querySelector('main'),()=>{});
      });
      assert.equal(await roster.getByText('인턴',{exact:true}).count(),1);
      assert.equal(await roster.getByText('일반 근로자',{exact:true}).count(),1);
      await page.evaluate(async ()=>{
        window.hrPositions.b='인턴';
        await window.TaejangEmployeeOrganization.open(document.querySelector('main'),()=>{});
      });
      assert.equal(await roster.getByText('인턴',{exact:true}).count(),2);
      assert.equal(await roster.getByText('일반 근로자',{exact:true}).count(),0);
      assert.equal(await roster.getByText(/부서 역할:/).count(),0);
      assert.equal(await roster.getByText('팀장',{exact:true}).count(),2);
      assert.equal(await roster.locator('.org-role').count(),await roster.locator('.org-person').count());
      assert.equal(await roster.getByText('겸직',{exact:true}).count(),2);
      assert.equal(await roster.getByText('민화 강사',{exact:true}).count(),1);
      assert.equal(await roster.getByText('업무 반장',{exact:true}).count(),1);
      const assistant=roster.locator('.org-person').filter({hasText:'가상 지원 겸임'});
      assert.equal(await assistant.getByText('근로지원인',{exact:true}).count(),1);
      assert.equal(await assistant.getByText('재택',{exact:true}).count(),1);
      const mainAssistant=roster.locator('.org-person').filter({hasText:'가상 지원인'});
      assert.equal(await mainAssistant.getByText('근로지원인',{exact:true}).count(),1);
      assert.equal(await mainAssistant.locator('.org-tag').count(),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      assert.equal(await page.getByText(/전체 근무지 배치 확인/).count(),0);
      if(canEdit){
        await page.getByText('조직도 편집',{exact:true}).click();
        await roster.getByRole('button',{name:'수정',exact:true}).first().click();
        assert.equal(await page.getByLabel('직책',{exact:true}).inputValue(),'인턴');
        await page.getByRole('button',{name:'취소',exact:true}).click();
      }
    }
  }
  await page.evaluate(() => {
    const el = (name,text) => Object.assign(document.createElement(name),{textContent:text || ''});
    const views = window.TaejangEmployeeViews.create({el,input:()=>el('input'),select:()=>el('select'),
      field:(_,control)=>control,listState:{search:''}});
    document.body.replaceChildren(views.employeeList({employees:[],external_instructors:[
      {full_name:'가상강사',assignment:'민화 강사'},{full_name:'외부강사',assignment:'테라리움 강사'}]}));
  });
  await page.getByText('외부 강사 · 2명').click();
  assert.match(await page.locator('body').innerText(),/테라리움 강사/);
  assert.equal(await page.locator('[data-employee-id]').count(),0);
  await page.evaluate(() => {
    const el = (name,text) => Object.assign(document.createElement(name),{textContent:text || ''});
    const views = window.TaejangEmployeeViews.create({el,input:()=>el('input'),select:()=>el('select'),
      field:(_,control)=>control,listState:{search:''}});
    document.body.replaceChildren(views.employeeList({employees:[],external_members:[
      {person_id:'x',full_name:'가상 고문',department:'이사·고문',assignment:'고문'},
      {person_id:'y',full_name:'가상 민화 강사',department:'민화팀',assignment:'민화 강사'},
      {person_id:'z',full_name:'가상 테라리움 강사',department:'테라리움팀',assignment:'테라리움 강사'}]}));
  });
  await page.getByText('외부 구성원 · 3명',{exact:true}).waitFor();
  assert.equal(await page.locator('details').isVisible(),true);
  assert.match(await page.locator('details').innerText(),/가상 고문/);
  assert.match(await page.locator('details').innerText(),/근태 제외/);
  assert.equal(await page.locator('[data-employee-id]').count(),0);
  await page.locator('input').fill('고문');
  assert.match(await page.locator('details').innerText(),/외부 구성원 · 1명/);
  assert.doesNotMatch(await page.locator('details').innerText(),/가상 민화 강사/);
  const alerts = await page.evaluate(() => {
    const check = (department_name,org_units,employment_status='active') =>
      window.TaejangEmployeeViews.departmentIssue({department_name,org_units,employment_status});
    return [check(null,[]),check(null,['포장팀']),check('포장',['포장팀']),
      check('민화',['테라리움팀','민화팀']),check('물류',['포장팀']),check(null,[],'departed')];
  });
  assert.deepEqual(alerts,['부서 미배치','주부서 미지정','','','부서 불일치','']);
  await page.close();
}
