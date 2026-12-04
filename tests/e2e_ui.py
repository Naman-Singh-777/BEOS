"""Browser tests: student + admin flows on desktop and phone. Run: python3 tests/e2e_ui.py  (needs playwright, starts its own server)."""
import os, sys, socket, subprocess, tempfile, time, struct, zlib
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ADMIN, STU = 'nsingh1_be23@thapar.edu', 'student@thapar.edu'
PW = 'Test-Pass-123'
res = []
def check(name, ok, info=''):
    res.append(ok); print(('PASS ' if ok else 'FAIL ') + name + (' - ' + str(info) if info and not ok else ''))
def png(path):
    w = h = 64; raw = b''.join(b'\0' + bytes([(x * 4) % 256, (y * 4) % 256, 120]) * 1 * 1 for y in range(h) for x in range(w)) if False else b''.join(b'\0' + b''.join(bytes([(x * 4) % 256, (y * 4) % 256, 120]) for x in range(w)) for y in range(h))
    ch = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b''))
s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
tmp = tempfile.mkdtemp(); png(tmp + '/map.png')
pwhash = subprocess.check_output(['node', 'tools/hash_password.js', PW], cwd=ROOT).decode().strip()
open(tmp + '/roster.csv', 'w').write('name,email,room,password_hash\n' + ''.join(f'Test {t},{t}.{STU},755,{pwhash}\n' for t in ('desktop', 'mobile')) + 'Other Student,other@thapar.edu,101,\n')
import datetime, random
random.seed(5)
with open(tmp + '/wifi.csv', 'w') as f:
    f.write('Timestamp,Room,RSSI_dBm\n')
    for day in (20, 21, 22):
        for room in range(101, 117):
            for k in range(0, 288, 2):
                t = datetime.datetime(2026, 5, day) + datetime.timedelta(minutes=5 * k)
                f.write(f'{t:%Y-%m-%d %H:%M:%S},{room},{random.randint(-80, -45) if (k // 36 + room) % 3 else ""}\n')
