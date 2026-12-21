#!/bin/sh
cd "$(dirname "$0")"
HERE="$(pwd)"
say() {
  case "${LC_ALL:-${LANG:-}}" in
    ja*) echo "$1" ;;
    *) echo "$2" ;;
  esac
}
if [ ! -f "$HERE/flow_app/pyproject.toml" ]; then
  say "アプリのフォルダで sh start.sh を実行してください。" \
    "Run sh start.sh in the application folder."
  exit 1
fi
export UV_INSTALL_DIR="$HERE/uv" UV_NO_MODIFY_PATH=1 UV_DISABLE_UPDATE=1 \
  UV_PYTHON_INSTALL_DIR="$HERE/python" UV_CACHE_DIR="$HERE/uv-cache" UV_MANAGED_PYTHON=1 \
  UV_PYTHON_DOWNLOADS=automatic \
  UV_SYSTEM_CERTS=1
failed() {
  say "起きませんでした。上の表示を、このアプリの作者に送ってください。" \
    "The app did not start. Please send the lines above to this app's author."
  exit 1
}
FIRST=
if [ ! -x "$HERE/uv/uv" ]; then
  FIRST=1
  say "初めての起動: uv と Python とライブラリをこのフォルダに入れます。数分かかります。" \
    "First start: installing uv, Python and the libraries into this folder. This takes a few minutes."
  say "1/3 uv を入れています…" "1/3 Installing uv…"
  curl -LsSf https://astral.sh/uv/0.13.6/install.sh | sh >"$HERE/uv-install.log" 2>&1 ||
    { cat "$HERE/uv-install.log"; failed; }
fi
[ -n "$FIRST" ] && say "2/3 Python を入れています…" "2/3 Installing Python…"
"$HERE/uv/uv" --quiet --directory flow_app python install --no-bin || failed
[ -n "$FIRST" ] && say "3/3 ライブラリを入れています…" "3/3 Installing the libraries…"
"$HERE/uv/uv" --quiet sync --project flow_app --locked --no-dev || failed
say "アプリを起こしています。小さな「llm-agents-for-OpenCV5」の窓とブラウザが開きます。その窓を閉じると、アプリが終了します。" \
  "Starting the app. A small \"llm-agents-for-OpenCV5\" window and your browser will open. Closing that window quits the app."
exec "$HERE/flow_app/.venv/bin/python" -m agent_app.launch
