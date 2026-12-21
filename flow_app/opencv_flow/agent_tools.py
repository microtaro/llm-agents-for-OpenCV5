from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import quote, urlencode

from agent_app.errors import Model
from pydantic import Field, model_validator

from .flow import goals, operations, section_checks, studies
from .flow import program_actions as programs
from .samples import SampleInput
from .table.routes import FindIn, PlanIn, SqlIn

@dataclass(frozen=True)
class Tool:
    description: str
    input: type
    kind: str

class OpencvReadIn(Model):
    type: Literal[
        "category",
        "axes",
        "call",
        "type",
        "parameter",
        "swap",
        "function",
        "value",
        "pending",
    ] = Field(
        description="Levels, short to long: category (no id: the official groups; id: a"
        " group's functions), axes (id cv2.X: the axes that split its calls), call (id a call"
        " id: its ports, the value kinds they take and its outputs), type (id a call id: each"
        " port's dtype contract), parameter (id a call id, name: one parameter's official"
        " description), swap (id a call id: calls to swap it with). function (all of a"
        " function at once: long), value (the words for value kinds; query)."
        " Use pending without id for counts by reason, or with id set to an exact reason"
        " or function name to explain why no runnable call exists in this release."
    )
    id: str | None = None
    name: str | None = None
    query: str | None = None
    limit: int = Field(50, ge=1, le=200)

    @model_validator(mode="after")
    def named(self):
        if self.type not in ("value", "category", "pending") and not self.id:
            raise ValueError(f"type={self.type} needs id")
        return self

class FlowReadIn(Model):
    dataset_id: str = Field(description="The dataset (bound to yours).")
    type: Literal[
        "guide",
        "flow",
        "versions",
        "lineage",
        "images",
        "run",
        "changes",
        "goals",
        "study",
        "report",
        "development",
        "differences",
        "similar",
        "notebook",
        "functions",
    ] = Field(
        description="guide (start here: how a flow is built here, its form), flow (your"
        " draft, else the person's, else the version in use: the flow.json and its"
        " check), versions (the versions and drafts), lineage (revision: how it came to"
        " be, by whom and why), images (the dataset's images: id, name, size), run"
        " (run_id, else the last run of your draft: each image's outputs, the step it"
        " failed at and why), changes (the path of changes of your draft, the oldest"
        " first: what each was for, what it changed, what it stood on, how every image"
        " changed, and the person's judgment of it; and the findings with their state)."
    )
    revision: int | None = Field(None, ge=1)
    run_id: str | None = None
    trial_id: str | None = Field(
        None,
        description="differences: the kept range trial id. Compare its saved outputs without rerunning.",
    )
    image_id: str | None = Field(
        None, description="differences: one image of the trial (default first)."
    )
    output: str | None = Field(None, description="differences: a named final output.")
    reference: float | None = Field(
        None,
        allow_inf_nan=False,
        description="differences: a tested value to compare with, in addition to the baseline and previous numeric neighbor.",
    )
    box: list[int] | None = Field(
        None,
        min_length=4,
        max_length=4,
        description="differences: optional [x,y,width,height], up to 208 x 208 output pixels. Returns each distinct crop once.",
    )
    query: str | None = Field(
        None,
        max_length=200,
        description="For functions: search the local library by purpose, name, input type or version hash. For notebook: words in task notes, questions, answers, and human follow-ups. For similar: #number to fetch a particular example, objective, output names or observed failure.",
    )

class FlowEditIn(Model):
    dataset_id: str
    op: Literal["outline", "section", "write", "swap", "args"] = Field(
        description="outline: the sections with what each takes and gives, and the results"
        " (sections, results; inputs: none for the dataset's image); section: one section's"
        " steps (at: its id, steps, files its code steps read), the others kept; write: the"
        " whole flow.json (flow); swap: a step's call for another (at, call); args: a step's"
        " arguments (at, args)."
    )
    reason: str = Field(
        min_length=1,
        max_length=2000,
        description="Why, in the person's language: kept with the write and read when the flow"
        " is reused (required).",
    )
    flow: dict[str, Any] | None = None
    at: str | None = Field(
        None,
        description="swap/args: a name the step makes (@6); section: the section's id.",
    )
    call: str | None = None
    args: dict[str, Any] = Field(default_factory=dict)
    sections: list[dict[str, Any]] | None = Field(
        None,
        max_length=50,
        description='outline: [{"id", "name", "does", "rules": [], "takes": [an input\'s'
        ' name or a ref an earlier section gives], "gives": {ref: {"info", "unit", "attrs",'
        ' "does", "role"?: "final" | "intermediate" | "condition" | "check" | "display"'
        ' (only if the plan and connections are ambiguous)}}, "uses": [purpose words], "assumes": [{"on": a ref it takes, "is":'
        ' "attribute=value"}], "expects": [{"on": a ref it gives, "measure", "min"?,'
        ' "max"?}], "keeps": [ids of the plan\'s conditions it keeps], "steps"?: [refs of the'
        " steps it holds, when the steps are written first]}], in the order they"
        " run.",
    )
    departs: list[dict[str, Any]] | None = Field(
        None,
        max_length=100,
        description='outline: the plan\'s conditions the flow does not keep: [{"from": the'
        ' condition\'s id, "instead": what the flow does in its place, "why"}].',
    )
    results: dict[str, str] | None = Field(
        None,
        description="outline: {name: a ref a section gives}; a label's name, or"
        " label[attribute=value] for the things of one kind the flow defines (each kind its"
        " own result).",
    )
    inputs: dict[str, Any] | None = None
    steps: list[dict[str, Any]] | None = Field(
        None, max_length=200, description="section: its steps, as in flow.json."
    )
    reuse: list[str] = Field(
        default_factory=list,
        max_length=50,
        description="Pinned version hashes from flow_read functions. Put each code with its inputs, args, outputs and does in steps, omit its files. The server embeds the exact pinned source.",
    )
    files: dict[str, str] | None = Field(
        None, description="section: {path: text} of the code its steps run."
    )
    because: list[str] = Field(
        default_factory=list,
        max_length=20,
        description="What this change is for (required, one at least): the ids of findings"
        " (finding_write: what you saw wrong), of the plan's conditions it is written for"
        " (c-..., as the outline's keeps name them) or goal (the plan's goal). The writes of"
        " one answer are one change: each write's are added to it.",
    )
    trial: dict[str, Any] | None = Field(
        None,
        description="What the change stood on: {\"id\": a trial's id (a flow_sweep's or"
        ' flow_compare\'s kept), "variant": the number of the value or way chosen (0 is the'
        " first), or none}.",
    )

    @model_validator(mode="after")
    def whole(self):
        if self.op == "write" and not self.flow:
            raise ValueError("write needs flow")
        if self.op == "outline" and not self.sections:
            raise ValueError("outline needs sections")
        if self.op == "section" and self.steps is None:
            raise ValueError("section needs steps")
        if self.op not in ("write", "outline") and not self.at:
            raise ValueError(f"{self.op} needs at")
        return self

class FlowRunIn(Model):
    dataset_id: str
    image_ids: list[str] | None = Field(
        None, max_length=10000, description="None: every image of the dataset."
    )

