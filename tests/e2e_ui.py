"""Browser tests: student + admin flows on desktop and phone. Run: python3 tests/e2e_ui.py  (needs playwright, starts its own server)."""
import os, sys, socket, subprocess, tempfile, time, struct, zlib
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ADMIN, STU = 'nsingh1_be23@thapar.edu', 'someone.student@example.com'
res = []
def check(name, ok, info=''):
    res.append(ok); print(('PASS ' if ok else 'FAIL ') + name + (' - ' + str(info) if info and not ok else ''))
def png(path):
    w = h = 64; raw = b''.join(b'\0' + bytes([(x * 4) % 256, (y * 4) % 256, 120]) * 1 * 1 for y in range(h) for x in range(w)) if False else b''.join(b'\0' + b''.join(bytes([(x * 4) % 256, (y * 4) % 256, 120]) for x in range(w)) for y in range(h))
    ch = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b''))
s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
tmp = tempfile.mkdtemp(); png(tmp + '/map.png')
srv = subprocess.Popen(['node', 'server/server.js'], cwd=ROOT, env={**os.environ, 'PORT': str(port), 'DEV_LOGIN': '1', 'DATA_DIR': tmp + '/data', 'NODE_ENV': 'development'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
URL = f'http://127.0.0.1:{port}/'; time.sleep(1.5)
def login(b, email, vp):
    pg = b.new_context(bypass_csp=True, viewport=vp).new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    pg.goto(URL); pg.wait_for_selector('.google'); pg.fill('#dev-email', email); pg.click('[data-act=devlogin]'); return pg
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        for tag, vp in [('desktop', {'width': 1280, 'height': 900}), ('mobile', {'width': 390, 'height': 800})]:
            # ---- admin
            a = login(b, ADMIN, vp); a.wait_for_selector('.role,.tabs')
            if a.query_selector('.role'):
                names0 = a.inner_text('.roles').lower(); check(f'{tag}: admin sees Administrator and Student in the role menu', 'administrator' in names0 and 'student' in names0, names0); a.click('[data-role=admin]'); a.click('[data-act=cta]')
            a.wait_for_selector('.tabs'); a.wait_for_timeout(1500)
            tabs = a.inner_text('.tabs').lower()
            check(f'{tag}: admin tabs have Floors + Alerts, no Guard', 'floors' in tabs and 'alerts' in tabs and 'guard' not in a.inner_text('body').lower())
            a.click('[data-act=tab][data-tab=floors]'); a.wait_for_timeout(600)
            body = a.inner_text('body')
            check(f'{tag}: Floors tab has Inspect Floor, Report Issue, Routes & Floor Map', all(x in body for x in ['Inspect Floor', 'Report Issue', 'Routes & Floor Map']))
            a.click('[data-act=tab][data-tab=alerts]'); a.wait_for_timeout(600)
            check(f'{tag}: alerts have Acknowledge/Resolve', 'Acknowledge' in a.inner_text('body') and 'Resolve' in a.inner_text('body'))
            tops = a.evaluate("()=>{const c=[...document.querySelectorAll('.al')].slice(0,6).map(e=>e.getBoundingClientRect());let ok=true;for(let i=0;i<c.length;i++)for(let j=i+1;j<c.length;j++){const x=c[i],y=c[j];if(x.left<y.right-1&&y.left<x.right-1&&x.top<y.bottom-1&&y.top<x.bottom-1)ok=false}return ok}")
            check(f'{tag}: alert cards do not overlap', tops)
            check(f'{tag}: no horizontal scroll (alerts)', not a.evaluate("()=>document.documentElement.scrollWidth>innerWidth"))
            # one-time floor map (first run only, shared server state)
            a.click('[data-act=tab][data-tab=floors]'); a.wait_for_timeout(500)
            if tag == 'desktop':
                a.set_input_files('#fl-file', tmp + '/map.png'); a.wait_for_timeout(300)
                a.once('dialog', lambda d: d.accept())
                a.click('text=Upload (one time only)'); a.wait_for_timeout(1200)
                if a.query_selector('[data-act=confirm],button:has-text("Yes")'):
                    a.click('[data-act=confirm],button:has-text("Yes")'); a.wait_for_timeout(1200)
            a.wait_for_timeout(500)
            txt = a.inner_text('body')
            check(f'{tag}: upload card gone once map exists, no replace/delete', 'Upload (one time only)' not in txt and 'Delete' not in txt and 'Replace' not in txt, txt[-200:])
            a.reload(); a.wait_for_selector('.tabs'); a.click('[data-act=tab][data-tab=floors]'); a.wait_for_timeout(1000)
            check(f'{tag}: map still there after refresh', a.query_selector('img[src*="/api/admin/floormap"], .mapview img, .fmap img') is not None or 'Upload (one time only)' not in a.inner_text('body'))
            check(f'{tag}: no JS errors (admin)', not a.errs, a.errs[:2])
            a.click('[data-act=tab][data-tab=savings]'); a.wait_for_selector('#en-pub'); a.click('#en-pub'); a.wait_for_timeout(1500)
            check(f'{tag}: admin can publish results to students', 'Published' in a.inner_text('body'), a.inner_text('#en-pubmsg'))
            # admin can also open the student dashboard and switch back
            a.click('[data-act=settings]'); a.click('[data-act=switch]'); a.wait_for_selector('.roles'); a.click('[data-role=student]'); a.click('[data-act=cta]')
            a.wait_for_selector('#rm-in,.stu-head')
            if a.query_selector('#rm-in'): a.fill('#rm-in', '101'); a.click('[data-act=room-go]')
            a.wait_for_selector('.stu-head'); a.wait_for_timeout(600)
            check(f'{tag}: admin in Student role sees the student dashboard for their block', 'Floor 1' in a.inner_text('.stu-head') and a.query_selector('.tabs [data-tab=floors]') is None, a.inner_text('.stu-head'))
            a.click('[data-act=settings]'); a.click('[data-act=switch]'); a.wait_for_selector('.roles'); a.click('[data-role=admin]'); a.click('[data-act=cta]'); a.wait_for_selector('.tabs')
            check(f'{tag}: admin can switch back to Administrator', a.query_selector('.tabs [data-tab=floors]') is not None)
            # ---- student
            em = f'{tag}.{STU}'
            st = login(b, em, vp); st.wait_for_selector('.role')
            names = st.inner_text('.roles').lower()
            check(f'{tag}: non-admin sees Student only', 'student' in names and 'administrator' not in names and 'guard' not in names, names)
            st.click('[data-act=role]'); st.click('[data-act=cta]'); st.wait_for_selector('#rm-in')
            for bad in ['999', 'abc', '859', '700']:
                st.fill('#rm-in', bad); st.click('[data-act=room-go]'); st.wait_for_timeout(500)
                check(f'{tag}: room "{bad}" rejected', st.query_selector('#rm-in') is not None and len(st.inner_text('#rm-err').strip()) > 0, st.inner_text('#rm-err'))
            st.fill('#rm-in', '755'); st.click('[data-act=room-go]'); st.wait_for_selector('.stu-head'); st.wait_for_timeout(800)
            h = st.inner_text('.stu-head')
            check(f'{tag}: 755 -> Floor 7 Block 7, rooms 749-756', 'Floor 7' in h and 'Block 7' in h and '749' in h and '756' in h, h)
            txt = st.inner_text('body')
            check(f'{tag}: dashboard has the required cards', all(x in txt.lower() for x in ['my block', 'electricity consumed', 'electricity wasted', 'potential savings', 'daily wastage', 'monthly wastage']), txt[:1500])
            check(f'{tag}: no tabs / admin items for student', st.query_selector('.tabs [data-tab=floors]') is None and 'Inspect Floor' not in txt)
            check(f'{tag}: no horizontal scroll (student)', not st.evaluate("()=>document.documentElement.scrollWidth>innerWidth"))
            st.reload(); st.wait_for_selector('.stu-head', timeout=10000)
            check(f'{tag}: student block survives refresh', 'Block 7' in st.inner_text('.stu-head'))
            st.screenshot(path=f'{tmp}/student_{tag}.png')
            # API checks as the student (cookie stays in the page context)
            def api(m, u, hdr=True, data=None):
                return st.evaluate("async([m,u,h,d])=>{const r=await fetch(u,{method:m,headers:h?{'X-Twinergy':'1','Content-Type':'application/json'}:{},body:d||undefined});return r.status}", [m, u, hdr, data])
            check(f'{tag}: student cannot read floor map', api('GET', '/api/admin/floormap') in (401, 403))
            check(f'{tag}: student cannot publish', api('POST', '/api/admin/publish', True, '{}') in (401, 403))
            check(f'{tag}: student cannot change room', api('POST', '/api/student/room', True, '{"room":"101"}') == 409)
            check(f'{tag}: DELETE/PUT floor map not allowed', api('DELETE', '/api/admin/floormap') in (401, 403, 405) and api('PUT', '/api/admin/floormap', True, '{}') in (401, 403, 405))
            check(f'{tag}: no JS errors (student)', not st.errs, st.errs[:2])
        b.close()
finally:
    srv.terminate()
print(f'\n{sum(res)}/{len(res)} passed'); sys.exit(0 if all(res) else 1)
