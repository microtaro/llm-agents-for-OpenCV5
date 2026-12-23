# 変更履歴

[English](CHANGELOG.md) · [日本語の README](README.ja.md)

## 0.1.2（2026-12-23）

- 「設定」→「チャットのモデル」で Claude Opus 5.6 と Claude Sonnet 5.6 を選べます。推論の強さも選んで保存すると、各チャットの次のメッセージから反映されます。既定は Opus 5.5 のままです。
- 5.6 には [Claude Code 2.1.354 以降](https://code.claude.com/docs/en/model-config) が必要です。古いバージョンを検出した場合は更新を案内します。
- [Anthropic の標準 API 料金](https://platform.claude.com/docs/en/about-claude/pricing)に基づき、入力、出力、キャッシュ読み取り、5分・1時間のキャッシュ書き込みを分けて費用を見積もります。過去の記録は当時の料金表を使います。

## 0.1.1（2026-12-23）

- README の冒頭から[9事例の一覧](https://microtaro.github.io/llm-agents-for-OpenCV5/cv-cases.html)、[部品トレイの検査](https://microtaro.github.io/llm-agents-for-OpenCV5/cv-tray-inspection.html)、操作ガイド、計画と報告を直接開けます。HTML の保存は不要です。
- README の動画をクリックすると、[操作動画](https://microtaro.github.io/llm-agents-for-OpenCV5/ja.html#movie)と[同梱作例の動画](https://microtaro.github.io/llm-agents-for-OpenCV5/guide.ja.html#demo)を一時停止したり、5秒ずつ戻したりできます。どちらにも「最初に戻る」を追加しました。
- 設定画面と配布ファイルの版番号を OpenCV5 独自の番号にそろえました。保存形式の変更はありません。

## 0.1.0（初回プレビューの基準）

2026-12-21 に公開した初版を 0.1.0 として記録します。当時の配布ファイルには、コピー元の Annotation の番号 0.7.6.0 が残っていました。

- 金属部品の計測、ラベル処理、トレイの欠品検査の3作例を同梱しました。
- 工程ごとに画像を切り替え、引数を試して、フローを Python に書き出せます。
- 日本語と英語の操作動画を用意しました。
- CV5 ロゴと、AI がフローを組む様子を追う動画を追加しました。報告ページで実験の条件と選定理由を確認できます。
- 実際の依頼、工程、しきい値の比較、Python 出力を日英の画面と字幕で説明しました。動画を一時停止して見返せます。日本語の現場事例集を追加しました。