class FlowSweepIn(Model):
    dataset_id: str
    at: str = Field(
        description="Step output (@6), also inside a block, or input:name for a numeric constant used by one or more operations."
    )
    arg: str = Field(
        description="A number of its args (thresh, ...); a list of equal numbers moves"
        " together (ksize); one element of a list: lowerb.1. For a fixed input, use value (scalar) or value.0 etc. (vector). Each consumer sees that value. Respect the declared dtype and range."
    )
    values: list[float] = Field(
        min_length=1,
        max_length=15,
        description="The values to try; the one now is added. Each runs every image.",
    )
    image_ids: list[str] | None = Field(
        None, max_length=10000, description="None: every image of the dataset."
    )
    show: str | None = Field(
        None,
        description="A step's name (@6) or a result's: that value seen at each value on a few"
        " images, as one picture (rows: the values, at most 8; columns: the images; a list of"
        " shapes drawn on the image).",
    )
    show_images: list[str] | None = Field(
        None,
        max_length=6,
        description="The images of that picture (at most 6, among those run); none: the first"
        " six run.",
    )

class FlowSurveyNumber(Model):
    at: str = Field(
        description="Step output (@6) or a numeric fixed input (input:name)."
    )
    arg: str = Field(description="A number of its args, as flow_sweep takes it.")
    low: float | None = Field(
        None, description="The lowest value that means something."
    )
    high: float | None = Field(
        None, description="The highest value that means something."
    )
    why: str | None = Field(
        None, max_length=300, description="Why that range (what the number is of)."
    )

class FlowSurveyIn(Model):
    dataset_id: str
    image_ids: list[str] | None = Field(
        None,
        max_length=10000,
        description="The images the edges are shown on (the plan's sample images are"
        " added); none: every image of the dataset.",
    )
    numbers: list[FlowSurveyNumber] | None = Field(
        None,
        min_length=1,
        max_length=40,
        description="The numbers to look into, each with its range; none: every number of"
        " the steps' args that is an amount (not a choice such as borderType, not 0 or"
        " below), from 0 to four times the value now.",
    )
    seconds: int = Field(
        300,
        ge=10,
        le=1800,
        description="The time it may take; what it did not reach is told.",
    )

class FlowCompareIn(Model):
    dataset_id: str
    section: str = Field(description="The section's id.")
    variants: list[dict[str, Any]] = Field(
        min_length=1,
        max_length=4,
        description='Other ways of doing the section: [{"name": what it parts by, "steps":'
        ' [...] as op=section takes them, "files"?: {path: text}}]; each gives what the'
        " section gives. Your draft is not changed; the trial is kept.",
    )
    image_ids: list[str] | None = Field(
        None,
        max_length=6,
        description="The images (at most 6, of different kinds); none: the first six.",
    )
    show: str | None = Field(
        None, description="The ref seen; none: the first the section gives."
    )

class FindingWriteIn(Model):
    dataset_id: str
    image_id: str = Field(description="The image (its name or id).")
    section: str = Field(description="The section's id where it goes wrong.")
    step: str | None = Field(
        None, description="The step of that section (@6), when you can tell which."
    )
    box: list[float] | None = Field(
        None,
        min_length=4,
        max_length=4,
        description="Where: [x, y, w, h] in the image's pixels; none: the whole image.",
    )
    text: str = Field(
        min_length=1,
        max_length=1000,
        description="What is wrong there, in the person's language (what it should be).",
    )
    flow_run: str | None = Field(
        None,
        description="The run it was seen in (a flow_run's id or a trial variant's run); none:"
        " your draft's last run on the image.",
    )
    trial: str | None = Field(
        None,
        description="A range (flow_sweep's kept) it was seen in, with value: what that value"
        " does at the place; not with flow_run.",
    )
    value: float | None = Field(
        None, description="With trial: the value it was seen at."
    )

class FlowLookIn(Model):
    channel: int | None = Field(
        None,
        ge=0,
        le=3,
        description="One channel of a color image, zero-based in stored order. Use with saved_output or ref.",
    )
    dataset_id: str
    image_id: str
    saved_run: str | None = Field(
        None,
        max_length=100,
        description="Read an existing flow run without executing a draft. Supply saved_output as well.",
    )
    saved_output: str | None = Field(
        None,
        max_length=500,
        description="Exact output name of saved_run, including measurements, arrays or images.",
    )
    saved_plane: int | None = Field(
        None,
        ge=0,
        description="Zero-based matrix slice within a multidimensional numeric saved_output. Use looking_at.flow.plane or the preview slice index.",
    )
    saved_item: int = Field(
        0, ge=0, description="Zero-based item in a list of output images."
    )
    offset: int = Field(
        0,
        ge=0,
        description="Continue a numerical preview at its next_offset (zero based).",
    )
    saved_box: list[int] | None = Field(
        None,
        min_length=4,
        max_length=4,
        description="Optional crop [x,y,w,h] in the SAVED OUTPUT image's own pixels.",
    )

    @model_validator(mode="after")
    def saved_selection(self):
        if self.saved_plane is not None and (
            not self.saved_run
            or self.saved_item
            or self.saved_box
            or self.channel is not None
        ):
            raise ValueError("Use saved_plane with a saved array")
        if (
            self.saved_run or self.saved_output or self.saved_item or self.saved_box
        ) and (not self.saved_run or not self.saved_output or self.ref):
            raise ValueError("Use saved_run and saved_output together without ref")
        if self.channel is not None and (
            self.offset or not (self.ref or self.saved_run)
        ):
            raise ValueError("Use channel with a saved image or step ref")
        if self.offset and (self.saved_box or not (self.ref or self.saved_run)):
            raise ValueError("Use offset with a numerical result or ref")
        return self

    ref: str | None = Field(
        None,
        description="A step ref (@6) or result name: that value as numbers, geometry or picture;"
        " none: the image itself.",
    )

class SampleWriteIn(SampleInput):
    dataset_id: str = Field(description="The dataset (bound to yours).")