srv = subprocess.Popen(['node', 'server/server.js'], cwd=ROOT, env={**os.environ, 'PORT': str(port), 'DEV_LOGIN': '1', 'DATA_DIR': tmp + '/data', 'ROSTER_FILE': tmp + '/roster.csv', 'NODE_ENV': 'development'}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
URL = f'http://127.0.0.1:{port}/'; time.sleep(1.5)
def login(b, email, vp):
    pg = b.new_context(bypass_csp=True, viewport=vp).new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    pg.goto(URL); pg.wait_for_selector('.google'); pg.fill('#dev-email', email); pg.click('[data-act=devlogin]'); return pg
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        lp = b.new_context(bypass_csp=True, viewport={'width': 390, 'height': 800}).new_page(); lp.goto(URL); lp.wait_for_selector('.google')
        g = lp.evaluate("()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return {above:r('.lbl.mid').top-r('.hero').bottom,below:r('.google').top-r('.lbl.mid').bottom}}")
        check('login: Sign in sits evenly between the white box and Continue with Google', abs(g['above'] - g['below']) < 3, g)
        check('login: footer has Report an issue (Gmail) and Install app on the right', lp.query_selector('.sitefoot a[href^="https://mail.google.com/mail/"][href*="wifi.administrator"]') is not None and lp.query_selector('.sitefoot .inst') is not None)
        lp.close()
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
            check(f'{tag}: Floors tab has Inspect Floor and Report Room/Block, no routes', all(x in body for x in ['Inspect Floor', 'Report Room/Block', 'Rooms reported']) and 'Routes' not in body)
            a.click('[data-act=tab][data-tab=alerts]'); a.wait_for_timeout(600)
            check(f'{tag}: before any file is processed the sample makes no alerts', 'No alerts yet' in a.inner_text('body') and 'Acknowledge' not in a.inner_text('body'))
            tops = a.evaluate("()=>{const c=[...document.querySelectorAll('.al')].slice(0,6).map(e=>e.getBoundingClientRect());let ok=true;for(let i=0;i<c.length;i++)for(let j=i+1;j<c.length;j++){const x=c[i],y=c[j];if(x.left<y.right-1&&y.left<x.right-1&&x.top<y.bottom-1&&y.top<x.bottom-1)ok=false}return ok}")
            check(f'{tag}: alert cards do not overlap', tops)
            check(f'{tag}: no horizontal scroll (alerts)', not a.evaluate("()=>document.documentElement.scrollWidth>innerWidth"))
            # bundled hostel layout (no upload any more)
            a.click('[data-act=tab][data-tab=floors]'); a.wait_for_timeout(600)
            ok = a.evaluate("()=>{const i=document.querySelector('img.z-img');return !!i&&i.src.includes('hostel_floor_layout_sharp.png')}")
            check(f'{tag}: Floors tab shows the bundled hostel layout image', ok)
            a.wait_for_function("()=>{const i=document.querySelector('img.z-img');return i&&i.complete&&i.naturalWidth>1000}", timeout=8000)
            w0 = a.evaluate("()=>document.querySelector('img.z-img').getBoundingClientRect().width")
            a.click('.zoomb [data-z="+"]'); a.wait_for_timeout(300)
            w1 = a.evaluate("()=>document.querySelector('img.z-img').getBoundingClientRect().width")
            check(f'{tag}: layout zoom button enlarges the image', w1 > w0, (w0, w1))
            txt = a.inner_text('body')
            check(f'{tag}: no upload/replace/delete controls for the layout', 'Upload (one time only)' not in txt and 'Replace' not in txt and 'Delete' not in txt, txt[-200:])
            check(f'{tag}: no JS errors (admin)', not a.errs, a.errs[:2])
            a.click('[data-act=tab][data-tab=savings]'); a.wait_for_selector('#en-pub'); a.click('#en-pub'); a.wait_for_timeout(1500)
            sv = a.inner_text('body')
            check(f'{tag}: savings has one bill input, no reminders card and no day-by-day download', 'Block-level bill' not in sv and 'Reminder emails' not in sv and 'day-by-day CSV' not in sv and 'Room baseline' not in sv, sv[:900])
            check(f'{tag}: savings explains the baseline from the bill', 'How much can one room use?' in sv and 'worked out from your bill' in sv and 'Does the bill follow' not in sv, sv[:900])
            check(f'{tag}: savings has the three behaviour categories', all(x in sv for x in ['Repeat offenders', 'Watch', 'Normal']))
            check(f'{tag}: Process data starts greyed out and the page says the data is random samples', a.is_disabled('#en-proc') and 'Random sample data' in sv, sv[:400])
            a.set_input_files('#f-wifi', tmp + '/wifi.csv'); a.wait_for_timeout(300)
            check(f'{tag}: Process data stays greyed with only the Wi-Fi file', a.is_disabled('#en-proc'))
            a.set_input_files('#f-bill', ROOT + '/sample-data/hostelA_May2026_block_bill_detail.csv'); a.wait_for_timeout(300)
            check(f'{tag}: Process data turns on once both files are added, one file per box', not a.is_disabled('#en-proc') and a.get_attribute('#f-wifi', 'multiple') is None and a.get_attribute('#f-bill', 'multiple') is None)
            a.click('#en-proc'); a.wait_for_function("()=>!document.querySelector('.note.demo') && !document.querySelector('#en-proc').textContent.includes('Processing')", timeout=90000)
            sv2 = a.inner_text('body')
            check(f'{tag}: processing the two files replaces the sample with the real period', 'Random sample data' not in sv2 and 'Data processed' in sv2 and '20/05' in sv2 and '22/05' in sv2, sv2[:700])
            check(f'{tag}: the footer has Report an issue, and Install app is only on the sign-in page', a.query_selector('.body > .sitefoot a[href^="https://mail.google.com/mail/"]') is not None and a.query_selector('.body > .sitefoot .inst') is None)
            a.click('[data-act=tab][data-tab=alerts]'); a.wait_for_timeout(500); al = a.inner_text('body')
            n_store = a.evaluate("()=>Store.get().alerts.filter(x=>x.source==='savings').length"); n_dom = a.evaluate("()=>document.querySelectorAll('.al').length")
            check(f'{tag}: Alerts shows exactly what the processed Savings results flagged', n_store == n_dom and (n_dom == 0 or 'Acknowledge' in al), f'{n_store} vs {n_dom}')
            check(f'{tag}: alert titles start with Rooms', 'rooms ' not in ' '.join(x for x in al.split('\n') if x.lower().startswith('rooms ')) or all(x.startswith('Rooms ') for x in al.split('\n') if x.lower().startswith('rooms ')), al[:300])
            a.click('[data-act=tab][data-tab=savings]'); a.wait_for_selector('#en-pub')
            a.evaluate("()=>document.querySelectorAll('#en-fm details.grp')[0].open=true"); a.wait_for_timeout(300)
            check(f'{tag}: opening a group shows its category and the room table', a.query_selector('#en-fm .catbox') is not None and a.query_selector('#en-fm .rt-h') is not None)
            check(f'{tag}: no horizontal scroll (savings)', not a.evaluate("()=>document.documentElement.scrollWidth>innerWidth"))
            check(f'{tag}: admin can publish results to students', 'Published' in a.inner_text('body'), a.inner_text('#en-pubmsg'))
            # admin can also open the student dashboard and switch back
            a.click('[data-act=settings]'); a.click('[data-act=switch]'); a.wait_for_selector('.roles'); a.click('[data-role=student]'); a.click('[data-act=cta]')
            a.wait_for_selector('#rm-in,.stu-head')
            if a.query_selector('#rm-in'): a.fill('#rm-in', '101'); a.click('[data-act=room-go]')
            a.wait_for_selector('.stu-head'); a.wait_for_timeout(600)
            check(f'{tag}: admin in Student role sees the student dashboard for their block', 'Floor 1' in a.inner_text('.stu-head') and a.query_selector('.tabs [data-tab=floors]') is None, a.inner_text('.stu-head'))
            a.click('[data-act=settings]'); a.click('[data-act=switch]'); a.wait_for_selector('.roles'); a.click('[data-role=admin]'); a.click('[data-act=cta]'); a.wait_for_selector('.tabs')
            check(f'{tag}: admin can switch back to Administrator', a.query_selector('.tabs [data-tab=floors]') is not None)
            # ---- denied sign-ins
            for bad_em, why in [(f'nobody.{tag}@thapar.edu', 'not on the list'), (f'someone.{tag}@gmail.com', 'not thapar.edu')]:
                dn = b.new_context(bypass_csp=True, viewport=vp).new_page(); dn.goto(URL); dn.wait_for_selector('.google'); dn.fill('#dev-email', bad_em); dn.click('[data-act=devlogin]'); dn.wait_for_selector('.err'); dn.wait_for_timeout(300)
                check(f'{tag}: {why} -> refused with a clear message', 'allocation list' in dn.inner_text('.login') or 'thapar.edu' in dn.inner_text('.login'), dn.inner_text('.login')[-200:])
            # ---- student by email + password
            em = f'{tag}.{STU}'
            pw = b.new_context(bypass_csp=True, viewport=vp).new_page(); pw.errs = []; pw.on('pageerror', lambda e: pw.errs.append(str(e)))
            pw.goto(URL); pw.wait_for_selector('.google'); pw.click('[data-act=mode]'); pw.wait_for_selector('#pw-email')
            check(f'{tag}: password form shown', pw.query_selector('#pw-pass') is not None and pw.query_selector('[data-act=google]') is None)
            pw.fill('#pw-email', em); pw.fill('#pw-pass', 'wrong-password'); pw.click('[data-act=pwlogin]'); pw.wait_for_selector('.err')
            check(f'{tag}: wrong password refused', 'incorrect' in pw.inner_text('.err').lower(), pw.inner_text('.err'))
            pw.fill('#pw-pass', PW); pw.press('#pw-pass', 'Enter'); pw.wait_for_selector('.stu-head', timeout=10000)
            check(f'{tag}: password sign-in lands on the allocated block', 'Floor 7' in pw.inner_text('.stu-head') and 'Block 7' in pw.inner_text('.stu-head'), pw.inner_text('.stu-head'))
            check(f'{tag}: no JS errors (password)', not pw.errs, pw.errs[:2])
            # ---- student by Google-style login (dev stand-in)
            st = login(b, em, vp); st.wait_for_selector('.stu-head', timeout=10000); st.wait_for_timeout(800)
            h = st.inner_text('.stu-head')
            check(f'{tag}: roster maps the email straight to room 755 (Floor 7 Block 7, rooms 749-756), no room entry', 'Floor 7' in h and 'Block 7' in h and '749' in h and '756' in h and 'room is 755' in h and st.query_selector('#rm-in') is None, h)
            txt = st.inner_text('body')
            check(f'{tag}: dashboard has the required cards', all(x in txt.lower() for x in ['my block', 'electricity consumed', 'electricity wasted', 'potential savings', 'daily wastage', 'wastage']), txt[:1500])
            check(f'{tag}: student sees no estimates note', 'not meter readings' not in txt)
            check(f'{tag}: student sees a behaviour category card', st.query_selector('.catcard') is not None and any(k in st.inner_text('.catcard') for k in ['Repeat offender', 'Watch', 'Normal']), txt[:600])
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
