# Browser test for admin "View as": the real build, a fake Supabase behind it.
# Proves the thing that matters: while viewing as someone, no write request leaves the browser.
#   VITE_SUPABASE_URL=https://example.supabase.co VITE_SUPABASE_ANON_KEY=dummy npx vite build
#   mkdir -p /tmp/srv && ln -sfn "$PWD/dist" /tmp/srv/techdesk && (cd /tmp/srv && python3 -m http.server 4173 &)
#   python3 tools/view-as-smoke.py
import json, re, sys, datetime, urllib.parse
from playwright.sync_api import sync_playwright

URL = 'http://localhost:4173/techdesk/'
ORG, ADMIN, CREW = 'o1', 'a1', 'c1'
today = datetime.date.today()
d = lambda n: (today + datetime.timedelta(days=n)).isoformat()

SHOW = {'id': 'S1', 'org_id': ORG, 'title': '1776', 'venue': 'Main stage', 'director': '', 'phase': 'tech', 'status': 'running',
        'open_date': d(30), 'crew_call_today': '', 'headcount_today': 0, 'script_meta': None}
def sched(id, label, signups, day=2):
    return {'id': id, 'org_id': ORG, 'show_id': 'S1', 'module': 'schedule', 'sort_order': 0,
            'data': {'id': id, 'label': label, 'date': d(day), 'time': '18:00', 'durationMinutes': 180, 'location': 'Main stage',
                     'openSignup': True, 'called': {}, 'slots': [{'id': 's1', 'role': 'Deck', 'personType': 'crew', 'needed': 1, 'signups': signups}]}}
ITEMS = [sched('e-open', 'Load in', []), sched('e-mine', 'Tech run', [{'id': 'su1', 'personId': 'p-crew', 'from': '', 'to': ''}], day=4)]
PEOPLE = [
    {'id': 'p-crew', 'org_id': ORG, 'kind': 'crew', 'name': 'Crew One', 'user_id': CREW, 'phone': '555', 'email': 'crew@x', 'assignments': [{'id': 'a1', 'showId': 'S1', 'role': 'Deck'}]},
    {'id': 'p-td', 'org_id': ORG, 'kind': 'staff', 'name': 'The TD', 'user_id': ADMIN, 'phone': '', 'email': 'td@x', 'assignments': [{'id': 'a2', 'showId': 'S1', 'roleTitle': 'Technical Director'}]},
]
MODULES = ['production','schedule','scenes','characters','choreography','costumes','props','set','audio','crew','actors','musicians','staff','calls','runofshow','script','groups']
MEMBERS = [
    {'user_id': ADMIN, 'email': 'td@x', 'role': 'admin', 'tier': 'admin', 'person_names': 'The TD', 'person_kinds': ['staff']},
    {'user_id': CREW, 'email': 'crew@x', 'role': 'member', 'tier': 'staff', 'person_names': 'Crew One', 'person_kinds': ['crew']},
]
SNAP = {'userId': CREW, 'email': 'crew@x', 'role': 'member', 'tier': 'staff', 'canManageRoster': False, 'writableModules': [],
        'writableInventory': [], 'people': [{'id': 'p-crew', 'name': 'Crew One', 'kind': 'crew', 'assignments': PEOPLE[0]['assignments']}]}

