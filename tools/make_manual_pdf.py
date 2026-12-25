# 使い方・初期設定マニュアル(PDF)を作る。配布物ではない(生成スクリプト)。
#
#   node tools/manual_shots.cjs        (載せる画面を見本データで撮る)
#   python tools/make_manual_pdf.py    (reportlab と fonttools が要る)
#   → docs/マニュアル_使い方と初期設定.pdf
#
# フォントについて
#   日本語を PDF に埋め込む。埋め込まないと、開く側の環境に日本語フォントが
#   無いときに文字化けではなく「何も表示されない」状態になる。
#   Windows 同梱の NotoSansJP-VF.ttf は可変フォントで、既定インスタンスが
#   Thin(細すぎる)ため、fontTools で wght=400 / 700 に固定してから埋め込む。
#   このフォントは SIL Open Font License 1.1(font の name ID 13/14 で確認済み)。
#   OFL は「そのフォントで作った文書」には制限を課さないため、PDF への埋め込みと
#   その PDF の配布は可。フォントファイル自体はリポジトリに置かない。
#
# Windows 以外では、環境変数 MANUAL_FONT_SRC に Noto Sans JP の可変フォント
# (https://github.com/google/fonts/tree/main/ofl/notosansjp)を指定する。
# 太さ固定版があるときは MANUAL_FONT_REGULAR / MANUAL_FONT_BOLD でもよい。

import io
import os
import re
import sys

from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont as RLTTFont
from reportlab.platypus import (BaseDocTemplate, Frame, Image, KeepTogether, PageBreak,
                                PageTemplate, Paragraph, Spacer, Table, TableStyle)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "マニュアル_使い方と初期設定.pdf")
FONT_SRC = os.environ.get("MANUAL_FONT_SRC") or r"C:\Windows\Fonts\NotoSansJP-VF.ttf"
BUILD = os.path.join(ROOT, "tools", "_fontcache")
SHOTS = os.path.join(ROOT, "tools", "_manualshots")
# Windows 以外では、太さ固定版の Noto Sans JP を環境変数で指定する
FONT_REGULAR = os.environ.get("MANUAL_FONT_REGULAR")
FONT_BOLD = os.environ.get("MANUAL_FONT_BOLD")

# app.js の版をそのまま使う(版だけ古いまま残らないように)
with open(os.path.join(ROOT, "app.js"), encoding="utf-8") as _f:
    APP_VERSION = re.search(r'APP_VERSION = "(v[0-9.]+)"', _f.read()).group(1)

GREEN = colors.HexColor("#2F6B45")
GREEN_L = colors.HexColor("#EDF5EE")
INK = colors.HexColor("#2A362E")
SUB = colors.HexColor("#5B6B60")
LINE = colors.HexColor("#D8E0D2")
BLUE = colors.HexColor("#2A5F80")
BLUE_L = colors.HexColor("#EAF3FA")
RED = colors.HexColor("#9A3B26")
RED_L = colors.HexColor("#F6E4E0")
AMB = colors.HexColor("#7A6414")
AMB_L = colors.HexColor("#F5F0E4")


