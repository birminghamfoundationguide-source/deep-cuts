"""End-to-end browser test against the local dev server (http://localhost:8888)."""
import json, sys, time, urllib.request
from playwright.sync_api import sync_playwright, expect

BASE = 'http://localhost:8888'
OUT = '/home/claude/deepcuts/test/shots'
import os; os.makedirs(OUT, exist_ok=True)
log = []
def ok(msg): log.append('PASS ' + msg); print('PASS', msg)

ANSWERS = [
    'Alabama, Californa, Gergia, Arkansas, Louisianna, Iowa',
    'Barak Obama, Abraham Linkon, Bush, Roosevelt, FDR',
    'Lakers, Philidelphia 76ers, Cavs, OKC, Mavs',
    'Toy Story, Monsters, Inc., Finding Nemo, Ratatouie, Cars 4',
    'Christmas, July Fourth, MLK Day, Fat Tuesday, Eid',
    'Chicken Sandwich, Waffle Fries, Cookies & Cream Milkshake, Chicken, Egg & Cheese Biscuit',
    'Peter, Andrew, James, Judas Iscariot, Paul',
    'Boardwalk, Park Place, B&O, Free Parking',
    'USA, Canada, Mexico, Puerto Rico, Jamaica',
    'Endgame, Iron Man, Avengers, Ragnarok',
    'Cinderella, Sleeping Beauty, Elsa, Moana',
]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    iphone = p.devices['iPhone 13']
    ctx = b.new_context(**{k: v for k, v in iphone.items() if k != 'default_browser_type'})
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.clock.install()
    page.goto(BASE + '/')
    expect(page.locator('#intro')).to_be_visible()
    page.screenshot(path=f'{OUT}/01-survey-intro-mobile.png', full_page=True)
    ok('public survey loads without authentication on a phone viewport')
    page.click('#start')
    expect(page.locator('#qtext')).to_have_text('Name U.S. states ending in the letter A.')
    expect(page.locator('#count')).to_contain_text('1 / 11')
    expect(page.locator('#clock')).to_have_text('60')
    page.fill('#answer', ANSWERS[0])
    expect(page.locator('#chips li')).to_have_count(6)
    page.fill('#answer', 'Montana'); page.click('#entry .add')
    page.fill('#answer', 'Nevada'); page.press('#answer', 'Enter')
    page.fill('#answer', 'Oklahoma')   # typed but never added: must still be kept when time runs out
    expect(page.locator('#chips li')).to_have_count(8)
    expect(page.locator('#tally')).to_have_text('8 answers so far')
    ok('one-at-a-time entry: Add button, Return key and commas all add answers')
    page.clock.run_for(30_000)
    c = int(page.locator('#clock').inner_text()); assert 15 <= c <= 30, c
    page.screenshot(path=f'{OUT}/02-survey-question-mobile.png')
    ok('countdown runs (60 -> about 30 after 30s)')
    page.clock.run_for(31_000)
    page.clock.run_for(1_000)
    expect(page.locator('#count')).to_contain_text('2 / 11')
    stored = page.evaluate("JSON.parse(localStorage.getItem('dc_progress_v1')).answers.states_a")
    assert stored.split('\n') == [x.strip() for x in ANSWERS[0].split(',')] + ['Montana', 'Nevada', 'Oklahoma'], stored
    ok('auto-advances when the timer expires and keeps what was typed')
    for i in range(1, 11):
        expect(page.locator('#count')).to_contain_text(f'{i + 1} / 11')
        page.fill('#answer', ANSWERS[i])
        if i == 5:
            expect(page.locator('#qnote')).to_contain_text('Milkshake')
            page.screenshot(path=f'{OUT}/03-survey-chickfila-note.png')
            ok('Chick-fil-A rules note shows beneath question 6')
        if i == 10:
            expect(page.locator('#next')).to_have_text('Finish & submit')
            urllib.request.urlopen(BASE + '/__failnext?n=3').read()  # next 3 submit attempts fail
        page.click('#next')
    ok('early advance with NEXT QUESTION works for every category')
    # failed submission -> retry UI
    page.clock.run_for(5_000)
    expect(page.locator('#senderr')).to_be_visible(timeout=10_000)
    page.screenshot(path=f'{OUT}/04-survey-submit-failed.png')
    ok('failed submission shows an error with retry; no false confirmation')
    page.click('#retry')
    expect(page.locator('#done')).to_be_visible(timeout=10_000)
    pid = page.locator('#pid').inner_text()
    assert pid.startswith('DC-')
    page.screenshot(path=f'{OUT}/05-survey-done.png')
    ok(f'retry succeeds and confirmation appears only after saving ({pid})')
    # back button / no return to earlier questions: reload shows done
    page.reload()
    expect(page.locator('#done')).to_be_visible()
    ok('reloading after completion shows the thank-you, not the survey (repeat guard)')
    # clearing localStorage still blocked by cookie + server device check
    page.evaluate("localStorage.clear()")
    page.reload(); page.click('#start')
    for i in range(11): page.click('#next')
    expect(page.locator('#closed')).to_be_visible(timeout=10_000)
    expect(page.locator('#closedtitle')).to_contain_text('Already')
    ok('same device blocked server-side even after clearing local storage')
    assert not errors, errors

    # Desktop participant 2 and a test submission
    ctx2 = b.new_context(viewport={'width': 1280, 'height': 860})
    p2 = ctx2.new_page(); p2.goto(BASE + '/')
    p2.screenshot(path=f'{OUT}/06-survey-intro-desktop.png')
    p2.click('#start')
    p2.fill('#answer', 'Alabama, Alaska'); p2.click('#next')
    p2.fill('#answer', 'Lincoln, Bush'); p2.click('#next')
    for i in range(2, 11):
        if i == 3: p2.fill('#answer', 'Toy Story Up Soul'); p2.press('#answer', 'Enter')
        p2.click('#next')
    expect(p2.locator('#done')).to_be_visible(timeout=10_000)
    ctx3 = b.new_context(); p3 = ctx3.new_page(); p3.goto(BASE + '/?test=1')
    expect(p3.locator('#testbar')).to_be_visible()
    p3.click('#start'); p3.fill('#answer', 'Arizona')
    for i in range(11): p3.click('#next')
    expect(p3.locator('#done')).to_be_visible(timeout=10_000)
    ok('second participant and a test submission saved')

    # ----- Admin -----
    a = ctx2.new_page()
    a.goto(BASE + '/admin')
    a.fill('#pw', 'wrong'); a.click('#loginform button')
    expect(a.locator('#loginerr')).to_contain_text('not right')
    ok('wrong admin password rejected')
    a.fill('#pw', 'letmein'); a.click('#loginform button')
    expect(a.locator('#v-overview .huge')).to_contain_text('2')
    a.screenshot(path=f'{OUT}/10-admin-overview.png', full_page=True)
    ok('admin overview shows 2 completed (test excluded)')
    a.goto(BASE + '/admin#review')
    expect(a.locator('.rv').first).to_be_visible()
    a.screenshot(path=f'{OUT}/11-admin-review.png', full_page=True)
    texts = a.locator('.rv .txt').all_inner_texts()
    assert 'Cars 4' in texts and 'Californa' not in texts and 'Inc.' not in texts and 'Monsters' not in texts, texts
    ok('review queue holds only uncertain answers (Cars 4…), not obvious misspellings or split titles')
    # autocomplete: choose Ratatouille? It auto-matched; instead choose for "Cars 4" -> reject; "Linkon" -> choose via combobox
    row = a.locator('.rv').filter(has_text='Cars 4').first
    inp = row.locator('[data-combo]')
    inp.click(); inp.type('Toy')
    expect(row.locator('.menu')).to_contain_text('Toy Story')
    a.screenshot(path=f'{OUT}/12-admin-autocomplete.png')
    ok('review autocomplete suggests only answers from that category')
    a.keyboard.press('Escape')
    # Pixar autocomplete "Rat" check on a pixar row
    prow = a.locator('.rv').filter(has_text='Cars 4').first
    pinp = prow.locator('[data-combo]'); pinp.fill(''); pinp.click(); pinp.type('Rat')
    expect(prow.locator('.menu div').first).to_have_text('Ratatouille')
    ok('typing "Rat" on a Pixar answer suggests Ratatouille')
    a.keyboard.press('Escape')
    prow.locator('[data-reject]').click()
    expect(a.locator('.rv').filter(has_text='Cars 4')).to_have_count(0)
    ok('marking incorrect removes it from the queue')
    # approve Bush -> George W. Bush via suggestion chip
    brow = a.locator('.rv').filter(has=a.locator('.txt', has_text='Eid')).first
    brow.locator('button.chip', has_text='Eid al-Fitr').click()
    a.wait_for_timeout(500)
    a.goto(BASE + '/admin#results')
    a.click('[data-view="table"]')
    a.select_option('#rescat', 'presidents')
    gw = a.locator('tr', has=a.locator('td', has_text='Bush')).first
    expect(gw).to_contain_text('2 / 2')
    a.select_option('#rescat', 'holidays')
    cs = a.locator('tr', has=a.locator('td', has_text='Eid al-Fitr')).first
    expect(cs).to_contain_text('1 / 2')
    ok('presidents score by last name (Bush 2/2) and an approval recalculates immediately')
    a.select_option('#rescat', '')
    a.screenshot(path=f'{OUT}/13-admin-results.png', full_page=False)
    a.select_option('#rescls', 'Very Rare'); a.wait_for_timeout(200)
    assert a.locator('.pts', has_text='5').count() > 50
    ok('answers nobody named score 5 points in the 0-20% tier')
    a.select_option('#rescls', ''); a.select_option('#rescat', ''); a.click('[data-view="tiers"]'); a.wait_for_timeout(200); a.screenshot(path=f'{OUT}/17-admin-tiers.png', full_page=False)
    a.goto(BASE + '/admin#keys')
    a.locator('[data-kcat="pixar"]').click()
    a.screenshot(path=f'{OUT}/14-admin-keys.png', full_page=False)
    a.goto(BASE + '/admin#responses')
    expect(a.locator('details.resp')).to_have_count(3)
    a.screenshot(path=f'{OUT}/15-admin-responses.png', full_page=False)
    a.click('#deltests'); a.click('.modal [data-ok]')
    expect(a.locator('details.resp')).to_have_count(2)
    ok('test submission removed without touching answer keys')
    a.goto(BASE + '/admin#settings')
    a.screenshot(path=f'{OUT}/16-admin-settings.png', full_page=True)
    assert not errors, errors

    # ----- Host + stage -----
    h = ctx2.new_page(); h.goto(BASE + '/host')
    st = ctx2.new_page(); st.goto(BASE + '/stage')
    h.bring_to_front()
    h.locator('[data-cat="pixar"]').click()
    h.click('#showq')
    h.fill('#teamname', 'Team Gold'); h.click('#addteam button')
    h.fill('#teamname', 'Team Cream'); h.click('#addteam button')
    h.fill('#ans', 'soul'); h.keyboard.press('Escape'); h.click('#check')
    expect(h.locator('#verdict')).to_contain_text('Soul')
    h.screenshot(path=f'{OUT}/20-host.png')
    h.click('[data-reveal]')
    st.wait_for_timeout(2200)
    st.screenshot(path=f'{OUT}/21-stage-reveal-or-deep.png')
    h.fill('#ans', 'Toy Story'); h.keyboard.press('Escape'); h.click('#check'); h.click('[data-reveal]')
    st.wait_for_timeout(2200); st.screenshot(path=f'{OUT}/22-stage-reveal.png')
    h.fill('#ans', 'Shrek'); h.keyboard.press('Escape'); h.click('#check')
    expect(h.locator('#verdict')).to_contain_text('Not a correct answer')
    h.click('[data-wrong]'); st.wait_for_timeout(1200); st.screenshot(path=f'{OUT}/23-stage-wrong.png')
    h.click('#timer'); st.wait_for_timeout(3000); st.screenshot(path=f'{OUT}/24-stage-timer.png')
    ok('host judges answers privately and drives the audience screen')
    assert not errors, errors
    b.close()
print('\n'.join(log))
