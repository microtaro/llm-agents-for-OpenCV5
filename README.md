**English**　｜　[日本語の説明と操作動画](README.ja.md)

<p align="center"><img src="docs/media/cv5.png" width="64" height="64" alt="CV5"></p>

<h1 align="center">LLM Agents for OpenCV 5</h1>

**“Find the white plates and give me their angles from left to right.”** Give the agent images and a request. It builds an OpenCV flow. Inspect each stage, try different values and export the flow as Python for the next batch.

[Overview and video](https://microtaro.github.io/llm-agents-for-OpenCV5/) · [User guide](https://microtaro.github.io/llm-agents-for-OpenCV5/guide.html) · [Plan and report](https://microtaro.github.io/llm-agents-for-OpenCV5/report.html)

**Case studies in Japanese**　[9 inspection examples](https://microtaro.github.io/llm-agents-for-OpenCV5/cv-cases.html) · [Missing parts and scratches in a tray](https://microtaro.github.io/llm-agents-for-OpenCV5/cv-tray-inspection.html)

**Development preview v0.1.5** · [Changelog](CHANGELOG.md)　The layout and controls may change as development continues. Your version may look different from the recordings.

**Claude Opus 5.6 and Sonnet 5.6** · [Choose a chat model](https://microtaro.github.io/llm-agents-for-OpenCV5/guide.html#chat-model)

## Video

[**Watch the video (1 min 47 s)**](https://microtaro.github.io/llm-agents-for-OpenCV5/#movie)　Click the animation to pause, go back five seconds or return to the start in the video player.

[![The full 1 min 47 s walkthrough in English, from a chat request to a flow, custom Python, threshold comparisons and export](docs/flow.en.gif)](https://microtaro.github.io/llm-agents-for-OpenCV5/#movie)

[Download the English video (MP4, 1 min 47 s)](docs/flow.en.mp4?raw=true) · [日本語版を見る](README.ja.md#操作動画)

> Find the white plates in eight images, including the dim ones. Return the count, rotated boxes and long-edge angles in each image, from left to right. Ignore holes and small printed text.

| Time | What to watch |
|---|---|
| 0:04 | Compare the request with the eight original images, then follow the plan and the flow the agent built. |
| 0:19 | Follow the branches for angles and the annotated image in the flowchart. |
| 0:40 | See what goes into the custom Python function and where the three angles come from. |
| 0:58 | Change the threshold from 130 to 80 and 170. Open the agent’s recorded trials. |
| 1:31 | Review all eight images in Gallery and export the flow, including the custom function. |

Claude Opus 5.5 built this flow. The video shows the saved run in the English app. The shot at 0:10 was captured while the agent was building the flow, so the navigation in that shot looks different. We shortened waits and added captions and click indicators. There is no audio.

**Recommended model**　Astra 6.3. For alternatives, choose Claude Opus or higher. Choose `xhigh` reasoning effort or higher when available.

[Video](#video) · [How the flow is built](#how-the-flow-is-built) · [Threshold experiment](#threshold-experiment) · [Custom Python and export](#custom-python-and-export) · [Plan and report](#plan-and-report) · [Install and run](#install-and-run) · [Bundled examples](#bundled-examples) · [Japanese case studies](#japanese-case-studies)

The app runs on Windows and Linux desktops in English and Japanese. Try the three bundled examples without setting up AI. New requests require Codex CLI or Claude Code on the same computer. The images are synthetic.

| Measure a part | Extract text edges | Find missing nuts |
|:---:|:---:|:---:|
| [![A yellow line joins the round holes and ignores the slot](docs/images/hero-part.jpg)](samples/link-plate/README.md) | [![One blue box around the bars, orange outlines around the characters](docs/images/hero-label.jpg)](samples/shipping-label/README.md) | [![Two empty pockets in the third column](docs/images/hero-tray.jpg)](samples/nut-tray/README.md) |
| Distance and angle | Letter contours and bar location | Count, row and column |

## How the flow is built

### 1. Define the measurement

“Measure the angle” leaves several choices open. Which edge matters? Which direction is positive? What order should the values follow? We asked for the **long edge, clockwise from horizontal, in the range −90° inclusive to 90° exclusive**. You can add constraints in chat after importing the images.

![The measurement request in chat on the left and the eight original images in Gallery on the right](docs/images/run-request.jpg)

Compare the last two images in the top row. Image 3 has no plates. Image 4 has three, including two dim ones. A useful threshold must leave image 3 empty and keep all three plates in image 4.

The Guide handles imports and other library tasks. Once you open a dataset, talk to its Steward. To refer to a particular region, use **Mark boxes** in chat. Say what a box means, for example, “Ignore this hole” or “Keep these digits.” This helps distinguish a region to exclude from a feature the flow should preserve.

### 2. Build an executable flow

Here the agent looked up operations, ran them on the images and saved the functions and arguments in the flow. Open **All functions** to see that the original image feeds both the grayscale conversion and the drawing step. The drawing step needs the original colors.

![The actual session while the agent was working, with grayscale, threshold, contours and the Python function](docs/images/run-creating.jpg)

A flow is a sequence of operations with explicit inputs and outputs. The agent helps build or revise it. Once those operations and values are fixed, OpenCV and the Python code in the flow do the pixel calculations for each image.

### 3. Start from the output you need

Open **Flow → Flowchart**. This run has four outputs. You can select angles, a count, an annotated image or rotated boxes. A list of angles alone cannot tell you which objects were measured. Choose the annotated image and trace the boxes back to their source.

![Choosing the annotated image reveals the path and a preview of the result](docs/images/run-goal.jpg)

| Question | Where to look | What to do |
|---|---|---|
| Where did this result come from? | Flowchart | Select the output and follow the highlighted stages. |
| Where did a plate disappear? | Before & after | Keep the same image selected and step through the inputs and outputs. |
| Which function should I change? | Stage functions or All functions | Check the arguments and see which branches supply the inputs. |

### 4. From contours to rotated boxes

**Stage 01** converts the image to grayscale with `cvtColor`. Then `threshold` turns pixels brighter than 130 white. **Stage 02** uses `findContours` to trace only the outside of each region. That keeps the holes from being counted as plates.

| Stage 01 · Did both dim plates survive? | Stage 02 · Do we have three outer contours? |
|:---:|:---:|
| ![Three white regions after thresholding](docs/images/run-mask.jpg) | ![The three outer contours in cyan](docs/images/run-edge.jpg) |

Stage 03 fits a red box to each of the three contours in image 4. It labels each plate with its number and angle, from left to right.

![Compare the input outlines on the left with the fitted boxes on the right](docs/images/run-boxes.jpg)

The angles in the fourth image are **64.00°, 12.99° and −51.01°** from left to right. On a nearly square part the longest side can change after a small variation. If orientation matters for such a part, consider defining it by a notch or a printed mark.

## Threshold experiment

How much room is there around 130? Open the first stage in **Before & after**, then choose **Try a value → threshold → thresh**. The original result stays on the left. The right side shows the trial.

| Lower the threshold to 80 | Raise it to 170 |
|:---:|:---:|
| ![At 80 the right edge of the background turns white](docs/images/run-low.jpg) | ![At 170 the left and middle plates disappear](docs/images/run-high.jpg) |
| The background adds an extra box. | Only the brightest plate survives. |

Open **Report → Parameters** to see the candidates the agent tested and where the output changed. In the fourth image, the three settings below give **four, three and one** boxes.

![The actual parameter evidence screen comparing the outputs at 80, 130 and 170](docs/images/run-whole.jpg)

The agent tested 80, 100, 115, 130, 150, 170 and 185. Four settings produced identical final outputs on all eight images. The agent chose 130 inside that group of 100, 115, 130 and 150. Values between those four points and different lighting conditions still need testing.

- **Allowed values** describe the function’s input constraints. A valid argument can still cause missed detections.
- **Tested values** come from this experiment. Some arguments have no recorded trials.
- **Trial values** are your current changes. Choose **Restore all saved values** to undo a trial. With **Compare all**, check the number of images before running the comparison on the rest of the dataset.

### Check all eight images in Gallery

Select the annotated output in Gallery. The empty third image has no boxes. In image 4 all three plates have boxes, including the two dim ones.

![The eight annotated images in Gallery, with an empty third image](docs/images/run-gallery.jpg)

## Custom Python and export

**Stage 03** calls `steps/plates.py:run`, a Python function the agent added for this task. It takes the image and contours, drops contours with an area below 1,500, and calls OpenCV’s `minAreaRect`. It measures the longest side of each rotated rectangle, sorts by the horizontal coordinate of its center, and returns the boxes, angles, count and annotated image.

![The Stage functions view shows how the original image and contours feed the custom Python function](docs/images/run-custom.jpg)

### Python export

Open the version of the flow you need and select **Export Python**. Extract the ZIP and review the custom functions and any fixed inputs. Use a fresh Python 3.12 or later environment. The README inside the ZIP lists the output names and commands.

```sh
python -m pip install -r requirements.txt
python pipeline.py input.png -o result
```

Replace `input.png` with your file. The command writes `results.json`, array files and PNG previews where supported. To call the flow from an existing Python program, import its entry point.

```python
from pipeline import run_named

outputs = run_named("input.png")
for name, value in outputs.items():
    print(name, type(value).__name__)
```

`run_named` returns the display names used in the export. Call `run` for the original keys. Use OpenCV’s BGR channel order for color arrays. The exported flow runs without the app or an AI connection.

### Verify the export against a saved run

Save the CSV and files ZIP from the same run as `results.zip`. Put the original inputs directly in the `images` directory. Run the following from the extracted Python package.

```sh
python verify.py results.zip images
```

The plate measurement video reproduced 32 outputs. The three bundled examples reproduced another 31. This checks reproducibility. Assess inspection accuracy separately with reference data and images that were held out of tuning.

## Plan and report

We asked for the long-edge angles of all plates, including the dim ones, in order from left to right. We specified how to measure the angles but gave no error tolerance.

| Plan · Target error of about 1° | Report · Record 2 · All eight images processed |
|:---|:---|
| [![Plan showing the request, the angle target set by the agent, assumptions and requested outputs](docs/images/run-plan.jpg)](docs/images/run-plan.jpg) | [![Report showing verification status and two plates with rotated boxes and angles in image 6](docs/images/run-report.jpg)](docs/images/run-report.jpg) |
| The agent set this target and prioritized finding the dim plates. It assumed each plate was brighter than the background and separate from its neighbors. | “Met in AI assessment” reflects the agent’s visual check of each output. It had no reference angles to compare against, so the report says “Verification incomplete.” |

**A separate check while preparing the video** We compared the saved angles with the angles used to generate the images. The largest difference across 12 plates was 0.04°. These were the same eight images used for tuning. Accuracy on new images or a real setup remains untested.

## Install and run

### 1. Get the app

Install Git and open a terminal in a folder you can write to. Run these commands to clone the repository and enter the app folder.

```sh
git clone https://github.com/microtaro/llm-agents-for-OpenCV5.git
cd llm-agents-for-OpenCV5
```

The interface is prebuilt. Connect to the internet for the first launch. The launcher installs uv, Python and the required libraries inside the application folder. Initial setup can take a few minutes.

| Platform | Start and stop |
|---|---|
| Windows | Double-click `start.cmd`. If a shortcut is created, you can use it next time. Close the application window to quit. |
| Linux desktop | Run `sh start.sh` in that directory. A browser and a small launcher window open. Choose **Quit** in the launcher to stop the app. |

### 2. Open an example

In Library, choose **Open flow** on the link plate dataset. Explore the plan, the connected functions, the inputs and the results without an AI account. Use **Settings → Language** in the upper right to switch languages immediately. Each browser remembers its setting. Existing prompts and saved replies remain in their original language.

![Library shows the three datasets for plate measurement, labels and nuts](docs/images/library.en.jpg)

### 3. Ask for a new flow

Install either [Codex CLI](https://developers.openai.com/codex/cli/) or [Claude Code](https://code.claude.com/docs/en/quickstart) on the same computer. Open a new terminal and run `codex` or `claude` to sign in and confirm the CLI works. Choose an available model in the app settings. The provider’s usage limits and charges depend on your account and configuration.

With [Claude Code 2.1.354 or later](https://code.claude.com/docs/en/model-config), open **Settings → Chat model**, choose **Claude Opus 5.6** or **Claude Sonnet 5.6**, select a reasoning effort and save. The next message in each chat uses this choice. The default is Claude Opus 5.5.

At [standard API rates](https://platform.claude.com/docs/en/about-claude/pricing), one million tokens cost $4 for input or $20 for output with Opus 5.6, and $2 for input or $10 for output with Sonnet 5.6. Cache reads and writes have separate rates. These estimates can differ from your bill depending on your plan and usage.

For new flows, we recommend **Astra 6.3** (`gpt-6.3-astra`). If you use another model, aim for **Claude Opus or higher**. Choose **`xhigh` reasoning effort or higher** when available.

1. Choose **Import images** in Library. Select files or a folder. Check the selection because the folder import includes subfolders.
2. Tell the Steward what to return, keep and exclude. For example, “Trace the letters on the label. Draw one box around the bars. Keep the digits below them outside the box.”
3. Review the targets and outputs in Plan. If the agent asks for clarification, point to the distinguishing feature in an image. Check how many images will be processed.
4. Open a failure and describe what changed. “The second box includes text. Fix that and preserve the first result” specifies both the problem and the behavior to keep.

## Bundled examples

These three tasks use eight other images. They are separate from the white plates in the first video. Each link leads to the inputs, plan and saved flow. Expect to recheck settings when lighting or scale changes.

[**Watch the three examples with playback controls (1 min)**](https://microtaro.github.io/llm-agents-for-OpenCV5/guide.html#demo) · [Download MP4](docs/demo.en.mp4?raw=true)

[![Excerpts from the English interface showing stages, threshold trials and measurements](docs/demo.en.gif)](https://microtaro.github.io/llm-agents-for-OpenCV5/guide.html#demo)

### Measure the link plate

Open the [two link plate images and flow](samples/link-plate/README.md). Ignore the slot in the center. The round holes are 1,060.36 px apart in the first image and 852.70 px apart in the second. Different scales prevent a direct comparison of physical dimensions.

1. Switch between the profile edges and the pitch in **Flowchart** to see which stages they share and where they branch.
2. Choose `part02.png` in **Before & after**. Open **Try a value** in stage 01 and select `thresh` in the `threshold` function.
3. Change 85 to 125. The left hole connects to the background. The flow needs two enclosed round holes, so the distance is unavailable. Return to 85 and check the shape again.

| From edges to measurements | A threshold change on the second image |
|:---:|:---:|
| ![Link plate flowchart](docs/images/chart.en.jpg) | ![85 on the left, 125 on the right. The left hole opens into the background](docs/images/high.en.jpg) |

<details>
<summary>Open the link plate report</summary>

The report separates execution from quality assessment. The bundled example below completed processing and still shows quality as unassessed. If an output looks wrong, select the image or stage and ask the Steward about it.

![The report for the link plate example shows coverage and assessment status](docs/images/report.en.jpg)

</details>

### Separate the bars from letter contours

The [three label images and flow](samples/shipping-label/README.md) keep orange contours around the characters. Only the group of bars receives a blue box. The first box is horizontal, the second follows the tilt, and the third label has none. Character recognition and barcode decoding are outside this example.

![The digits below the bars stay outside the blue box](docs/images/bars.en.jpg)

### Locate missing nuts

The [three nut tray images and flow](samples/nut-tray/README.md) use a blue tray with four columns and three rows. Count rows and columns from one at the top left. The first tray has 10 nuts, with empty pockets in rows 1 and 3 of column 3. The second has 12. The third has 11, with row 2, column 1 empty. Detection uses metal reflections, so recheck the result if the finish or lighting changes.

![The tray with the top and bottom pockets of column three empty](docs/images/missing.en.jpg)

## Japanese case studies

**CV Pages** lets you explore inspection tasks in your browser. No download or installation is required.

- [Browse 9 inspection examples](https://microtaro.github.io/llm-agents-for-OpenCV5/cv-cases.html) covering color sorting, missing items, label placement, dimensions and angles.
- [Explore the app with annotated screenshots](https://microtaro.github.io/llm-agents-for-OpenCV5/cv-cases.html#app) of the chat, flowchart and function connections.
- [Inspect a tray for missing parts and scratches](https://microtaro.github.io/llm-agents-for-OpenCV5/cv-tray-inspection.html) to see why the flow checks for empty pockets first and what it misses when the lighting changes.

The case studies use synthetic images. Marks on the example photos explain the measurements. Actual screenshots are identified separately. The prompts include example requests. Some menu positions have changed since these screens were captured.

## Data handling and limits

- The application stores images, conversations, flows and run records under `flow_app/`. Quit the app before copying the database, image files and runs together for a backup.
- AI requests may send instructions, images, code and results to the provider you selected. Start with images you can share.
- Custom functions are executable Python. Check code and references before running a flow or ZIP from another person. Fixed images or other reference material may be included.
- Before deploying a flow, test variations in lighting, scale, background, pose and parts. Decide how your system should handle a missing measurement.

## Troubleshooting

| Symptom | Check |
|---|---|
| The window does not open | Read the launcher output and `flow_app/server.log`. The app looks for an available loopback port starting at 3900. See `flow_app/server.port` for the actual number. |
| Examples open, but chat does not reply | Open the CLI in a terminal as the same user. Check that you can sign in and use the selected model. |
| One image works and another fails | Open **Before & after** on the failure. Find the earliest stage where the target disappears. Restore the saved value and compare both images. |
| I need to update | Close the app and back up your data. Run `git pull --ff-only` in the cloned folder, then run the start script again. |

## Development and feedback

The interface is under `flow_app/ui/`. Execution and export live in `flow_app/opencv_flow/`. Chat and data management are under `flow_app/agent_app/`. To rebuild the interface, run `npm ci`, `npm run type-check` and `npm run build` from the repository root.

When reporting an issue, include your operating system, interface language, stage, argument, expected result and actual result. If you cannot share the original image or conversation, tell us whether the problem also occurs with a bundled example.

[Changelog](CHANGELOG.md) · [Data and code](SECURITY.md) · [Apache License 2.0](LICENSE) · [Notices](NOTICE) · [日本語](README.ja.md)
