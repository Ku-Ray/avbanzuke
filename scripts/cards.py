# 投稿用の画像を作る（記事型＝投稿に使う型。番付ニュース・女優の番付カード・女優番付の表は見本に残すだけ）
# 元＝.cache/cards.json（scripts/prepare.mjs の 7）→ 出力＝dist/cards/*.png と dist/cards/index.json（投稿の文・画像・リンク）
# 使い方：python3 scripts/cards.py（Pillow が要る）。フォント＝assets/fonts（Noto Serif JP／Noto Sans JP・SIL OFL）
import io, json, os, sys, urllib.request
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT = os.path.join(ROOT, 'assets/fonts', 'NotoSansJP-wght.ttf' if os.environ.get('CARDS_FONT') == 'sans' else 'NotoSerifJP-wght.ttf')  # 明朝体。CARDS_FONT=sans でゴシック体
OUT = os.path.join(ROOT, 'dist/cards')
W, H = 1200, 675
BG, INK, RED, SUB = (246, 240, 225), (26, 22, 18), (178, 34, 24), (110, 98, 84)
FOOT = 'AV番付調べ　avbanzuke.com'
_fonts = {}


def F(size, weight=900):
    key = (size, weight)
    if key not in _fonts:
        f = ImageFont.truetype(FONT, size)
        f.set_variation_by_axes([weight])
        _fonts[key] = f
    return _fonts[key]


def fit(d, text, size, max_w, weight=900, floor=24):
    # 幅に入るまで文字を小さくする
    while size > floor and d.textlength(text, font=F(size, weight)) > max_w:
        size -= 2
    return F(size, weight), size


PHOTO = os.environ.get('CARDS_PHOTO', '1') != '0'  # 女優の写真を入れる（0 で文字だけ）
CACHE = os.path.join(ROOT, '.cache/act')


def photo(url, size):
    # 女優の写真（FANZA の女優情報の画像・125px）。切り抜き・色の加工はせず、枠を付けて置くだけ。取れなければ None（文字だけの形にする）
    if not PHOTO or not url or not url.startswith('https://pics.dmm.co.jp/'):
        return None
    path = os.path.join(CACHE, url.rsplit('/', 1)[-1])
    try:
        if not os.path.exists(path):
            os.makedirs(CACHE, exist_ok=True)
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            data = urllib.request.urlopen(req, timeout=20).read()
            Image.open(io.BytesIO(data)).verify()
            open(path, 'wb').write(data)
        im = Image.open(path).convert('RGB')
        if im.size[0] < 100 or 'noimage' in url or 'now_printing' in url:
            return None
        return im.resize((size, size), Image.LANCZOS)
    except Exception:
        return None


def paste(im, d, ph, x, y):
    s = ph.size[0]
    im.paste(ph, (int(x), int(y)))
    d.rectangle([x - 4, y - 4, x + s + 3, y + s + 3], outline=INK, width=4)


def base(kind=None):
    # assets/cards/bg_<型>.png（1200×675）があれば、それを下地にする（枠や柄を自作の画像に差し替えるとき）
    bg = os.path.join(ROOT, f'assets/cards/bg_{kind}.png')
    if kind and os.path.exists(bg):
        im = Image.open(bg).convert('RGB').resize((W, H), Image.LANCZOS)
        return im, ImageDraw.Draw(im)
    im = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(im)
    d.rectangle([18, 18, W - 19, H - 19], outline=INK, width=6)
    d.rectangle([32, 32, W - 33, H - 33], outline=INK, width=2)
    return im, d


def center(d, y, text, font, fill=INK, cx=W / 2):
    d.text((cx - d.textlength(text, font=font) / 2, y), text, font=font, fill=fill)