def register_fonts():
    """可変フォントを Regular / Bold に固定して登録する。"""
    os.makedirs(BUILD, exist_ok=True)
    if FONT_REGULAR and FONT_BOLD:
        pdfmetrics.registerFont(RLTTFont("JP", FONT_REGULAR))
        pdfmetrics.registerFont(RLTTFont("JP-B", FONT_BOLD))
        pdfmetrics.registerFontFamily("JP", normal="JP", bold="JP-B", italic="JP", boldItalic="JP-B")
        return
    if not os.path.exists(FONT_SRC):
        sys.exit("フォントが見つかりません: %s" % FONT_SRC)
    for name, wght, ps in (("JP", 400, "TankmixJP-Regular"), ("JP-B", 700, "TankmixJP-Bold")):
        path = os.path.join(BUILD, "%s.ttf" % ps)
        if not os.path.exists(path):
            vf = TTFont(FONT_SRC)
            static = instancer.instantiateVariableFont(vf, {"wght": wght})
            # 内部の書体名を書き換える。可変フォントを固定しても name テーブルは
            # 元のまま("NotoSansJP-Thin")なので、Regular と Bold が同じ書体名になる。
            # ReportLab は書体名で face を引くため、名前が同じだと後から登録した方が
            # 前のものと同一視され、太字にならない(実測: 見分けがつかない)。
            fam, sub = ps.split("-")
            full = fam + " " + sub
            for rec in static["name"].names:
                if rec.nameID == 1:
                    rec.string = fam
                elif rec.nameID == 2:
                    rec.string = sub
                elif rec.nameID == 4:
                    rec.string = full
                elif rec.nameID == 6:
                    rec.string = ps
                elif rec.nameID in (16, 17):
                    rec.string = fam if rec.nameID == 16 else sub
            static.save(path)
        pdfmetrics.registerFont(RLTTFont(name, path))
    # <b> を JP-B に対応づける。これが無いと Paragraph の <b> が無視される
    pdfmetrics.registerFontFamily("JP", normal="JP", bold="JP-B", italic="JP", boldItalic="JP-B")


def styles():
    def s(name, size, leading, font="JP", color=INK, space_before=0, space_after=3,
          left=0, bullet=None):
        return ParagraphStyle(name, fontName=font, fontSize=size, leading=leading,
                              textColor=color, spaceBefore=space_before,
                              spaceAfter=space_after, leftIndent=left,
                              alignment=TA_LEFT, wordWrap="CJK",
                              bulletFontName=font, bulletFontSize=size)
    return {
        "cover_t": s("cover_t", 26, 36, "JP-B", colors.white),
        "cover_s": s("cover_s", 12, 19, "JP", colors.HexColor("#CFE4D8")),
        "h1": s("h1", 16, 23, "JP-B", GREEN, space_before=6, space_after=7),
        "h2": s("h2", 12.5, 19, "JP-B", INK, space_before=7, space_after=4),
        "p": s("p", 10, 16.5, "JP", INK, space_after=4),
        "small": s("small", 9, 14.5, "JP", SUB, space_after=3),
        "li": s("li", 10, 16.5, "JP", INK, space_after=2, left=11),
        "box": s("box", 9.5, 15.5, "JP", INK, space_after=2),
        "boxb": s("boxb", 9.5, 15.5, "JP-B", INK, space_after=2),
        "stepn": ParagraphStyle("stepn", fontName="JP-B", fontSize=11, leading=16,
                                textColor=colors.white, alignment=TA_CENTER),
        "toc": s("toc", 10.5, 18, "JP", INK, space_after=1),
    }


ST = None
CMAP = set()
STRIPPED = {}

# 絵文字はフォントに字が無い。埋め込みフォント(Noto Sans JP)に無い文字は
# PDF では豆腐(□)になるので、本文に出す前に落とす。落としたぶんは
# ビルドの最後に一覧で出して、消し過ぎていないか目で見る。
# 絵文字フォントを埋め込む手もあるが、Windows 同梱の Segoe UI Emoji は
# 再配布の許諾が無いため使わない。
KEEP = {"⚠", "→", "←", "・", "／", "☓"}


def load_cmap():
    f = TTFont(FONT_REGULAR or os.path.join(BUILD, "TankmixJP-Regular.ttf"))
    for t in f["cmap"].tables:
        CMAP.update(chr(c) for c in t.cmap)


def clean(text):
    out = []
    for ch in text:
        if ch in CMAP or ch in KEEP:
            out.append(ch)
        else:
            STRIPPED[ch] = STRIPPED.get(ch, 0) + 1
    t = "".join(out)
    t = re.sub(r"[ 　]+", " ", t)
    t = t.replace("「 ", "「").replace(" 」", "」").replace("（ ", "（").replace(" ）", "）")
    t = t.replace("<b> ", "<b>").replace(" </b>", "</b>")
    return t.strip()