GUIDE = """How a flow is built here (this app's flows; the dataset's images are the inputs).
The person reads the flow by its sections (the outline); the steps inside are its body. Build
them in the order you choose: the outline first and its sections filled after, or the steps
first and the outline summed up after them. Either way the
outline and the steps say the same: when the flow is done, its body is done.

0. Read the plan first (read type=draft): what is wanted (goal, output_goals, applicable labels, examples the person
   said yes to), what is left out, the goal (what counts as done, which mistake is worse, how
   far to improve) and the references (the samples given as the answer, and why; none when the
   words are enough). Build to that goal; when references are given, the flow's results on those
   images are compared with them (look at both).
1. Look at the images (look type=dataset, then type=image) and say what is to be found.
2. The outline (flow_edit op=outline): the sections in the order they run, each a
   step of the logic in the person's words (name, does, rules: what its result must be), what
   it takes (the dataset's image "image", or a ref an earlier section gives) and what it gives
   ({ref: {"info", "unit", "attrs"}} in the table's value kinds, with "does" in words), and the
   results ({name: a ref a section gives}). Each section says also how it does it and how it
   is checked on each image:
   - uses: the purpose words of the tools it may use (opencv_sql: SELECT purpose, meaning,
     group_concat(DISTINCT function) FROM v_purpose GROUP BY purpose). A call of it whose
     outputs carry words, none of them in uses, is refused.
   - assumes: what must hold of a value it takes for its method to work, measured on each
     image: [{"on": a ref it takes, "is": one of {ASSUMPTIONS}}]. The table's conditions of its calls
     (applicability) are measured too, on the value given to that port.
   - expects: what its result must be, measured on each image: [{"on": a ref it gives,
     "measure": one of {MEASURES}, "min"?: n, "max"?: n}].
   - keeps: the plan's conditions the section keeps, by their ids. The write answers the
     plan's conditions (plan.conditions: id, where, words) and those not placed yet
     (plan.unplaced). Every condition is kept by a section, or is a departure: departs
     [{"from": its id, "instead": what the flow does in its place, "why"}].
     When a way that keeps a condition fails and you do something else, write the departure
     then. Never call what the flow does by the plan's words when it departs from them.
     A run on every image waits until every condition is placed.
   - kinds: an attribute the plan says the flow defines (defined_by "flow" in read
     type=draft) is told apart by the flow's processing, and its values are the names of what
     that processing yields. Give each
     value its own section (or a branch of one) whose steps, table calls with their arguments,
     take out the things of that kind (a mask or their boxes: the differences darker than the
     reference, the ones near a corner of the card), and name its result
     label[attribute=value] (欠陥[種類=角折れ]); one label may have several such results.
     Each section's does says the value's definition: what it keeps, by which call and which
     argument (for example, within 70 pixels of a corner). Make the kinds not
     overlap (what one keeps is taken away from the next with the table's calls), or say which
     wins. Never decide a kind in a step's own code: a value of such an attribute in a step's
     items is left out of the record. Tell the person each value's definition when you show
     the flow; they rename them or ask for another split.
   The check joins them (problems; unfilled: the sections with no steps yet). The person sees
   it folded on the right (フロー). The outline is not asked about before it is filled. A departure from the plan is: tell them what the flow
   does instead and why, and ask (a question); a run on every image waits for their answer.
   The outline and the steps say the same:
   - its shape: each section's steps read only what it takes and make what it gives; a part
     the flow splits into (a kind, a way it goes) is a value of its own, given to the section
     that uses it;
   - its numbers: a number a rule of the flow stands on (a threshold, an angle, a count) is an
     argument of a step, a table call's or a supplement step's (args), never a constant inside
     a supplement's code, so the person sees it and it can be tried as a range;
   - what it does: each section's does and rules say what its steps do now; when the steps
     change what a section does, write its does again in the same change, and when the
     person asks a section to do otherwise, change its steps too.
3. The steps: a section at a time with flow_edit op=section (at: its id, steps; files: the code
   its steps run), or the whole flow with op=write (steps and files) and the outline summed up
   after them with op=outline, each section naming the steps it holds (steps: their refs).
   A section's steps read only what it takes (or make themselves) and make what it gives,
   of that kind, with the tools it uses; the check says where not, at once (the sections not
   filled yet stand as what they say they give), and a run waits until every section is
   filled. Writing the outline again keeps a section's steps only while what it takes and
   gives stays. Its tools first: SELECT DISTINCT function, call, output, value_kind FROM
   v_purpose WHERE purpose IN (its uses). Find its calls in the table: opencv_plan from what
   it takes to what it gives (a flow of calls), opencv_find (does=what to do, have=[value kinds
   at hand], want=kind wanted), opencv_read (type=call for a call's ports and outputs),
   opencv_sql (one SELECT on the views). Code only for what no call does.
   A run on some images (image_ids) runs a flow with no outline yet; a run on every image
   (its record, shown to the person) asks for the outline with every step in a section.
4. Run it on every image with flow_run: each image succeeds (outputs) or fails (the step it
   failed at and why). A run on every image writes a record (記録) of the plan's results, shown
   in ギャラリー: a result named as a label of the plan is that label's objects (bbox: rects
   [x, y, w, h] as boundingRect gives them; polygon: contours as findContours gives them;
   image: {attribute: value}, or one value for a label of one attribute; items may be
   {"xywh" or "points": ..., "attributes": {...}}; a kind the flow defines comes from the
   result's name, label[attribute=value], never from items); the run's answer says the record
   (record: its number and each image's result) or why none was made (record_skipped). Read failures with flow_read type=run; look at one image through the
   flow with flow_look (ref: a step's value as a picture). The answer says each section's
   status over the images (sections: counts, the images of each status that went wrong, and
   one image's checks), and each image's sections that went wrong:
{STATUSES}
   Preserve a full first run. Its initial values are untested settings until compared.
   Respect requests for just a plan, an example, an inspection or a first run. Otherwise
   continue tuning in this turn when possible, preserving each complete iteration. Do not
   stop simply because the first run returned outputs. Keep enough time to report progress.
   For each adjustment:
     a. What is wrong: look at the last run (flow_read type=run, flow_look on the images that
        went wrong) and write each thing you saw wrong with finding_write: the run, the image,
        the section (and step) it comes from, where on the image (box, in the image's pixels)
        and what is wrong, in the person's language (for example, a spot outside the detected box).
        The person's words that something is wrong are written as findings too, on the images
        they name. A finding is what was seen, not what to do about it.
     b. What it stands on: a trial of what to change, kept: flow_sweep for one number (its
        answer's kept is the trial's id, each value a variant: 0 the first), flow_compare
        for one section's way (each way a variant: 0 is the way now).
     c. The change: flow_edit with because (the findings' ids it is for; the plan's
        conditions c-... or goal only when it is for what the plan wants and nothing was seen
        wrong yet), trial ({"id": the trial, "variant": the one chosen}) and reason (why that
        variant, by what the trial showed). One change: one number set, one section's way
        changed, or one fix of what failed; the writes it needs (a section and its numbers)
        are one change when they are for the same findings.
     d. Run it on every image (flow_run): the run ends the change, and the server keeps its
        before and after (the run of the flow it began from, and this run) as a trial.
     e. The screen links the before and after runs and shows all images. Read
        type=changes to give results_changed, by_output and representative images by
        name. A change in section checks alone is not a changed output. Summarize what
        was wrong, why this change, the effect, regressions and remaining uncertainties.
        Ask only for a decision that would change what to do. No routine question when
        finished. A disagreement can be a finding for the next change.
     Save each complete change before making another. Watch turn_time on tool results.
     In finish, check saved work instead of starting a new search. In report, give the
     current results now with resume_step for any unfinished work. A
     finding whose section has checks is settled when a change made for it ends with that
     section passing on its image; flow_read type=changes says each finding's state.
   - A run that fails on every image is no result to show: fix what failed (the steps' wiring)
     and run again in the same turn; show the first run that succeeds.
5. Read the first section that goes wrong on an image, not the end: no_input, the section
   before it; assumption, its method does not fit those images (another method: its uses, with
   the person); unmet, its arguments or steps; unchecked, nothing says whether it is right
   (give it expects). Change it inside a section (flow_edit: section, swap or args, with why).
   An image that runs through and a section that passes are not yet right: look at what it
   gives. Tell the person what it does, how many images succeeded and what you are not sure
   of; they look at it on the right (フロー). What the person said of the flow is theirs: change
   it only when they agree. Ask them when a section cannot be filled,
   when its methods and their main arguments are tried and its rules are still not met, when
   every section meets its rules but the result is wrong, or when failures gather on one kind
   of image: say which section, on which images, and what you tried.
6. For tunable tasks identify influential parameters. Use flow_read type=study for prior
   trials and any chosen values. First try a coarse set with flow_sweep and show the relevant
   named final output. Study parameters[].trials list the write, baseline and tested values.
   Reuse previous trials on the same draft, images, held settings and
   outputs via flow_read type=differences, trial_id. Recheck after upstream changes.
   First inspect the summary and contact sheet. identical_outputs groups exact matches
   of all saved outputs across the tested images. differences is for ONE image and ONE
   output. B is the initial setting in that trial; adjacent_pixels compares consecutive
   tested values in numeric order, not execution order. Use reference for an additional
   provisional best R. None of these establishes correctness. Do not assume an interval.
   In the detail sheet, 1.2 means region 1, group 2. +n means n other values gave that
   crop exactly. Read the groups and outside_pixels: this is a sample of changed areas.
   Use flow_read type=differences with image_id, output and optional box to inspect another
   area across ALL saved variants at once. Inspect one representative of an identical
   group; do not request every candidate or repeat unchanged crops. Inspect failures,
   boundaries and uncertain cases with flow_look saved_run, saved_output, saved_box as
   needed. flow_sweep returns variants with the measured value, variant number and saved_run.
   For each requested picture, inspect representative saved outputs of the FINAL run with
   flow_look saved_run and saved_output as well. Verification requires this evidence.
   For fine lines inspect matching crops at full size. Check requested outputs separately.
   Refine a bracket by halves only when the observed acceptance test behaves monotonically.
   Recheck both sides. If non-monotone, compare further values instead of assuming a range.
   flow_survey brackets reference matches only. Do not use it for unrelated quality criteria.
   Include all evaluated parameters together in flow_study with trial ids, criteria, supported
   tested values, reason and remaining issues. Give each choice a short concrete question
   in the user's language. Repeat the question for parameters investigating the same issue.
   Use concern for a specific unresolved defect or trade-off. For visual decisions include
   comparisons in the choice. Pick two or three tested values (including the chosen one)
   on one input and one saved output. Inspect the same crop for each distinct result.
   Split separate issues into separate regions even if they are close together. For each,
   give a tight box in output pixels with a little context, name the feature, state the
   desired appearance as a short goal and give one short caption per value in order.
   Repeat the goal exactly if met. Otherwise name the visible defect, not just a pixel
   count. Summarize which value meets which condition or what remains unresolved.
   Do not invent uninspected labels or infer quality from differences alone. For other
   results give the relevant measurements in reason. When extending a study read trials first,
   keep other settings fixed, and test the additional values against the same baseline.
   For looking_at.flow.study use study_preview_only to locate the original write, trials,
   image and output. Its boxes indicate evidence to check, not a crop for the algorithm.
   Keep changed conditions and different inputs separate. Do not adopt a value on a request
   for comparison alone. After applying choices and rerunning every
   image assess the final run against the ORIGINAL task via flow_study. Retain partial
   work with status hold if evidence, budget or needed inputs are missing. In report,
   summarize what was achieved and what remains, list requested outputs with an observation
   (met, issue or unchecked), and give one concrete next_check when needed. Include a
   representative saved image_id per check where helpful. Lead with the user's main
   question. For each check and any local region, set purpose to target (what the user
   wants achieved), observe (what they also want to see under these settings), or
   preserve (what must stay intact). An observation request does not add an acceptance
   condition. Use its own measured value or visible outcome, not a proxy such as the
   total number of white pixels. For a local visual problem on a final PNG, use regions
   to name just the decisive crops (up to four), primary request first. Give each one
   a short label and a concrete observation. For other outputs use their own units.
   Reuse the exact saved_box from flow_look on that run, image and output (no channel).
   Group important questions in report.investigations. Reference ordinary run_ids and/or
   trial_ids for each output. Include rejected alternatives and unresolved constraints.
   The server computes processing and change counts from records. Unchanged output alone
   cannot establish accuracy, the best parameter value or applicability to unseen inputs.
   For a correction to the explanation, read type=report with run_id, and submit another
   assessment of the same run if the plan, inputs, and code still match. Keep the previous
   evidence links. A changed requirement needs a new assessment against that plan.
   Use baseline_run_id only for an
   earlier ordinary run actually compared on identical inputs. An assessment
   never adopts a version. No parameters to adjust: explain why in no_tuning.
   Set the numbers so that one value of each works on every image. The flow meets new images
   with no one to set them: a value that works only on the images you looked at, or one value
   for one image and another for another, is no use, and nor is a step that helps only some
   images. A value the flow works out from each image itself (Otsu's threshold, an angle it
   measures) is fine; one number in two places (the same function early and late) is two
   numbers. A section at a time, in this order:
   a. Its main step first: the one that parts what is wanted from the rest (a threshold, the
      edges, the colors kept). Move its main number with flow_sweep and show: its ref (a
      picture of that value at each value on a few images of different kinds), and keep the
      values where most of what comes from the wanted objects shows and little else does. It
      need not be whole: what is left over is taken away, and what is missing is filled, by
      the steps after it.
   b. For each image, the values that are good. Fix first the number whose good values
      differ least between images, at the middle of what they share (a value at the edge is
      fragile); then move the others with it fixed; again, until each is set.
   c. When the images share no good value: does the good value go with something the flow can
      measure on the image (the background's brightness, the contrast)? Then let the flow do it,
      with one constant for every image: even the images out first (their brightness's
      spread made alike), or work the value out from each image (as Otsu's), or part at
      several values and join what they give. Never a value set by looking at an image when it
      comes: the flow inspects an image as it comes, with no one to set it; say which you mean when you propose it. If none of these
      does, the method is to change (tell the person which section, on which images, and what
      you saw).
   c2. Before asking the person to change the method, change it yourself: the cue it parts by
      (brightness) cannot part what looks alike in that cue (a stand as bright as the boxes),
      so try others the images show (edges, the length or straightness of lines, shape,
      arrangement, color), two or three, each as the section's steps, with flow_compare: the
      section done its way now and each other way, on the same six images of different kinds
      (one picture, and how the section's own checks went). Keep the way where most of what
      comes from the wanted objects shows and little else does, as in a, write it (op=section)
      and set its numbers as above. Ask the person only when none of them parts them, and say
      which ways you tried and what each showed.
   d. Then the steps after it, by what it left: take away what is left over (small or short
      parts, by size or shape), fill or fit what is missing (fit lines or shapes to the parts
      that showed). Set their numbers the same way.
   e. Then look at images you did not use to set them (flow_sweep image_ids, show_images:
      others), the values as set: they must be good too, else the values or the method fit
      only the images you looked at.
   Tell the person each number set, what it was set by and its run (e.g. 128 in 100-150),
   as one change each (step 4: its finding, the sweep as its trial, the run, the change told).
   Every flow_sweep is kept (its answer's kept is its id), with a picture of each value on
   each image (the first result that is a picture, else the one show names): to show the
   person the ranges, give show type=range (one: its id; none: all, the latest first), and
   say in words only what matters (the narrowest number, what breaks outside it); the right
   shows each number's values, its run and the images at its ends and middle, so do not
   write them out as a table.
   Before you show a range, recommend a value of it or ask the person to choose one, write
   what that stands on as findings of the range (finding_write with trial: its kept, value:
   the value it is seen at, the image, the section, box: the place): a few places (2 to 6) on
   different images, each what the value does there in the person's words (for example, a line breaks at 25 but stays intact at 10), including where your value does worse, and only
   what you saw (its pictures, flow_look). The right shows each place on its image, the range's
   results of every value drawn over it and a slider; in the talk name the places by image
   and say what to look at, not the pictures in long words.

The flow.json: {"inputs": {"image": value spec}, "steps": [...], "results": {name: "@n"},
"sections": [{"id", "name", "does", "rules": [], "takes": [...], "gives": {...}, "steps": ["@n",
...]}], "files": {path: text}} (a section's steps are named by the server on op=section).
The dataset's image goes to the input without a value (name it "image"; an input with "value"
is a constant: a number, an array, another image of the dataset by its name as the person sees
it, e.g. "value": "00.png" for a reference to compare with, or a file's path from the
repository root). A step: {"call": call id, "inputs": {port: input name or @n}, "args": {...},
"outputs": {"@n": output id}}. A supplement step (code of the flow's own, only for what no call
of the table does): {"code": "steps/x.py:run", "does": "...", "inputs": {name: "@n"},
"args": {name: number or other value, optional}, "outputs": {"@n": value spec}}, its function
in files (run(**inputs, **args) returns the value; a number in args can be tried as a range; with
several outputs each has "name" and it returns a dict of them; an output only the results read:
{"name", "result_only": true, "does"}). Group every step in a section (what it does, in the
person's words). For a result a person checks by eye, give also an image with it drawn on.
An image the flow makes is a result too, of any size, and so is a list of images (each box's
crop or its figure turned upright: a list of 8 bit arrays); the person sees it in ギャラリー and
the loupe, a list an image at a time with its size (flow_look shows a list's first one).
"""