def seal(d, x, y, text):
    d.rounded_rectangle([x, y, x + 150, y + 150], 12, outline=RED, width=6)
    f = F(52)
    for i, ch in enumerate(text[:4]):
        d.text((x + 18 + (i % 2) * 60, y + 10 + (i // 2) * 64), ch, font=f, fill=RED)


def news(it):
    im, d = base('news')
    d.rectangle([175, 62, 445, 130], fill=RED)
    d.text((199, 68), '番付ニュース', font=F(38), fill=BG)
    d.text((465, 74), it['head'], font=F(30, 600), fill=SUB)
    # 出演者の写真（3人まで）を左に縦に並べ、文字は残りの幅の中央に
    n = len(it.get('images') or [])
    psize = {1: 230, 2: 170, 3: 118}.get(n, 0)
    shots = [photo(u, psize) for u in (it.get('images') or [])[:3]] if psize else []
    shots = [p for p in shots if p]
    cx, width = W / 2, W - 160
    if shots:
        gap = 14
        total = len(shots) * psize + (len(shots) - 1) * gap
        y0 = 158 + (372 - total) / 2
        for i, p in enumerate(shots):
            paste(im, d, p, 90, y0 + i * (psize + gap))
        left = 90 + psize + 36
        cx, width = (left + W - 70) / 2, W - 70 - left
    f, size = fit(d, it['tag'], 110, width)
    center(d, 160 + (110 - size) // 2, it['tag'], f, RED, cx=cx)
    who = '　'.join(x for x in ['・'.join(it['names']), it['code']] if x)
    f, size = fit(d, who, 92, width)
    center(d, 312 + (92 - size) // 2, who, f, cx=cx)
    f, size = fit(d, it['line'], 64, width)
    center(d, 440 + (64 - size) // 2, it['line'], f, cx=cx)
    d.line([210, 545, W - 210, 545], fill=INK, width=2)
    center(d, 565, FOOT, F(28, 600), SUB)
    return im


def joyu(it):
    im, d = base('joyu')
    center(d, 62, it['head'], F(30, 600), SUB)
    center(d, 118, it['grade'], F(64), RED)
    ph = photo(it.get('image'), 220)
    left = 250
    if ph:
        paste(im, d, ph, 150, 208)
        left = 400
    right = W - 290  # 右は印の場所
    f, size = fit(d, it['name'], 150, right - left)
    center(d, 225 + (150 - size) // 2, it['name'], f, cx=(left + right) / 2)
    seal(d, W - 260, 243, it['stamp'])
    d.line([240, 440, W - 240, 440], fill=INK, width=2)
    center(d, 462, it['main'], F(56))
    f, size = fit(d, it['sub'], 30, W - 480, 600, floor=20)
    center(d, 545, it['sub'], f, SUB)
    center(d, 600, FOOT, F(26, 600), SUB)
    return im


def table(it):
    # 上位10人を地位ごとに 東（左）・西（右）で並べる
    im, d = base('table')
    center(d, 58, it['head'], F(34), INK)
    d.line([180, 114, W - 180, 114], fill=INK, width=2)
    center(d, 122, '東', F(30), RED, cx=330)
    center(d, 122, '西', F(30), RED, cx=W - 330)
    lines = []  # [地位, 東, 西]
    for r in it['rows']:
        if r['side'] == '東' or not lines or lines[-1][0] != r['grade'] or lines[-1][2]:
            lines.append([r['grade'], None, None])
        lines[-1][1 if r['side'] == '東' else 2] = r
    top, bottom = 166, 601
    step = min(87, (bottom - top) / max(1, len(lines)))
    for i, (grade, east, west) in enumerate(lines):
        y = top + i * step
        name_size = int(step * 0.5)
        center(d, y + 8, grade, F(30), RED)
        for r, cx in ((east, 330), (west, W - 330)):
            if not r:
                continue
            f, size = fit(d, r['name'], name_size, 330)
            center(d, y - 8 + (name_size - size) / 2, r['name'], f, cx=cx)
            ph = photo(r.get('image'), 70)
            if ph:
                paste(im, d, ph, 130 if cx < W / 2 else W - 200, y + 3)
            center(d, y + name_size * 1.18, f"{r['rank']}位・{r['points']:,}点", F(20, 600), SUB, cx=cx)
        if i < len(lines) - 1:
            d.line([110, y + step - 5, W - 110, y + step - 5], fill=(205, 196, 176), width=1)
    center(d, 606, '100位までの番付はサイトに　' + FOOT, F(24, 600), SUB)
    return im


def face(im, d, r, x, y, size):
    # 写真。無い行（出演者の記載なし）は「VR」「企画」の札を同じ大きさで置く
    ph = photo(r.get('image'), size)
    if ph:
        im.paste(ph, (int(x), int(y)))
        d.rectangle([x - 2, y - 2, x + size + 1, y + size + 1], outline=INK, width=2)
        return
    d.rectangle([x - 2, y - 2, x + size + 1, y + size + 1], fill=(232, 222, 200), outline=INK, width=2)
    label = r.get('badge') or '作品'
    f = F(int(size * (0.42 if len(label) == 2 else 0.5)), 700)
    d.text((x + (size - d.textlength(label, font=f)) / 2, y + size * 0.22), label, font=f, fill=SUB)


def daily(it):
    # 上位3は大きく（写真つきの3枠）、4〜10位は2列の表
    im, d = base('daily')
    d.rectangle([115, 52, 385, 116], fill=RED)
    d.text((250 - d.textlength(it.get('label', '今日の番付'), font=F(38)) / 2, 56), it.get('label', '今日の番付'), font=F(38), fill=BG)
    d.text((405, 62), it['head'], font=F(30, 600), fill=SUB)
    rows = it['rows']
    for i, r in enumerate(rows[:3]):
        x0 = 62 + i * 364
        face(im, d, r, x0 + 4, 140, 160)
        tx, tw = x0 + 180, 168
        d.text((tx, 132), str(r['rank']), font=F(64), fill=RED)
        d.text((tx + d.textlength(str(r['rank']), font=F(64)) + 4, 160), '位', font=F(30, 700), fill=RED)
        f, size = fit(d, r['name'], 36, tw, 900 if not r.get('noCast') else 700, floor=18)
        d.text((tx, 214 + (36 - size) / 2), r['name'], font=f, fill=INK if not r.get('noCast') else SUB)
        f, size = fit(d, r['code'], 26, tw, 700, floor=18)
        d.text((tx, 258), r['code'], font=f, fill=INK)
        mf = F(22, 700 if r['up'] else 500)
        d.text((tx, 290), r['move'], font=mf, fill=RED if r['up'] else SUB)
    d.line([70, 322, W - 70, 322], fill=INK, width=2)
    top, step = 334, 66
    for i, r in enumerate(rows[3:10]):
        col, row = divmod(i, 4)
        x0, y = 70 + col * 545, top + row * step
        rk = str(r['rank'])
        d.text((x0 + 44 - d.textlength(rk, font=F(36)), y + 2), rk, font=F(36), fill=RED)
        d.text((x0 + 48, y + 16), '位', font=F(20, 600), fill=RED)
        face(im, d, r, x0 + 82, y + 5, 50)
        mf = F(20, 700 if r['up'] else 500)
        mw = d.textlength(r['move'], font=mf)
        d.text((x0 + 515 - mw, y + 18), r['move'], font=mf, fill=RED if r['up'] else SUB)
        who = f"{r['name']}　{r['code']}" if r['name'] else r['code']
        f, size = fit(d, who, 30, 515 - 148 - mw - 14, 900, floor=18)
        d.text((x0 + 148, y + 8 + (30 - size) / 2), who, font=f, fill=INK)
        if row < 3 and i + 1 < len(rows[3:10]) and (i + 1) % 4:
            d.line([x0, y + step - 3, x0 + 515, y + step - 3], fill=(205, 196, 176), width=1)
    # 右の列の空いた1行に、サイトへの案内
    note = F(22, 600)
    d.text((70 + 545 + 82, top + 3 * step + 18), it.get('note', '11位からはサイトの番付に'), font=note, fill=SUB)
    center(d, 606, FOOT, F(24, 600), SUB)
    return im


# ================= 記事型（12-20・投稿に使うのはこの型だけ） =================
# 白地・黒帯・ゴシック太字。2400×1350（座標は 1200×675 で書き、2倍で描く）
# 書体＝LINE Seed JP（assets/fonts・SIL OFL）。出ない字だけ Noto Sans JP に落とす
# 顔写真＝FANZA の女優情報の画像（125px）を Real-ESRGAN で4倍に。拡大した写真は data/banzuke/faces に置き、台帳と一緒に保管する（1人1回）
#   ESRGAN_DIR（realesrgan-ncnn-vulkan と models のあるフォルダ）が無い・動かないときは、ふつうの拡大＋輪郭強調に落とす
S = 2
WHITE, BLACK, ARED, YEL, GRAY, PALE, PINK = (255, 255, 255), (17, 17, 17), (214, 30, 40), (255, 222, 0), (105, 105, 105), (244, 244, 244), (255, 236, 238)
SEED = ('LINESeedJP-ExtraBold.ttf', 'LINESeedJP-Bold.ttf', 'LINESeedJP-Regular.ttf')
FACES = os.path.join(ROOT, 'data/banzuke/faces')
ESR = os.environ.get('ESRGAN_DIR', '')
ESR_MAX = int(os.environ.get('ESRGAN_MAX', '8'))  # 1回の実行で新しく拡大する人数の上限
_seed, _cmap, _esr = {}, {}, {'made': 0, 'failed': 0, 'sec': 0.0}


def _kind(weight):
    return 0 if weight >= 800 else 1 if weight >= 700 else 2


def _covers(kind, ch):
    if kind not in _cmap:
        try:
            from fontTools.ttLib import TTFont
            _cmap[kind] = set(TTFont(os.path.join(ROOT, 'assets/fonts', SEED[kind]), lazy=True).getBestCmap())
        except Exception:
            _cmap[kind] = None
    return _cmap[kind] is None or ord(ch) in _cmap[kind] or ch.isspace()


def _runs(text, size, weight):
    # [(文字列, 書体)]。LINE Seed JP に無い字は Noto Sans JP で描く
    kind, px = _kind(weight), int(round(size * S))
    if (px, kind) not in _seed:
        _seed[(px, kind)] = ImageFont.truetype(os.path.join(ROOT, 'assets/fonts', SEED[kind]), px)
    main, out = _seed[(px, kind)], []
    for ch in text:
        ok = _covers(kind, ch)
        if out and out[-1][2] == ok:
            out[-1][0] += ch
        else:
            out.append([ch, None, ok])
    for run in out:
        if run[2]:
            run[1] = main
        else:
            key = ('noto', px, weight)
            if key not in _seed:
                f = ImageFont.truetype(os.path.join(ROOT, 'assets/fonts/NotoSansJP-wght.ttf'), px)
                f.set_variation_by_axes([max(400, min(900, weight))])
                _seed[key] = f
            run[1] = _seed[key]
    return [(t, f) for t, f, _ in out]


class SD:
    # 1200×675 の座標で書いて、2倍の画像に描く包み。font は (大きさ, 太さ)
    def __init__(self, d):
        self.d = d

    def rectangle(self, xy, **k):
        if 'width' in k:
            k['width'] *= S
        self.d.rectangle([v * S for v in xy], **k)

    def ellipse(self, xy, **k):
        if 'width' in k:
            k['width'] *= S
        self.d.ellipse([v * S for v in xy], **k)

    def line(self, pts, fill=None, width=1):
        self.d.line([(x * S, y * S) for x, y in pts], fill=fill, width=width * S, joint='curve')

    def text(self, xy, t, font, fill=None):
        x = xy[0] * S
        for part, f in _runs(t, *font):
            self.d.text((x, xy[1] * S), part, font=f, fill=fill)
            x += self.d.textlength(part, font=f)

    def tw(self, t, font):
        return sum(self.d.textlength(part, font=f) for part, f in _runs(t, *font)) / S


def afit(d, text, size, max_w, weight=900, floor=14):
    while size > floor and d.tw(text, (size, weight)) > max_w:
        size -= 1
    return (size, weight), size


def big(url, size):
    # 顔写真を size×S の大きさで返す。取れなければ None
    if photo(url, 125) is None:
        return None
    name = url.rsplit('/', 1)[-1]
    src, up = os.path.join(CACHE, name), os.path.join(FACES, name.rsplit('.', 1)[0] + '.jpg')
    px = int(size * S)
    # 2回失敗したらその日はもう試さない（動かない環境で待ち時間が積み上がり、サイトの公開が遅れるのを防ぐ）
    if px > 250 and not os.path.exists(up) and ESR and _esr['made'] < ESR_MAX and _esr['failed'] < 2:
        import subprocess, tempfile, time
        t0, tmp = time.time(), os.path.join(tempfile.gettempdir(), 'esr_' + name + '.png')
        try:
            subprocess.run([os.path.join(ESR, 'realesrgan-ncnn-vulkan'), '-i', src, '-o', tmp, '-n', 'realesrgan-x4plus'], cwd=ESR, capture_output=True, timeout=int(os.environ.get('ESRGAN_TIMEOUT', '180')))
            out = Image.open(tmp).convert('RGB')
            if out.size[0] < 400:
                raise ValueError('small')
            os.makedirs(FACES, exist_ok=True)
            out.save(up, quality=93)
            _esr['made'] += 1
        except Exception as e:
            _esr['failed'] += 1
            print(f'cards: 写真の拡大に失敗 {name} {type(e).__name__}')
        _esr['sec'] += time.time() - t0
    if px > 250 and os.path.exists(up):
        return Image.open(up).convert('RGB').resize((px, px), Image.LANCZOS)
    im = Image.open(src).convert('RGB').resize((px, px), Image.LANCZOS)
    if px > 250:
        from PIL import ImageFilter
        im = im.filter(ImageFilter.UnsharpMask(radius=3, percent=70, threshold=2))
    return im


def cover(url):
    # 作品のパッケージ（商品メイン画像の大きい版 pl.jpg）。そのままの形で返す。取れなければ None
    if not PHOTO or not url or not url.startswith('https://pics.dmm.co.jp/') or 'now_printing' in url:
        return None
    # 元の大きさ（表紙 2184px）は DMM の画像サーバー awsimgsrc から。取れなければ pics の 800px
    path = os.path.join(CACHE, 'big_' + url.rsplit('/', 1)[-1])
    try:
        if not os.path.exists(path):
            os.makedirs(CACHE, exist_ok=True)
            data = None
            for u in (url.replace('https://pics.dmm.co.jp/', 'https://awsimgsrc.dmm.co.jp/pics_dig/'), url):
                try:
                    data = urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'}), timeout=20).read()
                    Image.open(io.BytesIO(data)).verify()
                    break
                except Exception:
                    data = None
            if not data:
                return None
            Image.open(io.BytesIO(data)).verify()
            open(path, 'wb').write(data)
        im = Image.open(path).convert('RGB')
        return im if im.size[0] >= 400 else None
    except Exception:
        return None


def person(im, d, url, x, y, size, name, label_h, badge=None, frame=WHITE):
    # 写真＋下に黒い名前の札＋左上に順位の丸い札
    d.rectangle([x - 5, y - 5, x + size + 4, y + size + 4], fill=frame)
    ph = big(url, size) if url else None
    if ph:
        im.paste(ph, (int(x * S), int(y * S)))
    else:
        # 写真が無い人（FANZA に写真が載る前の新人など）：色の面に名前の1文字目を大きく
        d.rectangle([x, y, x + size, y + size], fill=PINK)
        d.rectangle([x, y, x + size, y + size], outline=(215, 215, 215), width=1)
        ini = name[:1]
        isz = int(size * 0.46)
        d.text((x + (size - d.tw(ini, (isz, 900))) / 2, y + (size - label_h) / 2 - isz * 0.72), ini, (isz, 900), fill=ARED)
    d.rectangle([x, y + size - label_h, x + size, y + size], fill=BLACK)
    f, s = afit(d, name, int(label_h * 0.66), size - 12, 900, floor=10)
    d.text((x + (size - d.tw(name, f)) / 2, y + size - label_h + (label_h - s * 1.45) / 2), name, f, fill=WHITE)
    if badge:
        r, t = max(26, size // 7), str(badge)
        d.ellipse([x - 10, y - 10, x - 10 + 2 * r, y - 10 + 2 * r], fill=ARED, outline=WHITE, width=3)
        f, s = afit(d, t, int(r * 1.05), r * 1.55, 900, floor=10)
        d.text((x - 10 + r - d.tw(t, f) / 2, y - 10 + r - s * 0.74), t, f, fill=WHITE)


def parts(d, x, y, segs, size, weight=900):
    # 色ちがいの文字を続けて書く。w＝白・y＝黄・k＝黒・m＝黒＋黄色のマーカー
    for text, col in segs:
        w = d.tw(text, (size, weight))
        if col == 'm':
            d.rectangle([x - 2, y + size * 0.60, x + w + 2, y + size * 1.10], fill=YEL)
        d.text((x, y), text, (size, weight), fill={'w': WHITE, 'y': YEL}.get(col, BLACK))
        x += w
    return x


def wrap(d, text, font, width):
    # 行頭に句読点が来ないように折り返す
    lines, cur = [], ''
    for ch in text:
        if ch == '\n':
            lines.append(cur)
            cur = ''
        elif d.tw(cur + ch, font) > width:
            # 句読点・閉じかっこは行頭に置かない：前の字（と続く句読点）ごと次の行へ送る
            keep = ''
            if ch.isdigit() or ch == ',':
                # 数字の途中では折り返さない（「1／00位」にしない）：続いている数字ごと次の行へ
                while cur and (cur[-1].isdigit() or cur[-1] == ','):
                    keep, cur = cur[-1] + keep, cur[:-1]
                if not cur:
                    cur, keep = keep, ''
            elif ch in '、。）」':
                while cur and cur[-1] in '、。）」':
                    keep, cur = cur[-1] + keep, cur[:-1]
                if cur:
                    keep, cur = cur[-1] + keep, cur[:-1]
            lines.append(cur)
            cur = keep + ch
        else:
            cur += ch
    return lines + [cur]


THEMES = {
    # 帯の下線・札・丸い順位・グラフの色, 左の面の色
    'red': ((214, 30, 40), (255, 236, 238)),
    'pink': ((236, 64, 140), (255, 234, 244)),
    'blue': ((24, 104, 220), (232, 241, 255)),
    'gold': ((196, 136, 0), (255, 245, 216)),
    'purple': ((124, 70, 200), (242, 235, 255)),
    'green': ((0, 150, 110), (228, 247, 239)),
}


SOURCE = '出典：AV番付調べ（FANZAの人気順を毎日記録して独自に集計）／写真：FANZA　avbanzuke.com'


def a_header(d, it):
    # 上：黒帯（色つきの札・日付・見出し）＋色つきの下線
    d.rectangle([0, 0, W, 150], fill=BLACK)
    d.rectangle([0, 150, W, 158], fill=ARED)
    w = d.tw(it['label'], (24, 900)) + 30
    d.rectangle([36, 20, 36 + w, 58], fill=ARED)
    d.text((51, 21), it['label'], (24, 900), fill=WHITE)
    d.text((36 + w + 18, 24), it['head'], (21, 600), fill=(205, 205, 205))
    size = 66
    while size > 34 and sum(d.tw(t, (size, 900)) for t, _ in it['segs']) > W - 72:
        size -= 2
    parts(d, 36, 66 + (66 - size) * 0.6, it['segs'], size)


def a_rows(d, it, x, y, xmax, step=35):
    # データの札（黒い見出し＋値）
    for k, v in it['rows'][:4]:
        d.rectangle([x, y, x + 110, y + 28], fill=BLACK)
        f, s = afit(d, k, 17, 98, 800, floor=11)
        d.text((x + 8, y + 2 + (17 - s) * 0.7), k, f, fill=WHITE)
        f, s = afit(d, v, 19, xmax - x - 120 - 10, 800, floor=12)
        d.text((x + 120, y + 1 + (19 - s) * 0.7), v, f, fill=BLACK)
        y += step


def a_text(d, it, x0, right, y0=176, room=176):
    # 小見出し（数字にマーカー）＋色つきの一言＋本文
    sub, kick = 46, it.get('kicker') or ''
    need = lambda z: sum(d.tw(t, (z, 900)) for t, _ in it['sub']) + (16 + d.tw(kick, (26, 900)) if kick else 0)
    while sub > 36 and need(sub) > right - x0:
        sub -= 2
    if need(sub) > right - x0:
        kick = ''
    x = parts(d, x0, y0 + (46 - sub) * 0.5, it['sub'], sub)
    if kick:
        d.text((x + 16, y0 + 20), kick, (26, 900), fill=ARED)
    bsize = 23
    while bsize > 18 and len(wrap(d, it['body'], (bsize, 600), right - x0)) * bsize * 1.48 > room:
        bsize -= 1
    y = y0 + 72
    for line in wrap(d, it['body'], (bsize, 600), right - x0):
        d.text((x0, y), line, (bsize, 600), fill=BLACK)
        y += bsize * 1.48


def a_chart(d, it, bx0, by0, bx1, by1):
    # 順位の推移（上ほど上位・対数の目盛り）
    d.rectangle([bx0, by0, bx1, by1], fill=PALE)
    tw_ = d.tw(it['chartTitle'], (20, 900)) + 24
    d.rectangle([bx0, by0, bx0 + max(190, tw_), by0 + 34], fill=BLACK)
    d.text((bx0 + 12, by0 + 3), it['chartTitle'], (20, 900), fill=YEL)
    ser = it['series']
    have = [p for p in ser if p.get('pos')]
    if have:
        import math
        hi = math.log(max(max(p['pos'] for p in have) * 1.4, 3))
        step = (bx1 - bx0 - 90) / max(1, len(ser) - 1)
        pts = [((bx0 + 40 + i * step) if len(ser) > 1 else (bx0 + bx1) / 2, by0 + 62 + math.log(p['pos']) / hi * (by1 - by0 - 100), p) for i, p in enumerate(ser) if p.get('pos')]
        if len(pts) > 1:
            d.line([(px, py) for px, py, _ in pts], fill=ARED, width=5)
        for px, py, _ in pts:
            d.ellipse([px - 6, py - 6, px + 6, py + 6], fill=ARED)
        every = 2 if len(ser) > 5 else 1
        for i, p in enumerate(ser):
            if (len(ser) - 1 - i) % every == 0:
                t = f"{int(p['day'][5:7])}/{int(p['day'][8:])}"
                d.text((bx0 + 40 + i * step - d.tw(t, (14, 600)) / 2, by1 - 26), t, (14, 600), fill=GRAY)
        px, py, p = pts[-1]
        d.ellipse([px - 11, py - 11, px + 11, py + 11], fill=ARED, outline=BLACK, width=3)
        t = f"{p['pos']:,}位"
        # 最後の点の順位。線が上から来るとき（順位が下がった日）は点の下に書く
        down = len(pts) > 1 and pts[-2][1] < py - 4
        lw = d.tw(t, (30, 900))
        # 字を置く場所の真ん中で、線がどれだけ下を通るか。近ければ（線がゆるい・前の点がすぐ横）点の上に書く
        gap = (pts[-2][1] - py) * min(1, (16 + lw / 2) / max(1, px - pts[-2][0])) if len(pts) > 1 else 99
        if down and py + 52 > by1 - 26:
            # 下がった日で、下に書くと日付に重なるとき：点の右上に書く（線は左上から来る）
            d.text((min(px - 14, bx1 - 6 - lw), py - 54), t, (30, 900), fill=ARED)
        elif not down and gap < 26:
            d.text((px + 12 - lw, max(by0 + 4, py - 54)), t, (30, 900), fill=ARED)
        else:
            d.text((px - 16 - lw, py + 8 if down else max(by0 + 38, py - 22)), t, (30, 900), fill=ARED)
        if len(pts) > 1:
            qx, qy, q = pts[-2]
            # 前の記録の順位。最後の点と高さが近いときは、どちらの点の順位か分からなくなるので書かない（見出しにある）
            if q['pos'] / max(1, p['pos']) >= 3 and qy - py >= 60:
                t = f"{q['pos']:,}位"
                ty = qy - 40 if qy - 40 > by0 + 40 else qy + 10
                d.text((max(bx0 + 6, qx + 12 - d.tw(t, (21, 900))), ty), t, (21, 900), fill=BLACK)
    else:
        d.text((bx0 + 24, by0 + 90), 'この期間は順位の記録なし', (18, 600), fill=GRAY)


def article(it):
    # 配置は3つ：photo-left（顔が左）／photo-right（顔が右）＝どちらも主役1人・グラフを横いっぱい／lineup（5人を横に並べる・週間女優番付だけ）
    global ARED, PINK
    ARED, PINK = THEMES.get(it.get('theme') or 'red', THEMES['red'])
    _im = Image.new('RGB', (W * S, H * S), WHITE)
    d = SD(ImageDraw.Draw(_im))
    a_header(d, it)
    layout = it.get('layout') or 'photo-left'
    if layout == 'lineup' and len(it.get('lineup') or []) < 4:
        layout = 'photo-left'
    hero = it['hero']
    pack = cover(it.get('pack')) if layout == 'package' else None
    if layout == 'package' and not pack:
        layout = 'photo-left'
    if layout == 'package' and not os.environ.get('CARD_FRAME'):
        # 12-21 Ray「カード型でなくてもいい・ジャケット写真だけで」：パッケージそのものを1枚（大きさを変えるだけ）。情報は投稿の文に
        return pack if pack.size[0] <= 1600 else pack.resize((1600, int(pack.size[1] * 1600 / pack.size[0])), Image.LANCZOS)  # X の画像は5MBまで（PNG で約3MBに収める）
    if layout == 'package':
        # （CARD_FRAME=1 のとき）右にパッケージを丸ごと（DMM の決まり：大きさを変えるだけ・切り抜き・文字の重ねはしない）。左に順位・顔・データ
        bh = H - 158 - 14 - 22
        bw = int(bh * pack.size[0] / pack.size[1])
        if bw > W - 36 - 440:
            bw = W - 36 - 440
            bh = int(bw * pack.size[1] / pack.size[0])
        px, py = W - 24 - bw, 158 + 14
        _im.paste(pack.resize((bw * S, bh * S), Image.LANCZOS), (px * S, py * S))
        x0, right = 36, px - 28
        sub = 52
        while sub > 30 and sum(d.tw(t, (sub, 900)) for t, _ in it['sub']) > right - x0:
            sub -= 2
        parts(d, x0, 178 + (52 - sub) * 0.5, it['sub'], sub)
        kick = it.get('kicker') or ''
        if kick:
            f, s = afit(d, kick, 28, right - x0, 900)
            d.text((x0, 246), kick, f, fill=ARED)
        person(_im, d, hero.get('image'), x0, 300, 180, hero['name'], 36, badge=None)
        a_rows(d, it, x0, 504, right)
        d.text((x0, H - 20), SOURCE, (11, 600), fill=(150, 150, 150))
    elif layout == 'photo-right':
        d.rectangle([W - 396, 158, W, H], fill=PINK)
        person(_im, d, hero.get('image'), W - 360, 180, 324, hero['name'], 54, badge=hero.get('badge'))
        a_rows(d, it, W - 360, 524, W - 36 + 10)
        a_text(d, it, 36, W - 424)
        a_chart(d, it, 36, 430, W - 424, 628)
        d.text((36, H - 22), SOURCE, (11, 600), fill=(150, 150, 150))
    elif layout == 'lineup':
        # 左に主役（小さめ）とデータ、右に文、下に5人の並び
        d.rectangle([0, 158, W, 404], fill=PINK)
        person(_im, d, hero.get('image'), 36, 178, 208, hero['name'], 38, badge=hero.get('badge'))
        a_text(d, it, 274, W - 36, y0=174, room=150)
        d.rectangle([36, 420, W - 36, 454], fill=BLACK)
        d.text((48, 423), it['topLabel'], (20, 900), fill=YEL)
        note = it.get('topNote') or ''
        d.text((W - 48 - d.tw(note, (16, 700)), 427), note, (16, 700), fill=(205, 205, 205))
        people = it['lineup'][:5]
        gap = (W - 72 - 5 * 150) / 4
        for i, r in enumerate(people):
            x = 36 + 6 + i * (150 + gap) if len(people) == 5 else 36 + 6 + i * ((W - 72) / len(people))
            me = r['name'] == hero['name']
            person(_im, d, r.get('image'), x, 474, 138, r['name'], 28, badge=r['rank'], frame=ARED if me else WHITE)
            f, s = afit(d, r.get('stat') or '', 20, 150, 900, floor=12)
            d.text((x + (138 - d.tw(r.get('stat') or '', f)) / 2, 618), r.get('stat') or '', f, fill=ARED if me else BLACK)
        d.text((36, H - 20), SOURCE, (11, 600), fill=(150, 150, 150))
    else:
        d.rectangle([0, 158, 396, H], fill=PINK)
        person(_im, d, hero.get('image'), 36, 180, 324, hero['name'], 54, badge=hero.get('badge'))
        a_rows(d, it, 36, 524, 396)
        x0, right = 424, W - 36
        a_text(d, it, x0, right)
        a_chart(d, it, x0, 430, right, 628)  # 主役は1人（12-21）：ほかの人の顔は並べず、グラフを横いっぱいに
        d.text((x0, H - 22), SOURCE, (11, 600), fill=(150, 150, 150))
    return _im


def og():
    # X のリンクカード用（twitter:image）。文字だけ・全ページ共通。public/og.png に置く（作り直すときだけ：python3 scripts/cards.py og）
    im, d = base()
    center(d, 150, 'AV番付', F(190))
    d.line([140, 420, W - 140, 420], fill=INK, width=2)
    center(d, 445, '毎日の番付・女優番付・番付ニュース', F(48), RED)
    center(d, 540, FOOT, F(30, 600), SUB)
    im.save(os.path.join(ROOT, 'public/og.png'), optimize=True)


def profile():
    # X のアイコン（400×400・丸く切られる）とヘッダー（1500×500）。文字だけ・写真は入れない。出力＝assets/x/（作り直すときだけ：python3 scripts/cards.py profile）
    paper = Image.open(os.path.join(ROOT, 'assets/cards/bg_daily.png')).convert('RGB').crop((150, 120, 1050, 555))
    out = os.path.join(ROOT, 'assets/x')
    os.makedirs(out, exist_ok=True)
    # アイコン：朱の地に白抜きの「番付」。丸の中に収まるよう中央に寄せる
    im = Image.new('RGB', (800, 800), RED)
    d = ImageDraw.Draw(im)
    d.ellipse([40, 40, 760, 760], outline=BG, width=10)
    center(d, 150, 'AV', F(150), BG, cx=400)
    center(d, 320, '番付', F(260), BG, cx=400)
    im.resize((400, 400), Image.LANCZOS).save(os.path.join(out, 'icon.png'), optimize=True)
    # ヘッダー：和紙の地・上下に朱と黒の帯。左下はアイコンが重なるので文字は中央から右へ
    im = paper.resize((1500, 725), Image.LANCZOS).crop((0, 110, 1500, 610))
    d = ImageDraw.Draw(im)
    for y0, y1, c in ((0, 26, INK), (30, 36, RED), (464, 470, RED), (474, 500, INK)):
        d.rectangle([0, y0, 1500, y1], fill=c)
    center(d, 85, 'AV番付', F(150), INK, cx=750)
    d.line([430, 300, 1070, 300], fill=INK, width=3)
    center(d, 318, '毎日の番付・女優番付・番付ニュース', F(46), RED, cx=750)
    center(d, 392, 'FANZAの人気順を毎日記録　avbanzuke.com', F(30, 600), SUB, cx=750)
    im.save(os.path.join(out, 'header.png'), optimize=True)


def main():
    if sys.argv[1:] == ['profile']:
        return profile()
    if sys.argv[1:] == ['og']:
        return og()
    src = os.path.join(ROOT, '.cache/cards.json')
    items = json.load(open(src, encoding='utf-8'))
    draw = {'news': news, 'joyu': joyu, 'table': table, 'daily': daily, 'weekly': daily, 'article': article}
    for it in items:
        path = os.path.join(OUT, it['file'])
        os.makedirs(os.path.dirname(path), exist_ok=True)
        draw[it['type']](it).save(path, optimize=True)
    keep = ('type', 'file', 'day', 'order', 'week', 'angle', 'id', 'name', 'stamp', 'good', 'text', 'link', 'withLink')
    with open(os.path.join(OUT, 'index.json'), 'w', encoding='utf-8') as fp:
        json.dump([{k: it[k] for k in keep if k in it} for it in items], fp, ensure_ascii=False)
    # 見本の一覧（毎朝ここを開けば、その日に出す画像と文をまとめて見られる。検索には出さない）
    order = {'article': -1, 'daily': 0, 'news': 1, 'weekly': 2, 'table': 3, 'joyu': 4}  # 記事型（投稿に使う型）を先頭に
    latest = max((i['day'] for i in items if 'day' in i), default='')
    show = [i for i in items if i.get('day', latest) == latest and i['type'] != 'joyu']
    show += [i for i in items if i['type'] == 'joyu' and i.get('good')][:12]
    show += [i for i in items if i['type'] == 'joyu' and not i.get('good')][:6]
    show.sort(key=lambda i: (order[i['type']], i.get('order', 9)))
    esc = lambda t: t.replace('&', '&amp;').replace('<', '&lt;')
    cells = ''.join(f'<figure><img src="/cards/{i["file"]}" loading="lazy" width="600" height="338"><figcaption><b>{i["type"]}{"（投稿に使う型・" + i.get("angle", "") + "）" if i["type"] == "article" else ""}</b><pre>{esc(i["text"])}</pre></figcaption></figure>' for i in show)
    with open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8') as fp:
        fp.write(f'<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><meta name="viewport" content="width=device-width, initial-scale=1"><title>投稿の見本 {latest}</title><style>body{{font-family:sans-serif;margin:16px;background:#eee}}figure{{display:inline-block;vertical-align:top;margin:0 12px 20px 0;width:600px;max-width:100%;background:#fff;padding:8px}}img{{width:100%;height:auto}}pre{{white-space:pre-wrap;font-size:13px;margin:6px 0 0}}</style><h1 style="font-size:18px">投稿の見本（{latest}）</h1>{cells}</html>')
    print(f"cards: 記事型 {sum(i['type'] == 'article' for i in items)}枚・写真の拡大 {'あり' if ESR else 'なし（ESRGAN_DIR が無い）'} 新しく{_esr['made']}人・失敗{_esr['failed']}・{_esr['sec']:.0f}秒")
    print(f"cards: {len(items)}枚（週間 {sum(i['type'] == 'weekly' for i in items)}・毎日 {sum(i['type'] == 'daily' for i in items)}・ニュース {sum(i['type'] == 'news' for i in items)}・番付カード {sum(i['type'] == 'joyu' for i in items)}・番付表 {sum(i['type'] == 'table' for i in items)}）")


if __name__ == '__main__':
    sys.exit(main())
