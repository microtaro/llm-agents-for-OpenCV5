import json
from functools import cache

from fastapi import Request

from .config import APP

DICTIONARY = APP / "ui/src/i18n"

WORDS = (

    ("データセット", "dataset", None, None),
    (
        "計画書",
        "plan",
        (
            "what 計画 makes: what the flow is to find or measure in the images (its outputs)"
            " and how its results are judged; one saved is 第n版 / version n (今の計画書 / the"
            " plan now is the latest one), the one being written is 下書き / draft; say which"
            ""
        ),
        "実施案",
    ),

    (
        "フロー",
        "flow",
        (
            "the entire image processing pipeline from inputs to outputs, including its logic"
            " sections, functions, arguments and connections. The one being written is the"
            " draft (下書き). A saved version is フローの第n版 / flow version n"
        ),
        None,
    ),
    (
        "ロジック",
        "logic",
        (
            "a group of function calls with one purpose. Several goals can use the same"
            " group or part of it. Display groups can differ from saved sections"
        ),
        "見出し, 大枠 or 枠 for them",
    ),
    (
        "関数",
        "function",
        "one step in a logic section, either a table call or the steward's code",
        "段",
    ),
    (
        "処理前後",
        "Before & after",
        "compare inputs and outputs of a selected step in detail and switch between them",
        None,
    ),
    (
        "フローチャート",
        "Flowchart",
        "follow a goal through the diagram and select a box to see its method and example",
        None,
    ),
    (
        "全関数",
        "All functions",
        "the view of the same flow with every section expanded to show functions and connections",
        None,
    ),
    (
        "接続図",
        "Links",
        "a folded diagram available for incomplete flows and older links",
        None,
    ),
    (
        "決定",
        "decision",
        (
            "a press that changes the data; one a worker made ready waits for the person"
            " as 決定待ち / waiting decision"
        ),
        "提案",
    ),
    ("実行する", "run", "the flow run on images; each run is kept as a 記録", None),
    ("結果", "result", "what the flow made of one image, or a person's drawing", None),
    (
        "期待する結果",
        "expected result",
        "what an image should give: a person's drawing, or a flow's result a person checked",
        None,
    ),
    ("記録", "record", "one run of the flow on images, or a person's fix", "依頼"),
    (
        "参照",
        "reference",
        (
            "a result chosen as the plan's example of the output wanted, or a person's own"
            " sample drawn on an image in the loupe with 見本を描く / Draw a sample"
        ),
        "参考例",
    ),
    (
        "合格の基準",
        "pass rules",
        (
            "the plan's rules a flow's results are judged by, each with its number"
            " measured on the samples; they are never put in the flow"
        ),
        None,
    ),
    ("頼む", "ask", "only a person asking a worker", None),
    ("伝える", "pass on", "a request handed to a worker", "回す"),
    ("あなたの番", "your turn", "what waits for the person", None),
    (
        "困りごと",
        "trouble",
        "what failed or went out of date, for the person to see; one is 'a problem'",
        "a trouble",
    ),
)

SAYING = (
    "A number of things you say there are to choose from is the number of your options; when"
    " they do not all fit, say the rest are on the right. A cost you compare or estimate names"
    " its model. What the server refused, say as it said it (a folder not found is not found),"
    ' never as a maybe. In English, a name goes in quotes (#12 "Animals"), never 「」.'
)

LANGUAGE = (
    "in English whenever context.language is English, even if the request or history is in"
    " Japanese. Otherwise use the language of the request, falling back to context.language"
    " for ambiguous input such as a number. An explicit request for a particular language"
    " takes precedence. In all instructions and tools, the person's language means this"
    " output language. Use it for replies, plans, new output names, section titles, reports,"
    " questions and record references (in English: Record 3, Version 2, Draft 4). Translate"
    " technical explanations into it. Keep existing identifiers, user names, quoted input"
    " and detected text verbatim"
)

TIMES = (
    "Times you read end in Z (UTC): say them in the person's time, as context.now (their time"
    " now, with its offset from UTC) shows, as 10/29 18:20, with no zone named."
)
WORKERS = (
    "The workers: 受付 / Guide (reception, the library's) and 担当 / Steward"
    " (steward, a dataset's); a worker is called by its name alone, no 係. A dataset's screens,"
    " chosen across the top: 計画 / Plan (instruction), フロー / Flow, 報告 / Report (one assessment and parameters),"
    " 経緯 / History (plan changes, reports and decisions over time) and"
    " ギャラリー / Gallery (production; one image of it opens large, the loupe / ルーペ); the"
    " library's: 取り込む / Take in, 削除する / Delete and 書き出す / Write out; no numbers, never"
    " 実施 or Apply."
)

def words():
    """How to name things, as one sentence of a prompt."""
    said = []
    for word, english, means, never in WORDS:
        notes = "; ".join(n for n in (means, f"never {never}" if never else None) if n)
        said.append(f"{word} / {english}" + (f" ({notes})" if notes else ""))
    return f"Use the screen's words: {', '.join(said)}. {WORKERS} {pointing_help()} {TIMES} {SAYING}"

LANGUAGES = {"ja": "Japanese", "en": "English"}

def language_of(request: Request):
    """The language of the person's screen: the first tag of the Accept-Language it sends (the
    language chosen on it), when the screen has it."""
    first = (request.headers.get("accept-language") or "").split(",")[0]
    code = first.split(";")[0].split("-")[0].strip().lower()
    return code if code in LANGUAGES else None

@cache
def dictionary():
    """The screen's words by key, in each of its languages."""
    return {
        lang: json.loads((DICTIONARY / f"{lang}.json").read_text(encoding="utf-8"))
        for lang in ("ja", "en")
    }

@cache
def operation_words():
    """Exact display terms for the call table. Source rows keep their original semantics."""
    return json.loads(
        (DICTIONARY / "exampleOperations.en.json").read_text(encoding="utf-8")
    )

def screen(key):
    """A key's words on the screen, in each language."""
    return {lang: words.get(key) for lang, words in dictionary().items()}

def pointing_help():
    """Explain the actual entry points and distinguish a message from a plan sample."""

    def label(key):
        text = screen(key)
        return f"{text['ja']} / {text['en']}"

    return (
        f"Start selections in {label('pin.attach')} above the chat input. In a narrow"
        " chat, expand it first. In the gallery open one picture in the loupe."
        f" Use {label('pin.image')} for the displayed image, or, where offered,"
        f" {label('pin.inputArea')} or {label('pin.outButton')} for separate coordinates."
        " For a list of output pictures first open one. Drag to draw the first box,"
        f" use {label('edit.select')} to drag it or resize at a corner,"
        f" {label('edit.addBox')} for another, Delete to remove, Ctrl+Z to undo."
        f" {label('pin.backToChat')} returns to writing, the boxes go with the next message."
        f" In the same attachment row use {label('pin.process')} in a flow diagram,"
        f" {label('cells.pickSignal')} for a saved graph or {label('cells.pickGrid')}"
        " for a saved matrix when available."
        f" {label('sample.draw.toggle.on')} above the image edits the plan sample separately."
        " Finish sample editing before pointing in chat."
        " Only pointed or output_boxes in the message are the person's own regions."
    )