def run(as_user, query='', phone_test=False):
    log = {'writes': [], 'rpcs': []}
    users = {ADMIN: 'td@x', CREW: 'crew@x'}
    def handle(route, request):
        u = urllib.parse.urlparse(request.url)
        path, qs, m = u.path, urllib.parse.parse_qs(u.query), request.method
        def ok(body, status=200):
            route.fulfill(status=status, content_type='application/json', body=json.dumps(body), headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'})
        if m == 'OPTIONS': return ok({}, 204)
        if '/auth/v1/user' in path: return ok({'id': as_user, 'email': users[as_user], 'aud': 'authenticated', 'role': 'authenticated', 'app_metadata': {}, 'user_metadata': {}})
        if '/auth/v1' in path: return ok({})
        if '/rest/v1/rpc/' in path:
            name = path.split('/rpc/')[1]
            body = json.loads(request.post_data or '{}')
            log['rpcs'].append(name)
            if name == 'my_writable_modules': return ok([{'show_id': 'S1', 'module': x} for x in MODULES] if as_user == ADMIN else [])
            if name == 'my_writable_inventory': return ok([])
            if name == 'can_manage_roster': return ok(as_user == ADMIN)
            if name == 'view_as_members':
                if as_user != ADMIN: return ok({'code': '42501', 'message': 'Only an administrator can view the app as someone else.'}, 403)
                return ok(MEMBERS)
            if name == 'view_as_snapshot':
                if as_user != ADMIN: return ok({'code': '42501', 'message': 'Only an administrator can view the app as someone else.'}, 403)
                return ok(SNAP)
            if name == 'touch_member_activity': return ok(None)
            log['writes'].append(('rpc', name))
            return ok(None)
        if '/rest/v1/' in path:
            table = path.split('/rest/v1/')[1]
            if m != 'GET':
                log['writes'].append((m, table)); return ok([], 201 if m == 'POST' else 204)
            if table == 'org_members':
                tier = 'admin' if as_user == ADMIN else 'staff'
                rows = [{'org_id': ORG, 'user_id': as_user, 'role': 'admin' if as_user == ADMIN else 'member', 'tier': tier, 'orgs': {'name': 'Interact'}}]
            else:
                rows = {'orgs': [{'id': ORG, 'name': 'Interact'}], 'shows': [SHOW], 'show_items': ITEMS, 'people_view': PEOPLE, 'people': PEOPLE,
                        'calls': [], 'inventory_items': [], 'cues': [], 'org_settings': [], 'member_permissions': [], 'position_permissions': [],
                        'person_availability': [], 'person_claims': []}.get(table, [])
            for k, v in qs.items():
                if v and v[0].startswith('eq.') and rows and k in rows[0]:
                    rows = [r for r in rows if str(r[k]) == v[0][3:]]
            if 'pgrst.object' in (request.headers.get('accept') or ''):
                return ok(rows[0], 200) if rows else ok({'code': 'PGRST116', 'message': 'no rows'}, 406)
            return ok(rows)
        route.continue_()

    if True:
        b = PW.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 1280, 'height': 900})
        session = {'access_token': 'x.y.z', 'refresh_token': 'r', 'expires_at': 4102444800, 'expires_in': 3600, 'token_type': 'bearer',
                   'user': {'id': as_user, 'email': users[as_user], 'aud': 'authenticated', 'role': 'authenticated', 'app_metadata': {}, 'user_metadata': {}}}
        ctx.add_init_script("localStorage.setItem('sb-example-auth-token', %s); localStorage.setItem('td-last-org:%s','%s');" % (json.dumps(json.dumps(session)), as_user, ORG))
        ctx.route(re.compile(r'https://example\.supabase\.co/.*'), handle)
        pg = ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(URL + query); pg.wait_for_timeout(2500)
        return b, ctx, pg, log, errs

PW = sync_playwright().start()
fails = []
def check(name, cond):
    print(('PASS ' if cond else 'FAIL ') + name)
    if not cond: fails.append(name)