def P(text, kind="p"):
    return Paragraph(clean(text), ST[kind])


def LI(text):
    return Paragraph(clean(text), ST["li"], bulletText="・")


def box(rows, bg, border, pad=6):
    """段落のリストを色付きの箱に入れる。"""
    t = Table([[rows]], colWidths=[174 * mm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), bg),
        ("BOX", (0, 0), (-1, -1), 0.9, border),
        ("LEFTPADDING", (0, 0), (-1, -1), pad + 2),
        ("RIGHTPADDING", (0, 0), (-1, -1), pad + 2),
        ("TOPPADDING", (0, 0), (-1, -1), pad),
        ("BOTTOMPADDING", (0, 0), (-1, -1), pad),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    return t


def note(title, lines, tone="amber"):
    tone_map = {"amber": (AMB_L, colors.HexColor("#E2D8A9"), AMB),
                "blue": (BLUE_L, colors.HexColor("#C6DAE7"), BLUE),
                "red": (RED_L, colors.HexColor("#E7C3BA"), RED),
                "green": (GREEN_L, colors.HexColor("#BFDDCB"), GREEN)}
    bg, br, fg = tone_map[tone]
    inner = [Paragraph(clean(title), ParagraphStyle("nt", parent=ST["boxb"], textColor=fg))]
    inner += [P(x, "box") for x in lines]
    return box(inner, bg, br)


def step(n, title, lines):
    """番号つきの手順ブロック。改ページで割れないようにまとめる。"""
    num = Table([[Paragraph(str(n), ST["stepn"])]], colWidths=[9 * mm], rowHeights=[9 * mm])
    num.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), GREEN),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    body = [Paragraph(clean(title), ST["h2"])] + [P(x) for x in lines]
    t = Table([[num, body]], colWidths=[12 * mm, 162 * mm])
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("LINEBELOW", (0, 0), (-1, -1), 0.6, LINE),
    ]))
    return KeepTogether(t)


def shot(name, caption, width=55):
    """画面の写真と説明。幅は mm。説明は写真の上に置く。"""
    path = os.path.join(SHOTS, name + ".png")
    if not os.path.exists(path):
        sys.exit("画面の写真がありません。先に node tools/manual_shots.cjs を実行してください: %s" % path)
    img = Image(path)
    img.drawHeight = width * mm * img.imageHeight / img.imageWidth
    img.drawWidth = width * mm
    frame = Table([[img]], colWidths=[width * mm])
    frame.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#9AA89E")),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    return [Paragraph(clean(caption), ST["boxb"]), frame]


def shots(columns, width=58):
    """画面の写真を横に並べる。columns は列ごとの中身のリスト。"""
    t = Table([columns], colWidths=[width * mm] * len(columns), hAlign="CENTER")
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 1.5 * mm),
        ("RIGHTPADDING", (0, 0), (-1, -1), 1.5 * mm),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    return t