GUIDE = (
    GUIDE.replace("{ASSUMPTIONS}", ", ".join(section_checks.ASSUMPTIONS))
    .replace(
        "{MEASURES}",
        ", ".join(f"{k} ({v[0]})" for k, v in section_checks.MEASURES.items()),
    )
    .replace(
        "{STATUSES}",
        "\n".join(f"   {k}: {v}" for k, v in section_checks.STATUSES.items()),
    )
)

FORMS = (
    'A value spec: {"info": value kind, "unit": "image" (or pixel, component, contour, roi,'
    ' batch, ...), "attrs": {attribute: value}, "dtype"?: "u8"}; the kinds, units and'
    " attributes are the table's words (opencv_read type=value, type=call)."
)

TOOLS = {
    "opencv_read": Tool(
        "Read the OpenCV table (each call's ports, the value kinds they take and give) by"
        " level. " + FORMS,
        OpencvReadIn,
        "read",
    ),
    "opencv_find": Tool(
        "Narrow the OpenCV table to the functions to consider, one item per function with its"
        " calls and why: does (what to do, Japanese or English; try a few wordings), have"
        " (value kinds at hand), want (the kind wanted).",
        FindIn,
        "read",
    ),
    "opencv_plan": Tool(
        "Assemble a flow from the OpenCV table: from the values at hand (inputs) to the value"
        " wanted (want), or to several (wants: {name: value}). Check required_args before"
        " running. Supply missing values in args by call id and replan. static_checked"
        " verifies connections only. Validate on real inputs before adopting. " + FORMS,
        PlanIn,
        "read",
    ),
    "opencv_sql": Tool(
        "One SELECT on the OpenCV table's views (read only): v_category, v_function, v_axis,"
        " v_call, v_port, v_port_type, v_output, v_param_doc, v_value_kind, v_attribute,"
        " v_swap, v_purpose. Start with SELECT * FROM v_category WHERE functions > 0.",
        SqlIn,
        "read",
    ),
    "flow_study": Tool(
        "Assess your own current full flow_run against the requested outputs. Give report.investigations (questions with outputs, run_ids, trial_ids, decision and reason), report.maintenance (operational work), report.applicability (actual method and reason, prior, conditions, limits, validation), registration_images, registration_steps (initial and additions with images and reason), tuning_images, evaluation_images. Keep held-out IDs disjoint and state when there is no independent check. Give report (summary, checks, next_check and any baseline_run_id), actual evidence, remaining gaps and checked_outputs. For each parameter include flow_sweep trial_id, criterion, good (tested values only), reason and chosen (only after applying it and rerunning). For visual choices give comparisons showing the relevant regions and visible result at each value. Use hold for incomplete evidence, reject for failure, verified only after checking every requested output and all inputs. Open each requested picture with flow_look saved_run and saved_output on representative final images before verification. This records a judgment and never promotes the version.",
        studies.Assessment,
        "write",
    ),
    "flow_goal": Tool(
        "Before measuring, record an intermediate goal and predictions you can disprove."
        " For each name one planned OUTPUT, a 1-based image number n, a metric and relation,"
        " either other_n or a numeric constant, plus a specific reject_if. scalar = numeric_scalar,"
        " items = list length, white = pixels equal to 255 in a binary raster, element = 1-based"
        " position, min/max/mean/sum = 1-D vector. Optional source_number is a previous dataset"
        " from flow_read similar. Each subsequent run in this turn tests the predictions automatically.",
        goals.Plan,
        "write",
    ),
    "flow_search": Tool(
        "After flow_goal and a complete flow_run on 1-100 images, compare hypotheses from the"
        " current relation table for how the measured 1-D numeric_array (unit=image) output"
        " yields a measurement of the same units. Give the meaning of one element and transcribe"
        " only the user's known OK/NG labels (n starts at 1). Supply order when the position"
        " of an item has physical meaning. With order, include_counts=true also tests counts"
        " of true comparisons if the result can be a count. You can check another label on the same run after"
        " review, until a new goal. Use counterexamples, candidate"
        " measurements and open intervals to decide what to change. next_test separates rule,"
        " threshold and transfer tests. unresolved lists the images where the surviving"
        " predictions differ. It is null when no tested formula fits.",
        goals.Search,
        "write",
    ),
    "flow_review": Tool(
        "Close the intermediate goal after testing. Record why the observed run supports or"
        " refutes it. adopt requires a matched prediction number (chosen, starting at 1) on"
        " the current, full non-trial run. hold or reject a hypothesis even on a partial run."
        " This records evidence only and does not approve a flow.",
        goals.Review,
        "write",
    ),
    "flow_read": Tool(
        "Read guide (start here), flow, versions, lineage, images, run, changes, goals, development (questions, attempts and reports), report (run_id, recorded facts and assessments), study (parameter trials, adopted numbers and assessment)"
        ", differences (saved trial_id; per-output and crop equality groups, changed pixels and detail sheet), similar (related past flows and experiments), functions (search versioned custom Python interfaces before writing new code), notebook (earlier questions, answers and notes of this task, query by words).",
        FlowReadIn,
        "read",
    ),
    "flow_edit": Tool(
        "Write your draft of this dataset's flow, with why and what for (because: findings or"
        " the plan's conditions; op outline: the sections and what each takes and gives;"
        " section: one section's steps; write: the whole flow.json; swap; args); answers the"
        " draft and its check. Never the person's draft.",
        FlowEditIn,
        "write",
    ),
    programs.RUN.worker_tool: Tool(
        "Run your draft of this dataset's flow on its images (every image when none named):"
        " each image's outputs, or the step it failed at and why.",
        FlowRunIn,
        programs.RUN.worker_kind,
    ),
    programs.SWEEP.worker_tool: Tool(
        "Move one step's number over values on your draft, each run on every image: the"
        " images that fail or change at each, and the run of values that keeps them all;"
        " show a named final output to get a sheet plus server-computed differences for its first image. Use flow_read type=differences on the kept trial for other inputs, outputs or regions.",
        FlowSweepIn,
        programs.SWEEP.worker_kind,
    ),
    programs.SURVEY.worker_tool: Tool(
        "Look into every number of your draft at once, within a time: a value is judged only"
        " by whether the plan's samples (its references) are still found (each sample's"
        " objects overlapped by distinct boxes of their label). For each number, the others as they"
        " are, its range on the sample images (each side looked along and its edge found in"
        " halves), then its two edges run on the images given (or every image) and said"
        " against the value now: where boxes appear, go, change in number or fail. Nothing is"
        " proposed: the person sets the values. Your draft is not changed; each number's"
        " edges are kept as a range (its kept); those left, and why.",
        FlowSurveyIn,
        programs.SURVEY.worker_kind,
    ),
    programs.SECTIONS.worker_tool: Tool(
        "Run one section of your draft its way now and in other ways (variants: its steps"
        " written otherwise), each on the same few images: the value it gives seen in each as"
        " one picture (rows: now, A, B, ...; columns: the images), each image's run and the"
        " section's own checks. Your draft is not changed; the trial is kept (its answer's"
        " kept), each way's run with it.",
        FlowCompareIn,
        programs.SECTIONS.worker_kind,
    ),
    "finding_write": Tool(
        "Write a finding: what you saw wrong on one image of a run, at which section (and"
        " step) of the flow and where on the image, before you change the flow for it; your"
        " change names it in because. The person sees what was wrong, what was changed for it"
        " and what came of it. With trial and value: what a range's value does at one place"
        " (what shows there, joins, breaks or goes), a ground of the value you choose or"
        " recommend; the range on the right shows it on its image with every value's results.",
        FindingWriteIn,
        "write",
    ),
    "sample_write": Tool(
        "Show expected outputs (見本) before tuning, not an accepted result. For picture goals include"
        " preview, a small table-only OpenCV flow with a named picture per goal. For other output_goals"
        " give examples per image. Do not draw picture content as objects. For spatial labels only,"
        " draw the plan's samples: on a few images (2 or 3; at most 6), every object the"
        " plan's labels want, as you read them from the person's words, measured on an image"
        " you looked at (look type=image: its view_id and pixels), with a note under each of"
        " what it shows or leaves open. Kept as one record of samples by the plan now (the"
        " draft becomes a version); the right shows the newest samples on the plan's screen."
        " Drawing them again makes a new record. Returns each image drawn: look at them before"
        " you ask the person whether this is the output wanted.",
        SampleWriteIn,
        "write",
    ),
    operations.REPLAY.worker_tool: Tool(
        "Recompute the saved run's exact flow, including trial arguments, on one image. "
        "Check which final outputs match, differ, or cannot be checked. Does not save a run. "
        "For a recorded step's array pass plane={ref,key,index} from arrays, zero-based. "
        "To only read a saved result use flow_look with saved_run and saved_output.",
        operations.ReplayTool,
        "read",
    ),
    "flow_look": Tool(
        "Run your draft (else the version now) on one image, every step's value kept: the"
        " steps' small numbers, where it failed, and one value (ref) as a picture, or the image"
        " itself. Inspect a saved value (even from older runs) with saved_run and saved_output."
        " For images you can crop with saved_box. For numeric displays read next_offset with offset."
        " Data with sampled=true is a reduced view, not an exhaustive list.",
        FlowLookIn,
        "read",
    ),
}