# ---- 1. an admin: button, picker, banner, crew home, nothing written ----
b, ctx, pg, log, errs = run(ADMIN)
pg.screenshot(path='/tmp/viewas-admin.png')
check('admin lands in the full app, not the crew home', pg.get_by_role('button', name=re.compile('Open the full app')).count() == 0)
check('admin sees a View as button', pg.get_by_role('button', name=re.compile('View as')).count() == 1)
pg.wait_for_timeout(3000)  # the admin's own load-time autosave settles first (normal, not what is under test)
viewing_from = len(log['writes'])
print('   admin autosave before viewing (normal):', len(log['writes']), 'writes')
pg.get_by_role('button', name=re.compile('View as')).click(); pg.wait_for_timeout(800)
check('picker lists both members', pg.get_by_text('Crew One').count() >= 1 and pg.get_by_text('The TD').count() >= 1)
pg.get_by_text('Crew One').first.click(); pg.wait_for_timeout(2000)
txt = pg.inner_text('body')
check('banner names the person and tier', 'Viewing as Crew One (Staff)' in txt)
check('the crew home is showing (Availability tab exists)', pg.get_by_role('tab', name=re.compile('Availability')).count() + pg.get_by_text('Availability').count() > 0)
check('View as button is gone while viewing', pg.get_by_role('button', name=re.compile(r'^View as$')).count() == 0)
pg.screenshot(path='/tmp/viewas-crew.png')
# try to sign up on the open call as the viewed member
pg.get_by_text('Load in').first.wait_for(timeout=4000)
signup = pg.get_by_role('button', name=re.compile('Sign up'))
check('the open call offers Sign up to the viewed member', signup.count() >= 1)
signup.first.click(); pg.wait_for_timeout(500)
iin = pg.get_by_role('button', name=re.compile("I'm in"))
check("the sign-up sheet opens with an I'm in button", iin.count() >= 1)
before = pg.inner_text('body').count('Nothing here is saved')
iin.first.click(); pg.wait_for_timeout(1500)
after = pg.inner_text('body').count('Nothing here is saved')
check('the refused sign-up shows its own message (banner text + the error)', after > before)
pg.wait_for_timeout(2500)  # let any debounced autosave fire
check('NO write left the browser while viewing', log['writes'][viewing_from:] == [])
print('   writes after viewing began:', log['writes'][viewing_from:])
check('the sign-up rpc was never even sent', 'schedule_signup' not in log['rpcs'])
check('snapshot was requested', 'view_as_snapshot' in log['rpcs'])

# ---- 2. phone view ----
pg.get_by_role('button', name=re.compile('Phone view')).click(); pg.wait_for_timeout(3000)
check('phone view renders an iframe', pg.locator('iframe').count() == 1)
fr = pg.frame_locator('iframe')
check('the frame shows the banner as a strip', fr.get_by_text('Viewing as Crew One').count() == 1)
check('the frame has no Exit of its own', fr.get_by_role('button', name='Exit').count() == 0)
check('the frame is really narrow (390)', pg.evaluate("document.querySelector('iframe').getBoundingClientRect().width") <= 390)
pg.screenshot(path='/tmp/viewas-phone.png')
check('still no writes with the frame open', log['writes'][viewing_from:] == [])

# ---- 3. exit restores the admin ----
pg.get_by_role('button', name='Exit').click(); pg.wait_for_timeout(3000)
txt = pg.inner_text('body')
check('exit removes the banner', 'Viewing as' not in txt)
check('exit brings the View as button back', pg.get_by_role('button', name=re.compile('View as')).count() == 1)
check('exit clears the stored target', pg.evaluate("sessionStorage.getItem('td-view-as')") in (None, 'null'))
check('page errors: none', errs == [])
if errs: print('   ', errs[:3])
b.close()

# ---- 4. a non-admin cannot be talked into it, even by URL ----
b, ctx, pg, log, errs = run(CREW, query='?viewAs=' + ADMIN)
check('non-admin: no banner from a crafted URL', 'Viewing as' not in pg.inner_text('body'))
check('non-admin: no View as button', pg.get_by_role('button', name=re.compile('View as')).count() == 0)
check('non-admin: stored target removed', pg.evaluate("sessionStorage.getItem('td-view-as')") in (None, 'null'))
check('non-admin: no snapshot was fetched', 'view_as_snapshot' not in log['rpcs'])
b.close()

print('\nFAILED:' if fails else '\nALL VIEW-AS BROWSER CHECKS PASSED', fails or '')
sys.exit(1 if fails else 0)