def grid(header, rows, widths):
    data = [[Paragraph(clean(c), ST["boxb"]) for c in header]]
    data += [[Paragraph(clean(c), ST["box"]) for c in r] for r in rows]
    t = Table(data, colWidths=[w * mm for w in widths], repeatRows=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), GREEN_L),
        ("GRID", (0, 0), (-1, -1), 0.6, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    return t


def on_page(canv, doc):
    canv.saveState()
    if doc.page > 1:
        canv.setFillColor(GREEN)
        canv.rect(0, A4[1] - 12 * mm, A4[0], 12 * mm, stroke=0, fill=1)
        canv.setFillColor(colors.white)
        canv.setFont("JP-B", 8.5)
        canv.drawString(18 * mm, A4[1] - 8.2 * mm, "薬液調合ノート（農薬散布防除記録）　使い方・初期設定マニュアル")
        canv.drawRightString(A4[0] - 18 * mm, A4[1] - 8.2 * mm, APP_VERSION)
        canv.setFillColor(SUB)
        canv.setFont("JP", 8.5)
        canv.drawCentredString(A4[0] / 2, 10 * mm, "- %d -" % doc.page)
    canv.restoreState()


def on_cover(canv, doc):
    canv.saveState()
    canv.setFillColor(GREEN)
    canv.rect(0, A4[1] - 78 * mm, A4[0], 78 * mm, stroke=0, fill=1)
    canv.setFillColor(colors.white)
    canv.setFont("JP-B", 24)
    canv.drawString(20 * mm, A4[1] - 40 * mm, "薬液調合ノート")
    canv.setFont("JP-B", 15)
    canv.drawString(20 * mm, A4[1] - 51 * mm, "（農薬散布防除記録）")
    canv.setFont("JP", 12)
    canv.setFillColor(colors.HexColor("#CFE4D8"))
    canv.drawString(20 * mm, A4[1] - 64 * mm, "使い方・初期設定マニュアル")
    canv.setFont("JP-B", 14)
    canv.setFillColor(colors.white)
    canv.drawRightString(A4[0] - 20 * mm, A4[1] - 40 * mm, APP_VERSION)
    canv.setFont("JP", 9)
    canv.setFillColor(colors.HexColor("#CFE4D8"))
    canv.drawRightString(A4[0] - 20 * mm, A4[1] - 50 * mm, "2026-12 時点")
    canv.setFillColor(SUB)
    canv.setFont("JP", 8.5)
    canv.drawCentredString(A4[0] / 2, 12 * mm,
                           "農薬の登録内容は変わります。使用前に必ず容器のラベルを確認してください。")
    canv.restoreState()


def build_story():
    s = []
    # ── 表紙 ──
    s.append(Spacer(1, 62 * mm))
    s.append(note("このマニュアルの使い方", [
        "各端末で1回だけ行う<b>初期設定</b>と、毎日の<b>使い方</b>をまとめています。",
        "管理者の作業（データベースとスプレッドシートの用意）は、6章にあります。",
    ], "green"))
    s.append(Spacer(1, 6 * mm))
    s.append(P("目次", "h1"))
    for t in ["1. このアプリでできること", "2. 各端末の初期設定", "3. 使い方　1日の流れ",
              "4. 防除記録を見る・出力する", "5. 困ったとき", "6. 管理者の作業（最初に1回）",
              "7. データの取り扱いと注意"]:
        s.append(Paragraph(clean(t), ST["toc"]))
    s.append(PageBreak())

    s.append(P("1. このアプリでできること", "h1"))
    s.append(P("農薬タンクミックスの薬量・水量の計算と、防除記録をまとめるアプリです。"
               "一度開いた端末では、<b>電波の届かない圃場でも使えます</b>。"
               "記録は端末に保存され、同じチームコードの端末どうしで共有できます。"))
    s.append(grid(["タブ", "できること"], [
        ["希釈計算", "タンク1杯分の水量と薬量を計算します。薬剤の登録もここで行います。"],
        ["作業", "その日に回る圃場・薬剤・投下量を決め、地図で実績を入れて送ります。"],
        ["圃場", "地図で圃場を囲んで登録し、名前・作物・面積・地区を管理します。"],
        ["防除記録", "散布済の記録を期間・圃場・薬剤で絞り込み、CSV出力や印刷をします。"],
        ["設定", "記録者名・チームコード、表示単位、作物、農薬データ、地図の設定をします。"],
    ], [42, 132]))
    s.append(Spacer(1, 3 * mm))
    s.append(shots([shot("t1-tabs", "画面の下のタブ（押して切り替えます）", 90)], 93))
    s.append(P("記録の流れ", "h2"))
    flow = ["スマホ・タブレット（アプリ）　圏外でも記録できます",
            "↓　電波のある所で送る・受け取る",
            "Supabase（チームで共有するデータベース）",
            "↓　1時間ごとに写す",
            "Googleスプレッドシート（控え・台帳「防除記録」）"]
    t = Table([[P(x, "boxb")] for x in flow], colWidths=[130 * mm])
    t.setStyle(TableStyle([("BOX", (0, r), (0, r), 1, GREEN) for r in (0, 2, 4)]
                          + [("BACKGROUND", (0, r), (0, r), GREEN_L) for r in (0, 2, 4)]))
    s.append(t)

    s.append(Spacer(1, 4 * mm))
    s.append(P("2. 各端末の初期設定", "h1"))
    s.append(step(1, "アプリを開いてホーム画面に追加する", [
        "電波のある場所で <b>https://fujimito.github.io/AGRI.APP.F/</b> を開きます。",
        "iPhoneはSafariの「共有」→「ホーム画面に追加」、AndroidはChromeのメニュー→「ホーム画面に追加」です。"]))
    s.append(step(2, "記録者名とチームコードを入れる", [
        "「設定」タブ →「<b>共有とチーム</b>」を開き、記録者名とチームコードを入れます。",
        "一緒に作業する端末は<b>同じチームコード</b>にします。大文字と小文字は区別されます。",
        "画面の右上が緑の「<b>共有中</b>」になれば、共有できる状態です。赤い字のときは、押すと理由が出ます。"]))
    s.append(note("チームコードは合言葉と同じ扱いにしてください", [
        "コードを知っている人は、そのチームの圃場や記録を読み書きできます。"
        "会社名や年号だけの推測されやすい文字列は避け、外部に知らせないでください。"], "red"))
    s.append(step(3, "農薬データを取り込む（任意）", [
        "「設定」タブ →「農薬データ」→「<b>農薬データを取り込む</b>」を押します。",
        "チームコードを入れた後に行ってください。取り込めば圏外でも検索できます。"]))
    s.append(step(4, "地図の設定（任意）", [
        "何もしなければ無料地図（国土地理院）を使います。",
        "Googleマップを使うときは「地図タブの設定」で「Google」を選び、APIキーを保存します。キーは端末ごとに必要です。"
        "Google Cloud側で、利用できるWebサイトの制限を必ず設定してください。"]))

    s.append(P("3. 使い方　1日の流れ", "h1"))
    s.append(step(1, "圃場を登録する（初めての圃場だけ）", [
        "「圃場」タブで「<b>圃場を囲む</b>」を押し、角を順にタップします。3点以上で面積が自動で計算されます。",
        "角を直すときは「足す」「動かす」「消す」を選びます。間違えたら「1つ戻す」を押します。",
        "名前などを入れて「<b>この圃場を登録</b>」を押します。「全画面」にすると地図が広がり、続けて何枚も登録できます。",
        "名前や面積を直すときは「圃場一覧」で圃場を押し、「名前・作物・面積・地区を編集」を選びます。",
        "登録した圃場はチームに自動で共有されます。圏外やチームコードを入れる前に登録した分は、5章の方法で送ってください。"]))
    s.append(shots([
        shot("f1-draw", "角を打つ（全画面・見本）"),
        shot("f2-name", "名前を入れて登録する"),
        shot("f3-list", "圃場一覧"),
    ]))
    s.append(P("見本の画面では、地図の写真を省いています。実際には衛星写真か地図が出ます。", "small"))
    s.append(step(2, "作業予定をつくって共有する", [
        "「作業」タブで作業日を選び、「<b>本日の作業圃場登録</b>」を開いて、①から④の順に進めます。",
        "① 圃場：回る順に「<b>追加</b>」を押します。地区を選ぶと、まとめて追加できます。",
        "② 薬剤：「前回と同じ薬液を使う」「登録薬剤から」「手入力で追加」のどれかで入れ、<b>希釈倍率をラベルと照らし合わせます</b>。",
        "③ 投下量：10aあたりの量（L）を入れて「<b>面積から計算して次へ</b>」を押すと、圃場ごとの薬液量が出ます。小数点は「.」で入れます（「,」は桁区切りになります）。",
        "④ 予定を共有：「<b>作業予定を共有</b>」を押すと、他の端末にも予定が届きます。"]))
    s.append(shots([
        shot("1-fields", "① 圃場を選ぶ（数値は見本）"),
        shot("2-chems", "② 薬剤と倍率を入れる"),
        shot("3-rate", "③ 投下量を入れる") + [Spacer(1, 3 * mm)] + shot("4-share", "④ 予定を共有する"),
    ]))
    s.append(note("同じ圃場を1日に2回撒くとき", [
        "実績を入れた圃場には「<b>もう一度</b>」が出ます。午前と午後に分けて撒くときなど、同じ圃場をもう一度作業する日だけ使います。"], "blue"))
    s.append(Spacer(1, 2 * mm))
    s.append(step(3, "調合する", [
        "「希釈計算」タブで、タンク1杯分の水量と薬量を確認します。"
        "作業予定と薬剤が違うときは「○月○日の薬剤を使う」で読み込めます。",
        "混ぜる順番は一般的な目安です。<b>混用の可否と順番は、必ず各薬剤のラベルとメーカーの指示を優先してください。</b>"]))
    s.append(step(4, "散布しながら実績を入れる", [
        "「<b>作業圃場(地図)</b>」を押して地図を開き、圃場をタップして「<b>散布済にする</b>」か「<b>実績入力</b>」を押します。",
        "「散布済にする」は、<b>予定の散布量をそのまま実散布量として記録します</b>。"
        "量が違うときは、後から「実績を直す」で直してください。",
        "何回かに分けて撒いたときは「フライトを追加」で1回ずつ入れます。合計は自動で出ます。",
        "地図の色：緑＝実施済／赤＝未実施／青＝前日までに済／黄＝対象外。",
        "残りの圃場数・面積・薬液量は「本日の予定」のいちばん上に出ます。"]))
    s.append(shots([
        shot("c1-calc", "調合の結果（倍率は見本）"),
        shot("5-report", "実績の入力（地図の上に出ます）"),
        shot("6-summary", "残りの確認（本日の予定）"),
    ]))
    s.append(step(5, "実績を送信する", [
        "作業後、電波のある場所で「<b>実績を送信</b>」を押します。",
        "<b>作業予定と実績は自動では送られません。</b>未送信の件数が0になったことを確認してください。"]))

    s.append(P("4. 防除記録を見る・出力する", "h1"))
    s.append(P("「防除記録」タブで「<b>絞り込み</b>」を押すと、チーム・期間（今シーズン／今月／全期間／期間を指定）・圃場・薬剤名で絞り込めます。"
               "圃場名を押すと、その圃場の履歴と、薬剤ごとの使用回数が出ます。"))
    s.append(P("「<b>CSV</b>」で書き出し、「<b>印刷</b>」で紙やPDFにできます。どちらも、絞り込んだ記録を全件出します。"
               "別のチームコードを入れると、そのチームの記録を読み込んで表示できます（記録は端末に保存しませんが、入力したコードは選択肢に残ります）。"
               "0件のときはコードの打ち間違いを確かめてください。"))
    s.append(P("アグリノートへの転記用の表示は、「作業」タブのいちばん下「記録の書き出し」にあります。CSVと印刷もここからできます。"))
    s.append(shots([
        shot("r1-records", "防除記録の画面（見本）", 52),
        shot("s1-settings", "設定の画面（見本）", 52),
    ], 58))

    s.append(P("5. 困ったとき", "h1"))
    s.append(grid(["状況", "確認すること"], [
        ["他の端末の記録が出ない", "チームコードが一字一句同じか。画面の右上が「共有中」か。送る側が送信ボタンを押したか。"],
        ["圏外で登録した圃場・薬剤が届かない", "電波のある所で「設定」→「詳しい設定を表示」→「同期と送り直し」→「今すぐ同期する」。"],
        ["送信できない", "電波があるか。チームコードが入っているか。記録は端末に残るので、後で押し直せます。"],
        ["画面が古いまま", "「設定」→「アプリの更新」→「最新版に更新する」。保存データは消えません。"],
        ["送り直したい", "「設定」→「詳しい設定を表示」→「同期と送り直し」。接続テストもここにあります。"],
        ["新しい画面が使いにくい", "「設定」→「画面の新旧」で「以前の画面」を選びます。その端末だけ切り替わり、記録は変わりません。"],
        ["現在地が出ない", "端末とブラウザの位置情報の許可を確認します。"],
        ["スプレッドシートに出ない", "写しは1時間ごとです。急ぐときは管理者が syncFromSupabase を実行します。"],
    ], [42, 132]))

    s.append(PageBreak())
    s.append(P("6. 管理者の作業（最初に1回）", "h1"))
    s.append(step(1, "Supabaseの管理画面", [
        "Authentication → Sign In / Providers で「<b>Allow anonymous sign-ins</b>」をオンにします。",
        "Storage の「chemdb」（非公開）に chemdb.json をアップロードします。"
        "chemdb.json は tools/update_chemdb.py で作ります。公開の場所には置かないでください。"]))
    s.append(step(2, "Googleスプレッドシート（控え）", [
        "新しいスプレッドシートを作り、「拡張機能」→「Apps Script」に <b>Code.gs</b> の中身を貼り付けて保存します。",
        "シートがまだ空なら、先に スクリプト プロパティ <b>SB_SYNC_TEAMS</b> にチームコードを入れます"
        "（複数はカンマ区切り）。この指定があると指定したチームだけを写すので、チームが増えたら追記してください。",
        "<b>installSheetSync</b> を1回実行して権限を許可します。以後は1時間ごとに写ります。",
        "<b>installSupabaseKeepAlive</b> も1回実行します（無料プランの休止を防ぎます）。"]))

    s.append(Spacer(1, 4 * mm))
    s.append(P("7. データの取り扱いと注意", "h1"))
    s.append(note("データの取り扱い", [
        "送信されるもの：圃場名／作物／面積／圃場の位置（緯度経度）／地区／薬剤／作業記録／記録者名／端末ID。",
        "<b>作業者の現在地は、チームの端末やデータベースには送りません。</b>送信先はこのアプリ用のSupabaseで、"
        "スプレッドシートへはそこから写します。地図の表示・住所検索・ナビでは、国土地理院やGoogleと通信します。"], "blue"))
    s.append(Spacer(1, 2 * mm))
    s.append(note("注意と免責", [
        "このアプリは計算と記録を補助する道具です。適用作物・希釈倍率・使用時期・総使用回数などは、"
        "必ず<b>製品のラベルとFAMICの登録情報</b>で確認してください。",
        "ブラウザのサイトデータを消すと、未送信の記録も消えます。大事な記録は早めに送信してください。"], "amber"))
    return s


def main():
    register_fonts()
    load_cmap()
    global ST
    ST = styles()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    doc = BaseDocTemplate(OUT, pagesize=A4,
                          leftMargin=18 * mm, rightMargin=18 * mm,
                          topMargin=18 * mm, bottomMargin=16 * mm,
                          title="薬液調合ノート 使い方・初期設定マニュアル",
                          author="", subject="農薬散布防除記録アプリ %s" % APP_VERSION)
    frame_cover = Frame(18 * mm, 16 * mm, 174 * mm, A4[1] - 34 * mm, id="cover")
    frame_body = Frame(18 * mm, 16 * mm, 174 * mm, A4[1] - 34 * mm, id="body")
    doc.addPageTemplates([
        PageTemplate(id="cover", frames=[frame_cover], onPage=on_cover),
        PageTemplate(id="body", frames=[frame_body], onPage=on_page),
    ])
    story = build_story()
    # 表紙のあとは本文テンプレートに切り替える
    from reportlab.platypus import NextPageTemplate
    story.insert(0, NextPageTemplate("body"))
    doc.build(story)
    print("wrote", OUT, os.path.getsize(OUT), "bytes")
    if STRIPPED:
        rep = " ".join("U+%04X(%d)" % (ord(k), v) for k, v in sorted(STRIPPED.items()))
        print("フォントに無いため落とした文字:", rep)


if __name__ == "__main__":
    main()