def _flow(dataset_id):
    return f"/v1/datasets/{quote(dataset_id, safe='')}/flow"

def _short_changes(path):

    out = []
    for c in path["changes"][-30:]:
        effect = c["effect"] or {}
        show = effect.get("show")

        def count(side, image, show=show):
            return None if image[f"refused_{side}"] else image[side].get(show, 0)

        out.append(
            {
                "id": c["id"],
                "at": c["started_at"],
                "for": [
                    {"kind": r["kind"], "ref": r["ref"], "words": r["words"]}
                    for r in c["reasons"]
                ],
                "asked": (c["asked"] or {}).get("text"),
                "writes": [
                    {
                        "op": (w["operation"] or {}).get("op"),
                        "at": (w["operation"] or {}).get("at"),
                        "reason": w["reason"],
                    }
                    for w in c["writes"]
                ],
                "grounds": [
                    {
                        k: g.get(k)
                        for k in ("trial_id", "kind", "at", "arg", "label", "labels")
                    }
                    for g in c["grounds"]
                ],
                "before": effect.get("before"),
                "after": effect.get("after"),
                "results_changed": effect.get("results_changed"),
                "outputs_added": effect.get("outputs_added"),
                "outputs_removed": effect.get("outputs_removed"),
                "by_output": effect.get("by_output"),
                "images_changed": [
                    {
                        "name": i["name"],
                        **(
                            {show: [count("before", i), count("after", i)]}
                            if show
                            and show not in {"name", "outputs_changed", "sections"}
                            else {}
                        ),
                        "outputs_changed": i.get("outputs_changed", {}),
                        "sections": [
                            [s["name"], s["before"], s["after"]] for s in i["sections"]
                        ],
                    }
                    for i in effect.get("images") or []
                ][:40],
                "judgment": c["judgment"]
                and {k: c["judgment"][k] for k in ("judgment", "words", "judged_at")},
            }
        )
    return {
        "changes": out,
        "findings": [
            {
                k: f[k]
                for k in (
                    "id",
                    "text",
                    "image_id",
                    "section_id",
                    "step",
                    "box",
                    "state",
                    "changes",
                )
            }
            for f in path["findings"][:50]
        ],
    }

