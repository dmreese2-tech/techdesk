# Browser smoke test for the PWA: service worker, offline shell, offline calls.
# Needs Playwright + Chrome. Build with dummy env and serve dist at /techdesk/:
#   VITE_SUPABASE_URL=https://example.supabase.co VITE_SUPABASE_ANON_KEY=dummy npx vite build
#   mkdir /tmp/srv && ln -s "$PWD/dist" /tmp/srv/techdesk && (cd /tmp/srv && python3 -m http.server 4173 &)
#   python3 tools/pwa-smoke.py
import json, datetime
from playwright.sync_api import sync_playwright
URL='http://localhost:4173/techdesk/'
today=datetime.date.today()
snap={'v':1,'orgId':'o1','userId':'u1','personName':'Ann Lee','savedAt':(datetime.datetime.now(datetime.UTC).replace(tzinfo=None)-datetime.timedelta(hours=3)).isoformat()+'Z',
 'calls':[{'showTitle':'1776','date':(today+datetime.timedelta(days=1)).isoformat(),'time':'18:00','endTime':'22:00','label':'Load in','location':'Main stage','roles':['Deck'],'via':'signed-up'},
          {'showTitle':'1776','date':(today-datetime.timedelta(days=2)).isoformat(),'time':'18:00','endTime':'22:00','label':'Old call','location':'','roles':[],'via':'called'}]}
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,service_workers='allow')
    pg=ctx.new_page(); errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(1500)
    print('manifest link:',pg.eval_on_selector('link[rel=manifest]','e=>e.href'))
    print('manifest ok:',pg.evaluate("fetch(document.querySelector('link[rel=manifest]').href).then(r=>r.json()).then(j=>j.name+' '+j.icons.length)"))
    pg.evaluate("navigator.serviceWorker.ready.then(()=>1)"); pg.wait_for_timeout(1500); pg.reload(); pg.wait_for_timeout(1500)
    print('sw controlling:',pg.evaluate("!!navigator.serviceWorker.controller"))
    pg.wait_for_timeout(1500)
    print('font files cached:',pg.evaluate("caches.open('td-assets-v1').then(c=>c.keys()).then(k=>k.map(r=>r.url).filter(u=>u.includes('.woff2')).length)"))
    print('caches:',pg.evaluate("caches.keys().then(async k=>{const o={};for(const n of k){o[n]=(await (await caches.open(n)).keys()).length}return JSON.stringify(o)})"))
    # A: offline, no snapshot -> shell still loads
    ctx.set_offline(True); pg.reload(); pg.wait_for_timeout(1500)
    print('A offline no-snapshot renders:',len(pg.inner_text('#root'))>0, repr(pg.inner_text('#root')[:60]))
    # B: offline with snapshot
    ctx.set_offline(False); pg.reload(); pg.wait_for_timeout(1000)
    pg.evaluate("s=>localStorage.setItem('td-offline-calls',s)",json.dumps(snap))
    ctx.set_offline(True); pg.reload(); pg.wait_for_timeout(1500)
    txt=pg.inner_text('#root'); print('B offline shows saved copy:',"You're offline" in txt,'| Load in' in txt or 'Load in' in txt,'| old call hidden:','Old call' not in txt,'| role:','Deck' in txt,'| 3 hours:','3 hours ago' in txt)
    pg.screenshot(path='/tmp/offline.png')
    # C: clearing snapshot restores normal path when online
    ctx.set_offline(False); pg.reload(); pg.wait_for_timeout(1500)
    print('C back online shows gate not offline:',"You're offline" not in pg.inner_text('#root'))
    # D: other-origin requests not intercepted: sw has no handler for them (check script text)
    print('page errors:',errs[:3])
    b.close()
