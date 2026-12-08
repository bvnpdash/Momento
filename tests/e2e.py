import asyncio, os, sys
from playwright.async_api import async_playwright

BRIDGE = r"""
(() => {
  const pic = (n, w=600, h=600) => { const c=document.createElement('canvas'); c.width=w; c.height=h; const x=c.getContext('2d');
    const hue=(n*47)%360; const g=x.createLinearGradient(0,0,0,h); g.addColorStop(0,`hsl(${hue} 45% 72%)`); g.addColorStop(1,`hsl(${(hue+40)%360} 40% 28%)`); x.fillStyle=g; x.fillRect(0,0,w,h);
    x.fillStyle='rgba(255,240,215,.9)'; x.beginPath(); x.arc(w*(.2+(n%5)*.15), h*.3, w*.08,0,7); x.fill();
    for (let k=0;k<3;k++){ x.fillStyle=`hsl(${(hue+200)%360} 28% ${34-k*9}%)`; x.beginPath(); x.moveTo(0,h); for(let i=0;i<=8;i++) x.lineTo(i*w/8, h*(.55+k*.13)+Math.sin(i*1.7+n+k)*h*.07); x.lineTo(w,h); x.fill(); }
    return c.toDataURL('image/jpeg',.8) };
  const now = Date.now();
  let items = Array.from({length:1800},(_, i)=>({ id:String(i+1), uri:'content://t/'+(i+1), kind:i===4?'video':'image', name:(i===4?'VID_':'IMG_')+(1000+i)+(i===4?'.mp4':'.jpg'),
    mime:i===4?'video/mp4':'image/jpeg', date: now - Math.floor(i/7)*86400000 - i*1000, width:3000, height:4000, size:2400000, duration:i===4?65000:0,
    bucket:i%9===3?'Screenshots':'Camera', path:i%9===3?'Pictures/Screenshots/':'DCIM/Camera/' }));
  const num = u => Number(u.split('/').pop());
  let pin = null; window.__calls = [];
  const log = (n,o) => window.__calls.push([n,o]);
  window.__bridge = {
    access: async()=>({access:'full'}), requestAccess: async()=>({access:'full'}), openAppSettings: async()=>{},
    list: async({offset,limit})=>({items:items.slice(offset,offset+limit)}),
    thumbnail: async({id})=>({path:pic(Number(id),240,240)}), preview: async({uri})=>({path:pic(num(uri),900,1200)}), cancel: async()=>{},
    share: async o=>log('share',o), openWith: async()=>{}, setWallpaper: async o=>log('wallpaper',o), edit: async o=>log('edit',o), saveImage: async o=>log('save',{name:o.name,len:o.data.length,data:o.data,taken:o.taken}),
    remove: async({uris})=>{ log('remove',uris); items=items.filter(i=>!uris.includes(i.uri)); return {deleted:true} },
    pinStatus: async()=>({hasPin:!!pin,biometric:false}), setPin: async o=>{pin=o.pin}, checkPin: async o=>({ok:o.pin===pin,waitSeconds:0}),
    biometricAuth: async()=>({ok:false}), setSecure: async()=>{}, addListener: async()=>({remove(){}}),
  };
})();
"""
results, errors = [], []
page = []
async def dismiss():
    # Isolation: close anything left open by the previous test; reload if it will not close.
    for _ in range(3):
        if not await page[0].get_by_role('dialog').count(): return
        await page[0].keyboard.press('Escape'); await page[0].wait_for_timeout(250)
    if await page[0].get_by_role('dialog').count():
        await page[0].reload(); await page[0].locator('.tile').first.wait_for()
