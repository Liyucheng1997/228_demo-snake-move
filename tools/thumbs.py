"""重新生成 assets/thumbs 下的物种卡片图（改了模型或花纹后运行）：python tools/thumbs.py [物种id …]"""
import functools, http.server, io, pathlib, sys, threading
from concurrent.futures import ProcessPoolExecutor
from PIL import Image
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tests'))
from smoke import ALL, MOCK

def shot(job):
    port, sp = job
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True, args=['--use-angle=d3d11', '--ignore-gpu-blocklist'])
        pg = b.new_page(viewport={'width': 1280, 'height': 720}); pg.add_init_script(MOCK)
        pg.goto(f'http://127.0.0.1:{port}/?sp={sp}')
        pg.wait_for_function("document.getElementById('loader').classList.contains('hide')", timeout=90000)
        pg.add_style_tag(content='.glass,#stages,#caption,#tbadge{display:none!important}')
        # 固定姿势：身体平缓 S 形，头朝右前方
        pg.evaluate("""() => { App.setStudio(true); const s = App.snake; s.tg.auto = false; s.motor = { type: 'idle' };
          const water = App.world.cur.water; s.placeStraight(new V3(0, water ? 3 : 0, 0), .9, .32); s.update(0);
          App.shot('head'); App.cam.fv.copy(new V3(.98, .30, .10).applyAxisAngle(UP, .9 - 1.15 + .55)); App.cam.fd = s.hd.hl * 1.75; App.cam.snap = true; App.run(3); }""")
        pg.wait_for_timeout(300)
        im = Image.open(io.BytesIO(pg.screenshot())).convert('RGB'); b.close()
    im.resize((512, 288), Image.LANCZOS).save(ROOT / f'assets/thumbs/{sp}.jpg', quality=88); return sp

if __name__ == '__main__':
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    http.server.ThreadingHTTPServer.request_queue_size = 128
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    with ProcessPoolExecutor(4) as ex:
        for s in ex.map(shot, [(srv.server_port, s) for s in (sys.argv[1:] or ALL)]): print('✓', s)
