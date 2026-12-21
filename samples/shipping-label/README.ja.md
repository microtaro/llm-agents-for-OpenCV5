[作例一覧](../../README.ja.md) · [English](README.md)

# 文字の輪郭とバーコードの位置

![文字の輪郭とバーコードの位置](../../docs/images/hero-label.jpg)

## 依頼例

> バーの下の数字を含めて文字の輪郭を二値画像で出し、バーがあれば1つの枠で囲んでください。

順に、1枠、傾いた1枠、枠なしです。青はバーの位置、橙は文字の輪郭です。バーは合成した模様で、規格への適合は未確認です。復号は行いません。

OpenCV の呼び出し 8 回と独自 Python 関数 3 個。入力は AI で生成した画像です。

[![文字の輪郭とバーコードの位置](../../docs/images/bars.ja.jpg)](../../docs/images/bars.ja.jpg)

## 入力画像

[label01.png](images/label01.png) · [label02.png](images/label02.png) · [label03.png](images/label03.png)

[計画](plan.json) · [フロー](flow.json)
