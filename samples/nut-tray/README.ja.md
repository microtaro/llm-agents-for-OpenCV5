[作例一覧](../../README.ja.md) · [English](README.md)

# ナットの欠品検査

![ナットの欠品検査](../../docs/images/hero-tray.jpg)

## 依頼例

> ナットを数え、青いトレイの空きの行と列を教えてください。

左上を1行1列とします。1枚目は10個で1行3列と3行3列が空き、2枚目は12個、3枚目は11個で2行1列が空きです。金属の反射で数えるため、表面の仕上げで判定が変わることがあります。

OpenCV の呼び出し 10 回と独自 Python 関数 2 個。入力は AI で生成した画像です。

[![ナットの欠品検査](../../docs/images/missing.ja.jpg)](../../docs/images/missing.ja.jpg)

## 入力画像

[tray01.png](images/tray01.png) · [tray02.png](images/tray02.png) · [tray03.png](images/tray03.png)

[計画](plan.json) · [フロー](flow.json)
