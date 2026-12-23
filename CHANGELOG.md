# Changelog

[日本語](CHANGELOG.ja.md) · [English README](README.md)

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