async def check(name, fn):
    only = os.environ.get('ONLY')
    if only and not any(k in name for k in only.split(',')): return
    await dismiss()
    try:
        await fn(); results.append(('PASS', name))
    except Exception as e:
        results.append(('FAIL', name + ' :: ' + str(e)[:600]))
        await page[0].screenshot(path=f'/tmp/momento-shots/fail-{len(results)}.png')
        if os.environ.get('DEBUG'):
            info = await page[0].evaluate("({dialogs: document.querySelectorAll('[role=dialog]').length, nav: !!document.querySelector('nav'), radios: [...document.querySelectorAll('nav [role=radio]')].map(r=>r.getAttribute('aria-label')||r.textContent), text: document.body.innerText.slice(0,160)})")
            print('DEBUG', name, info)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
        c = await b.new_context(viewport={'width':390,'height':844}, has_touch=True, color_scheme='light')
        await c.add_init_script(BRIDGE)
        pg = await c.new_page(); page.append(pg); pg.set_default_timeout(8000)
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        shot = (lambda n: asyncio.sleep(0)) if os.environ.get('NOSHOT') else (lambda n: pg.screenshot(path=f'/tmp/momento-shots/{n}.png'))
        btn = lambda n, **k: pg.get_by_role('button', name=n, **k)
        nav = lambda n: pg.get_by_role('navigation').get_by_role('radio', name=n).click(force=True)
        tiles = pg.locator('.tile')
        await pg.goto('http://localhost:4173'); await tiles.first.wait_for(); await pg.wait_for_timeout(1500)
        async def home():
            await shot('01-photos'); assert await pg.get_by_text('1,800').count(); n = await tiles.count(); assert n < 80, n
            assert await pg.evaluate("!!document.createElement('canvas').getContext('webgl2')")
        await check('home: real count, virtualized, WebGL2', home)
        async def viewer():
            await tiles.first.click(); d = pg.get_by_role('dialog', name='IMG_1000.jpg'); await d.wait_for(); await pg.wait_for_timeout(500)
            await pg.mouse.click(195,420); await btn('Add to favourites').click(); await pg.wait_for_timeout(500); await shot('02-viewer')
            await btn('More options').click(); await pg.get_by_role('menuitem', name='View details').click(); await pg.get_by_text('3000 × 4000').wait_for(); await shot('03-details')
            await pg.mouse.click(195,60); await pg.wait_for_timeout(300); assert not await pg.get_by_role('dialog', name='Details').count()
            await pg.mouse.move(320,420); await pg.mouse.down(); await pg.mouse.move(60,422,steps=8); await pg.mouse.up()
            await pg.get_by_role('dialog', name='IMG_1001.jpg').wait_for()
            await pg.wait_for_timeout(400); await pg.mouse.dblclick(195,420); await pg.wait_for_timeout(400)
            assert 'scale(2.5)' in (await pg.get_by_role('img', name='IMG_1001.jpg').get_attribute('style'))
            await btn('Share').click(); await btn('Back').click(); await tiles.first.wait_for()
        await check('viewer: favourite, details, swipe, double-tap zoom, share, back', viewer)
        async def bar():
            await tiles.first.click(); await pg.get_by_role('dialog').wait_for(); await pg.wait_for_timeout(500); await pg.mouse.click(195,420)
            await btn('Edit').click(); ed = pg.get_by_role('dialog', name='Edit photo'); await ed.wait_for(); await btn('Cancel').click(); await ed.wait_for(state='hidden')
            await btn('Details').click(); await pg.get_by_text('3000 × 4000').wait_for(); await pg.mouse.click(195,60); await pg.wait_for_timeout(300)
            await pg.mouse.move(195,600); await pg.mouse.down(); await pg.mouse.move(195,380,steps=8); await pg.mouse.up(); await pg.get_by_text('3000 × 4000').wait_for()
            await pg.mouse.click(195,60); await btn('Back').click()
        await check('viewer bottom bar: Edit, Details, swipe-up details', bar)
        async def editor():
            await tiles.first.click(); await pg.get_by_role('dialog').wait_for(); await pg.wait_for_timeout(500); await pg.mouse.click(195,420)
            await btn('Edit').click(); ed = pg.get_by_role('dialog', name='Edit photo'); await ed.wait_for()
            await pg.locator('canvas[aria-label="Photo preview"]').wait_for()
            save = btn('Save copy'); assert await save.is_disabled(), 'save should wait for an edit'
            await btn('Rotate right').click(); await pg.get_by_role('button', name='1:1', exact=True).click()
            box = await pg.get_by_test_id('crop-box').bounding_box(); assert abs(box['width']-box['height']) < 2, box
            await pg.get_by_role('tab', name='Filters').click(); await pg.get_by_role('button', name='Mono', exact=True).click()
            await pg.get_by_role('tab', name='Adjust').click(); await pg.get_by_label('Brightness').fill('30')
            await pg.get_by_label('Exposure').fill('20'); await pg.get_by_label('Shadows').fill('30'); await pg.get_by_label('Sharpness').fill('40')
            edited = pg.get_by_test_id('edited'); opacity = 'e => getComputedStyle(e).opacity'
            await pg.get_by_role('button', name='Hold to compare').hover(); await pg.mouse.down(); await pg.wait_for_timeout(120)
            assert await edited.evaluate(opacity) == '0', 'compare should show the original'
            await pg.mouse.up(); await pg.wait_for_timeout(120); assert await edited.evaluate(opacity) == '1'
            assert await save.is_enabled(); await save.click(); await ed.wait_for(state='hidden')
            calls = await pg.evaluate('window.__calls'); assert any(c[0]=='save' and c[1]['len'] > 1000 for c in calls), calls
            import base64, io
            from PIL import Image, ImageChops
            shot = [c for c in calls if c[0]=='save'][-1][1]; im = Image.open(io.BytesIO(base64.b64decode(shot['data']))).convert('RGB')
            assert im.width == im.height, f'not square: {im.size}'
            r, g, b = im.split(); assert ImageChops.difference(r, g).getextrema()[1] < 4, 'Mono filter was not applied'
            assert shot['taken'] and shot['taken'] > 0, 'the copy should keep the original date'
            assert shot['name'].endswith('.jpg') and '-edited-' in shot['name'], shot['name']
            await btn('Back').click()
        await check('editor: rotate, 1:1 crop, filter, adjust, save a copy', editor)
        async def select():
            box = await tiles.nth(1).bounding_box(); await pg.mouse.move(box['x']+30, box['y']+30); await pg.mouse.down(); await pg.wait_for_timeout(600); await pg.mouse.up()
            await tiles.nth(2).click(); await pg.get_by_text('2 selected').wait_for(); await pg.wait_for_timeout(700); await shot('04-selection')
            await btn('Add to album').click(); await btn('New album').click(); await pg.get_by_placeholder('Album name').fill('Goa'); await btn('Create').click()
            await pg.get_by_text('Added to Goa').wait_for()
        await check('long-press multi-select, create album', select)
        async def albums():
            await nav('Albums'); await pg.wait_for_timeout(800); await shot('05-albums')
            await pg.get_by_role('button', name='Goa').click(); await pg.wait_for_timeout(300); assert await tiles.count() == 2
            await btn('Rename album').click(); await pg.get_by_placeholder('Album name').fill('Goa 2026'); await btn('Rename', exact=True).click()
            await pg.get_by_role('heading', name='Goa 2026').wait_for(); await shot('06-album')
            await btn('Delete album').click(); await btn('Delete Album', exact=True).click(); await pg.get_by_role('heading', name='My albums').wait_for()
            assert not await pg.get_by_text('Goa 2026').count()
        await check('albums: open, rename, delete (photos kept)', albums)
        async def smart():
            await btn('Recently Added').click(); await pg.get_by_role('heading', name='Recently Added').wait_for(); await pg.wait_for_timeout(400)
            n = await tiles.count(); assert 0 < n < 80, n; await btn('Back').click()
            await pg.get_by_role('heading', name='My albums').wait_for()
            assert not await btn('GIFs').count() and not await btn('Large Files').count(), 'empty optional albums should be hidden'
        await check('albums: Recently Added shows, empty extras hidden', smart)
        async def favs():
            await nav('Favourites'); await pg.wait_for_timeout(500); assert await tiles.count() == 1; await shot('07-favourites')
            await pg.reload(); await tiles.first.wait_for(); await nav('Favourites'); await pg.wait_for_timeout(300); assert await tiles.count() == 1
        await check('favourites persist across reload', favs)
        async def search():
            await nav('Photos'); await btn('Search', exact=True).click(); f = pg.get_by_role('combobox').first; await f.click(); await f.fill('videos'); await pg.wait_for_timeout(800)
            await pg.get_by_role('option', name='Show 1 result').click(); await pg.get_by_text('1 result', exact=True).wait_for()
            await pg.wait_for_timeout(800); await shot('08-search'); assert await tiles.count() == 1
        await check('search by media type with GlassSearch', search)
        async def video():
            await tiles.first.click(); await pg.wait_for_timeout(600); await pg.mouse.click(195,200); await pg.wait_for_timeout(500); await shot('09-video'); await btn('Back').click()
        await check('video viewer opens (playback needs a device)', video)
        async def filters():
            await btn('Clear search').click()
            filt = lambda n: pg.get_by_role('group', name='Filters').get_by_role('button', name=n, exact=True)
            await filt('Videos').click(); await pg.get_by_text('1 result', exact=True).wait_for()
            await filt('Photos').click(); assert await filt('Videos').get_attribute('aria-pressed') == 'false'
            await pg.get_by_text('1,799 results', exact=True).wait_for()
            await filt('Large files').click(); await pg.get_by_role('heading', name='No results').wait_for()
            await filt('Large files').click(); await filt('Photos').click(); await filt('Favourites').click()
            await pg.get_by_text('1 result', exact=True).wait_for(); await filt('Favourites').click()
        await check('search filters: type, large, favourites, empty state', filters)
        async def trash():
            await nav('Photos'); await tiles.first.click(); await pg.wait_for_timeout(400); await pg.mouse.click(195,420); await btn('More options').click()
            await pg.get_by_role('menuitem', name='Delete').click(); await pg.get_by_text('Moved to Recently Deleted').wait_for(); await btn('Back').click()
            await pg.get_by_text('1,799').wait_for(); await nav('Albums'); await btn('Recently Deleted').click(); await pg.wait_for_timeout(300); assert await tiles.count()==1; await shot('10-trash')
            box = await tiles.first.bounding_box(); await pg.mouse.move(box['x']+20, box['y']+20); await pg.mouse.down(); await pg.wait_for_timeout(600); await pg.mouse.up()
            await btn('Delete permanently').click(); sl = pg.get_by_role('slider', name='Slide to delete'); await sl.focus(); await sl.press('End'); await pg.get_by_text('Permanently deleted').wait_for()
            assert any(c[0]=='remove' for c in await pg.evaluate('window.__calls')); await btn('Back').click()
        await check('recently deleted and confirmed permanent delete', trash)
        async def hidden():
            await btn('Hidden').click(); await pg.get_by_placeholder('PIN').fill('2468'); await btn('Continue').click()
            await pg.get_by_text('Repeat PIN').wait_for(); await pg.get_by_placeholder('PIN').fill('2468'); await btn('Continue').click()
            await pg.get_by_text('Nothing hidden').wait_for(); await btn('Back').click(); await btn('Hidden').click()
            await pg.get_by_placeholder('PIN').fill('1111'); await btn('Continue').click(); await pg.get_by_text('Wrong PIN').wait_for(); await btn('Cancel').click()
        await check('hidden album: PIN setup and wrong PIN rejected', hidden)
        async def settings():
            await nav('Photos'); await btn('Settings').click(); await pg.wait_for_timeout(600); await shot('11-settings')
            await pg.get_by_role('radio', name='Dark').click(force=True); await pg.wait_for_timeout(600); assert await pg.evaluate('document.documentElement.dataset.theme')=='dark'
            s = pg.get_by_role('slider', name='Grid columns'); await s.focus(); await s.press('ArrowRight'); assert await s.input_value() == '4'; await shot('12-settings-dark')
            await btn('Back').click(); await pg.wait_for_timeout(1200); await shot('13-photos-dark')
            await tiles.nth(0).wait_for(); w = (await tiles.nth(0).bounding_box())['width']; assert w < 100, w
            await pg.locator('.scroller').evaluate('e=>e.scrollTop=20000'); await pg.wait_for_timeout(1200); await shot('14-scrolled-dark'); assert await tiles.count() < 120
        await check('settings: theme and grid size apply; deep scroll', settings)
        await b.close()
    for r in results: print(*r)
    print('page errors:', len(errors)); [print('  ', e[:300]) for e in errors[:8]]
    sys.exit(1 if any(r[0] == 'FAIL' for r in results) else 0)
asyncio.run(main())
