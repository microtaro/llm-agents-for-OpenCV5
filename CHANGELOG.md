# Changelog

[日本語](CHANGELOG.ja.md) · [English README](README.md)

## 0.1.5 (2026-12-24)

- Fixed a blank window on Windows when the system identifies JavaScript files as plain text. The app now serves its interface with the correct file types. No Windows settings need to change.
- The browser tab, launcher and Windows shortcut now use the CV5 logo from the project page.
- The installation guide now uses Git for both installation and updates. Python and result exports still use ZIP files.

## 0.1.4 (2026-12-24)

- In long conversations, a pending question stays reachable from the waiting list. Deciding one of several proposals keeps the other numbers in place even after more decisions are made elsewhere.
- Older questions in the same conversation no longer offer a second set of numbered answers. If the conversation or its proposals fail to load, retry before answering. Deleting a conversation with an unanswered question now shows a warning.
- Opening a comparison from chat now takes you back to the screen you came from. If you change screens while waiting for a reply, you stay on the screen you chose, including after a numbered answer.
- Chat shows the names of the selected steps. Reports and history use the same assessment colors. Trial previews and results use consistent labels for the values before and after a trial.

## 0.1.3 (2026-12-24)

- A number in chat now answers the most recent pending question or proposal in that conversation. A question on the same line takes priority.
- For one proposal, enter 1 to apply it or 2 to decline. For multiple proposals, choose one by number, apply all or decline all. Numbers stay fixed after you decide one item. Group actions only affect pending items. Numbers and buttons use the same edited values and deletion confirmations.
- Fixed an error running custom Python functions on Windows that prevented all three bundled examples from loading on first start. An update retries the import on Windows if no dataset has ever been created.
- If a conversation fails to load, chat pauses sending and offers a retry. Questions in deleted chats no longer count as pending. Each conversation keeps its own draft.
- Fixed a header that covered the region controls. Marked regions and correction instructions survive tab changes. Arrow keys no longer switch images while regions are marked.
- History lets you review plan changes, reports and decisions, including declined proposals. Chat records the flow version you choose. If you navigate away while waiting for an answer, the app keeps your new view open.
- Chat links with image coordinates highlight the region. The flow view distinguishes saved stages from stages grouped by AI for an explanation.

## 0.1.2 (2026-12-23)

- Choose Claude Opus 5.6 or Claude Sonnet 5.6 and a reasoning effort under **Settings → Chat model**. The next message in each chat uses the saved choice. Opus 5.5 remains the default.
- Both models require [Claude Code 2.1.354 or later](https://code.claude.com/docs/en/model-config). Settings shows an update notice if it detects an older version.
- Cost estimates use [Anthropic's standard API rates](https://platform.claude.com/docs/en/about-claude/pricing) for input, output, cache reads and 5-minute or 1-hour cache writes. Previous records keep their original rates.

## 0.1.1 (2026-12-23)

- Open the [nine inspection examples](https://microtaro.github.io/llm-agents-for-OpenCV5/cv-cases.html), [tray inspection](https://microtaro.github.io/llm-agents-for-OpenCV5/cv-tray-inspection.html), guide and report directly from the top of the README. There is no need to save HTML files.
- Click either animation in the README to pause or rewind the [walkthrough](https://microtaro.github.io/llm-agents-for-OpenCV5/#movie) or [sample video](https://microtaro.github.io/llm-agents-for-OpenCV5/guide.html#demo). Both players now have a **Back to start** button alongside the five-second controls.
- Settings and package metadata now use OpenCV5's own version number. The saved data format is unchanged.

## 0.1.0 (initial preview baseline)

We count the first preview, published on 2026-12-21, as 0.1.0. Its original package metadata still showed 0.7.6.0, inherited from the Annotation project.

- Explore three sample flows for measurement, label processing and tray inspection.
- Inspect a stage on different images, try a parameter and export a flow as Python.
- View the walkthrough in English or Japanese.
- Added the CV5 logo and a video of an agent building a flow. See the report page for test conditions and the reasons for the selected threshold.
- Follow a real request through the app, review threshold trials and export Python. Added playback controls, English and Japanese guides, and Japanese case studies.
