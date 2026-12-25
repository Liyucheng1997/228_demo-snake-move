"""冒烟测试：逐物种跑完每一种行为与视图，检查脚本报错和坐标异常（NaN / 飞出场景）。

用法：python tests/smoke.py [物种id …]      需要 pip install playwright 与本机 Chrome
"""
import functools, http.server, pathlib, sys, threading, time
from concurrent.futures import ProcessPoolExecutor
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
ALL = ['python', 'cobra', 'rattlesnake', 'sidewinder', 'corn', 'bamboo', 'krait', 'seasnake']

# 无头 Chrome 的指针锁定也会锁住真实鼠标，统一用模拟替代
MOCK = """(() => { let el = null; const fire = () => setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')));
Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => el });
Element.prototype.requestPointerLock = function () { el = this; fire(); return Promise.resolve(); };
Document.prototype.exitPointerLock = function () { if (el) { el = null; fire(); } }; })()"""

RUN = """async ([act, maxSec]) => {
  App.startActivity(act); App.userSpeed = 1; let t = 0; const step = 1 / 20;
  while (t < maxSec && (App.activityName === act)) {
    App.tick(step, false); t += step;
    const s = App.snake; for (let i = 0; i < s.pos.length; i += 997) if (!Number.isFinite(s.pos[i])) return 'NaN @' + t.toFixed(1);
    if (s.spine[0].length() > 120) return '飞出场景 @' + t.toFixed(1);
    if (!App.camera.position.toArray().every(Number.isFinite)) return '相机 NaN @' + t.toFixed(1);
    if ((t * 20 | 0) % 200 === 0) { App.tick(step, true); await new Promise(r => setTimeout(r)); }
  }
  App.tick(step, true); return t.toFixed(0) + 's';
}"""

def check(job):
    port, sp = job
    out, errs = [], []
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True, args=['--use-angle=d3d11', '--ignore-gpu-blocklist'])
        pg = b.new_page(viewport={'width': 640, 'height': 360}); pg.add_init_script(MOCK)
        pg.on('console', lambda m: errs.append(m.text[:300]) if m.type == 'error' else None)
        pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
        t0 = time.time(); pg.goto(f'http://127.0.0.1:{port}/?sp={sp}')
        pg.wait_for_function("document.getElementById('loader').classList.contains('hide')", timeout=90000)
        out.append(f'加载 {time.time() - t0:.1f}s')
        pg.evaluate("App.pipe.setQuality('low')")
        for v in ['skeleton', 'organs', 'skin']: pg.evaluate(f"App.setView('{v}'); App.run(0.3)")
        for k in ['head', 'front', 'eye', 'top', 'scales', 'tail', 'full']: pg.evaluate(f"App.shot('{k}'); App.run(0.3)")
        pg.evaluate("App.setStudio(true); App.run(0.5); App.setStudio(false); App.run(0.3); App.setThermal(true); App.run(0.3); App.setThermal(false); App.setNight(!App.world.night); App.run(0.2); App.setNight(!App.world.night)")
        acts = pg.evaluate("ACT_DEFS.filter(a => !(a.hide && a.hide(App.sp))).map(a => a.id)")
        for a in acts:
            r = pg.evaluate(RUN, [a, 160]); out.append(f'{a} {r}')
            if 'NaN' in r or '飞出' in r: errs.append(f'{a}: {r}')
        b.close()
    return sp, out, errs

if __name__ == '__main__':
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    http.server.ThreadingHTTPServer.request_queue_size = 128  # 默认 5，并行加载时会拒绝连接
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    sps = sys.argv[1:] or ALL; bad = 0
    with ProcessPoolExecutor(4) as ex:
        for sp, out, errs in ex.map(check, [(srv.server_port, s) for s in sps]):
            print(('✗' if errs else '✓'), sp, '|', ' · '.join(out), flush=True)
            for e in dict.fromkeys(errs): print('    ', e); bad += 1
    print('全部通过' if not bad else f'{bad} 个问题'); sys.exit(bool(bad))