def _short_run(run):
    """A run as a worker reads it: the counts, and each image's outputs (small) or failure."""
    out = {k: run[k] for k in ("id", "revision", "images", "failed", "ms") if k in run}

    if run.get("goal"):
        out["goal"] = run["goal"]
    if record := run.get("record"):
        states = [r["status"] for r in record["results"]]
        out["record"] = {
            "id": record["id"],
            "number": record["number"],
            **{s: states.count(s) for s in ("detected", "not_detected", "failed")},
            "notes": record["notes"],
        }
    if run.get("record_skipped"):
        out["record_skipped"] = run["record_skipped"]
    if run.get("sections"):

        out["sections"] = [
            {
                "id": s["id"],
                "name": s["name"],
                "counts": s["counts"],
                **{
                    status: {
                        "images": images[:10],
                        "e.g.": _section_words(run, images[0], s["id"]),
                    }
                    for status, images in s["images"].items()
                },
            }
            for s in run["sections"]
        ]
    out["results"] = [
        {
            "image_id": r["image_id"],
            "ms": round(r["ms"], 1),
            **(
                {
                    "failed_at": next(
                        (s["refs"] for s in reversed(r["steps"]) if s.get("stopped")),
                        None,
                    ),
                    "refusal": (r["refusal"] or "")[:600],
                }
                if r["refusal"]
                else {
                    "outputs": {
                        name: {
                            k: v
                            for k, v in o.items()
                            if k not in ("sha256", "bytes", "items")
                        }
                        for name, o in (r["outputs"] or {}).items()
                    }
                }
            ),
            **(
                {"sections": failing}
                if (
                    failing := {
                        sid: v["status"]
                        for sid, v in (r.get("sections") or {}).items()
                        if v["status"] in section_checks.FAILING
                    }
                )
                else {}
            ),
        }
        for r in run.get("results") or []
    ]
    return out

