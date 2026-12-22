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
  const alerts = await page.evaluate(() => {
    const check = (department_name,org_units,employment_status='active') =>
      window.TaejangEmployeeViews.departmentIssue({department_name,org_units,employment_status});
    return [check(null,[]),check(null,['포장팀']),check('포장',['포장팀']),
      check('민화',['테라리움팀','민화팀']),check('물류',['포장팀']),check(null,[],'departed')];
  });
  assert.deepEqual(alerts,['부서 미배치','주부서 미지정','','','부서 불일치','']);
  await page.close();
}
