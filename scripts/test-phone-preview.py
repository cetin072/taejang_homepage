"""Run against intercepted local files only, with Python Playwright."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = Path(__file__).resolve().parents[1]
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROME_BIN'))
    for scenario in ['record','remote','corrected','blocked','pending','denied','outside','preview','holiday','duplicate','expired']:
        page = browser.new_page(viewport={'width':390,'height':844},has_touch=True)
        page.set_default_timeout(2200)
        page.on('dialog',lambda d:d.accept())
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        day=dict(work_date='2026-12-31',attendance_required=True,is_workday=scenario!='holiday',
                 remote_work=scenario=='remote',clock_in_available=True)
        recorded=dict(status='corrected',event_at='2026-12-31T09:00:00+09:00')
        if scenario=='corrected': day['clock_in']=recorded
        writes=[]
        reads=[]
        host='https://preview.invalid' if scenario=='preview' else 'https://taejang.co.kr'
        def serve(route):
            path=route.request.url.split('?')[0].removeprefix(host)
            op=path.split('/')[-1]
            if path=='/.netlify/functions/staff-config':
                return route.fulfill(json={'url':host,'publishableKey':'sample'})
            if path=='/staff/': path='/staff/index.html'
            if path.startswith(('/staff/','/app/')):
                f=base/path[1:]
                return route.fulfill(path=f) if f.is_file() else route.abort()
            if op=='get_my_access_context':
                return route.fulfill(json=dict(account_status={'blocked':'departed','pending':'pending'}.get(scenario,'active'),roles=['general_worker']))
            if op=='get_my_attendance_today':
                reads.append(op)
                if scenario=='duplicate' and len(reads)>1:day['clock_in']=recorded
                if scenario=='expired' and len(reads)==1:return route.fulfill(status=401,json={})
                return route.fulfill(json=day)
            if op=='token':return route.fulfill(json=dict(access_token='renewed',refresh_token='new',user={'id':'sample'}))
            if op=='get_my_notice_list':return route.fulfill(json=[])
            if op=='record_attendance_event':
                body=route.request.post_data_json
                writes.append(body)
                if scenario=='outside':return route.fulfill(json=dict(ok=False,code='OUTSIDE_GEOFENCE'))
                day[body['p_event_type']]=recorded
                return route.fulfill(json=dict(ok=True))
            return route.abort()
        page.route('**/*',serve)
        page.add_init_script("""localStorage.setItem('taejang-staff-session-v1',JSON.stringify({access_token:'test',refresh_token:'refresh',user:{id:'sample'}}));
        navigator.permissions.query=async()=>({state:"prompt"}); navigator.geolocation.watchPosition=(ok,bad)=>"""+("bad({code:1})" if scenario=='denied' else "ok({coords:{latitude:1,longitude:2,accuracy:3}})"))
        page.goto(host+'/staff/?phone=1')
        if scenario in ('blocked','pending'):
            page.locator('#'+scenario+'-panel').wait_for()
            assert not reads
        else:
            page.locator('#phone:not([aria-busy])').wait_for()
            clock=page.locator('.clock')
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            if scenario in ('preview','holiday'):assert clock.is_disabled()
            else:
                clock.evaluate('e=>{e.click();e.click()}')
                page.locator('#phone:not([aria-busy])').wait_for()
                if scenario in ('duplicate','denied'):assert not writes
                else:
                    assert len(writes)==1
                    assert writes[0]['p_latitude']==(None if scenario=='remote' else 1)
                    assert writes[0]['p_event_type']==('clock_out' if scenario=='corrected' else 'clock_in')
                if scenario=='outside':assert '근무지' in page.locator('#phone [role=status]').inner_text()
                if scenario=='record':page.screenshot(path='/tmp/staff-record.png')
        assert not errors,errors
        print(scenario,'PASS')
        page.close()
    browser.close()