def _check_words(c):
    """One check of a section, in a line."""
    mark = {True: "holds", False: "does not hold", None: "not measured"}[c["holds"]]
    if c["kind"] == "assumes":
        measured = ", ".join(f"{k} {v}" for k, v in (c.get("measured") or {}).items())
        return f"assumes {c['is']} on {c['on']} ({c.get('why')}): {mark}; {measured}"
    bounds = f"{c.get('min', '')}..{c.get('max', '')}"
    return (
        f"expects {c['measure']} of {c['on']} in {bounds}: {c.get('value')} ({mark})"
        + (f"; {c['why']}" if c.get("why") else "")
    )

def _section_words(run, image_id, sid):
    """An image's section said: the image, the values that did not come, the checks that
    failed (or all, when none did)."""
    for r in run.get("results") or []:
        if r["image_id"] == image_id:
            v = (r.get("sections") or {}).get(sid) or {}
            checks = v.get("checks") or []
            failed = [c for c in checks if c["holds"] is False] or checks
            return {
                "image": image_id,
                **({"missing": v["missing"]} if v.get("missing") else {}),
                "checks": [_check_words(c) for c in failed][:4],
            }
    return {"image": image_id}

async def run(name, args, request, write, view, picture):

    match name:
        case "opencv_read":
            if args.type == "function":
                path = f"/v1/opencv/functions/{quote(args.id, safe='')}"
                return (await request("GET", path)).json(), []
            if args.type == "value":
                params = {"limit": args.limit} | (
                    {"query": args.query} if args.query else {}
                )
                return (
                    await request("GET", "/v1/opencv/values", params=params)
                ).json(), []
            params = {"limit": args.limit} | {
                k: v for k, v in (("id", args.id), ("name", args.name)) if v
            }
            return (
                await request("GET", f"/v1/opencv/levels/{args.type}", params=params)
            ).json(), []
        case "opencv_find":
            body = args.model_dump(mode="json", exclude_none=True)
            return (await request("POST", "/v1/opencv/find", json=body)).json(), []
        case "opencv_plan":
            body = args.model_dump(mode="json", exclude_none=True)
            return (await request("POST", "/v1/opencv/plans", json=body)).json(), []
        case "opencv_sql":
            body = args.model_dump(mode="json")
            return (await request("POST", "/v1/opencv/sql", json=body)).json(), []
        case "sample_write":
            from agent_app.mcp_general import result_drawn

            path = f"/v1/datasets/{quote(args.dataset_id, safe='')}/samples"
            body = args.model_dump(mode="json", exclude={"dataset_id"})
            made = (await write("POST", path, json=body)).json()
            shown = []
            for r in made["results"]:
                at = f"/v1/results/{quote(r['result_id'], safe='')}/views"
                shown.append(await view(at, {}, result_drawn(request, r["result_id"])))

                previews = made.get("picture_examples", {}).get(r["image_id"], [])
                primary = next((v for v in previews if v["frame"] == "camera"), None)
                r["pictures"] = [primary["name"] if primary else None]
                for output in previews:
                    if output is primary:
                        continue
                    digest = output["pictures"][0]["sha256"]
                    await picture(
                        f"{_flow(args.dataset_id)}/outputs/{digest}.png?size=1024"
                    )
                    r["pictures"].append(output["name"])
            return {
                "record": made["number"],
                "record_id": made["id"],
                "images": [
                    {
                        "image_id": r["image_id"],
                        "result_id": r["result_id"],
                        "examples": i.examples,
                        "pictures_in_order": r["pictures"],
                    }
                    for r, i in zip(made["results"], args.images, strict=True)
                ],
            }, shown
        case "flow_study":
            reply = await write(
                "POST",
                _flow(args.dataset_id) + "/study",
                json=args.model_dump(mode="json"),
            )
            return reply.json(), []
        case "flow_goal" | "flow_search" | "flow_review":
            suffix = {
                "flow_goal": "",
                "flow_search": "/search",
                "flow_review": "/review",
            }[name]
            reply = await write(
                "POST",
                _flow(args.dataset_id) + "/goals" + suffix,
                json=args.model_dump(mode="json"),
            )
            data = reply.json()
            if name == "flow_search":
                return goals.short_search(data), []
            return data, []
        case "flow_read":
            base = _flow(args.dataset_id)
            if args.type == "differences":
                if not args.trial_id:
                    raise ValueError(
                        "differences needs trial_id from a range comparison"
                    )
                params = args.model_dump(
                    include={"image_id", "output", "reference", "box"},
                    exclude_none=True,
                )
                path = f"{base}/sweeps/{quote(args.trial_id, safe='')}/differences"
                data = (await request("GET", path, params=params)).json()
                data.pop("image_ids", None)
                if data.get("detail_sheet"):
                    await picture(data["detail_sheet"])
                return data, []
            if args.type == "study":
                data = (await request("GET", f"{base}/study")).json()
                return data, []
            if args.type == "report":
                if not args.run_id:
                    raise ValueError("report needs run_id")
                return (
                    await request(
                        "GET", f"{base}/reports/{quote(args.run_id, safe='')}"
                    )
                ).json(), []
            if args.type == "development":
                data = (await request("GET", f"{base}/development")).json()
                return {
                    "total": len(data["entries"]),
                    "entries": data["entries"][:20],
                }, []
            if args.type == "goals":
                return goals.short_history(
                    (await request("GET", f"{base}/goals")).json()
                ), []
            if args.type == "functions":
                return (
                    await request(
                        "GET", f"{base}/functions", params={"q": args.query or ""}
                    )
                ).json(), []
            if args.type == "notebook":
                return (
                    await request(
                        "GET", f"{base}/notebook", params={"q": args.query or ""}
                    )
                ).json(), []
            if args.type == "similar":
                return (
                    await request(
                        "GET", f"{base}/similar", params={"q": args.query or ""}
                    )
                ).json(), []
            if args.type == "guide":
                return {"guide": GUIDE}, []
            if args.type == "flow":
                return (await request("GET", f"{base}/mine")).json(), []
            if args.type == "versions":
                return (await request("GET", base)).json(), []
            if args.type == "lineage":
                if args.revision is None:
                    raise ValueError("lineage needs revision")
                path = f"{base}/versions/{args.revision}/lineage"
                return (await request("GET", path)).json(), []
            if args.type == "images":
                found = (
                    await request(
                        "GET", f"/v1/datasets/{quote(args.dataset_id, safe='')}"
                    )
                ).json()
                return {
                    "images": [
                        {k: i[k] for k in ("image_id", "name", "width", "height")}
                        for i in found.get("images") or []
                    ]
                }, []
            if args.type == "changes":
                path = (await request("GET", f"{base}/changes?draft=mine")).json()
                return _short_changes(path), []
            path = (
                f"{base}/runs/{quote(args.run_id, safe='')}"
                if args.run_id
                else f"{base}/mine/run"
            )
            return _short_run((await request("GET", path)).json()), []
        case "flow_edit":
            base = _flow(args.dataset_id)
            body = args.model_dump(
                mode="json", exclude={"dataset_id"}, exclude_none=True
            )
            return (await write("POST", f"{base}/mine", json=body)).json(), []
        case "finding_write":
            base = _flow(args.dataset_id)
            body = args.model_dump(
                mode="json", exclude={"dataset_id"}, exclude_none=True
            )
            return (await write("POST", f"{base}/findings", json=body)).json(), []
        case programs.RUN.worker_tool:
            base = _flow(args.dataset_id)
            body = {"image_ids": args.image_ids} if args.image_ids else {}
            return _short_run(
                (
                    await write(
                        programs.RUN.method, base + programs.RUN.worker_path, json=body
                    )
                ).json()
            ), []
        case programs.SWEEP.worker_tool:
            base = _flow(args.dataset_id)
            body = args.model_dump(
                mode="json", exclude={"dataset_id"}, exclude_none=True
            )
            swept = (
                await request(
                    programs.SWEEP.method, base + programs.SWEEP.worker_path, json=body
                )
            ).json()
            if shown := swept.get("sheet"):

                await picture(shown["image"])
            if detail := (swept.get("differences") or {}).get("detail_sheet"):
                await picture(detail)
            return swept, []
        case programs.SURVEY.worker_tool:
            base = _flow(args.dataset_id)
            body = args.model_dump(
                mode="json", exclude={"dataset_id"}, exclude_none=True
            )
            return (
                await request(
                    programs.SURVEY.method,
                    base + programs.SURVEY.worker_path,
                    json=body,
                )
            ).json(), []
        case programs.SECTIONS.worker_tool:
            base = _flow(args.dataset_id)
            body = args.model_dump(
                mode="json", exclude={"dataset_id"}, exclude_none=True
            )
            compared = (
                await request(
                    programs.SECTIONS.method,
                    base + programs.SECTIONS.worker_path,
                    json=body,
                )
            ).json()
            if shown := compared.get("sheet"):
                await picture(shown["image"])
            return compared, []
        case operations.REPLAY.worker_tool:
            link = operations.REPLAY.bound(args.run_id)
            path = _flow(args.dataset_id) + link["path"]
            body = args.model_dump(exclude={"dataset_id", "run_id"}, exclude_none=True)
            view = (await request(link["method"], path, json=body)).json()
            if args.plane is not None:
                return view, []
            answer = view["replay"] | {"refusal": view.get("refusal")}
            arrays = [
                {
                    "ref": ref,
                    "key": value["slice"]["key"],
                    "shape": value["shape"],
                    "total": value["slice"]["total"],
                }
                for ref, value in view.get("previews", {}).items()
                if value.get("slice", {}).get("key")
            ]
            if arrays:
                answer["arrays"] = arrays
            return answer, []
        case "flow_look":
            base = _flow(args.dataset_id)
            if args.saved_run:
                query = {
                    "image": args.image_id,
                    "output": args.saved_output,
                    "item": args.saved_item,
                    "view": "inspection",
                }
                path = f"{base}/outcomes/{quote(args.saved_run, safe='')}"
                record = (
                    await request(
                        "GET",
                        f"{path}/reading",
                        params={
                            "image": args.image_id,
                            "output": args.saved_output,
                            "item": args.saved_item,
                            "offset": args.offset,
                            **(
                                {"plane": args.saved_plane}
                                if args.saved_plane is not None
                                else {}
                            ),
                        },
                    )
                ).json()
                if record.get("picture"):
                    if args.channel is not None:
                        query["channel"] = args.channel
                    elif record.get("color_space"):
                        query["space"] = record["color_space"]
                    elif record.get("signed"):
                        query["signed_limit"] = (
                            max(
                                abs(record.get("min") or 0), abs(record.get("max") or 0)
                            )
                            or 1
                        )
                    if args.saved_box:
                        query["box"] = args.saved_box
                    await picture(f"{path}/file?{urlencode(query, doseq=True)}")
                elif args.saved_box or args.channel is not None:
                    raise ValueError("Only image results support crops or channels")
                return args.model_dump(exclude_none=True) | record, []
            seen = (
                await request(
                    "POST", f"{base}/mine/looks", json={"image_id": args.image_id}
                )
            ).json()
            data = {
                k: seen.get(k)
                for k in ("image_id", "refusal", "stopped_at", "ms", "revision")
            } | {
                "steps": seen.get("steps"),
                "pictures": sorted(seen.get("pictures") or {}),
                "displays": {
                    k: p["mode"] for k, p in (seen.get("previews") or {}).items()
                },
                "result_refs": seen.get("result_refs") or {},
                "color_spaces": seen.get("color_spaces") or {},
            }
            if args.ref:
                from .flow.experiments import part_of_view

                ref = data["result_refs"].get(args.ref, args.ref)
                file = (seen.get("pictures") or {}).get(ref)
                if preview := (seen.get("previews") or {}).get(ref):
                    data["display"] = part_of_view(preview, args.offset)
                elif file is None:
                    if (final := seen.get("final", {}).get(args.ref)) is not None:
                        data["final"] = final
                    else:
                        data["note"] = (
                            f"See steps for scalar or unavailable output {ref}"
                        )
                else:
                    query = {"path": file, "size": 1024, "jpeg": 1}
                    if args.channel is not None:
                        query["channel"] = args.channel
                    elif data["color_spaces"].get(ref):
                        query["space"] = data["color_spaces"][ref]
                    await picture(f"/v1/flow/files?{urlencode(query)}")
            else:
                await picture(
                    f"/v1/images/{quote(args.image_id, safe='')}/thumbnail?max_side=1024"
                )
            return data, []
    raise ValueError("Unknown tool; call tools/list")
