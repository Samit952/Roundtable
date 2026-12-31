# Routing data: what Roundtable records, and how to use it

Every run that gets a verdict leaves one row in the `run_outcomes` table of Roundtable's database (`%LOCALAPPDATA%\Roundtable`). The router reads these rows to learn which seat, model and effort works for which kind of task. You can export them to keep, to look at, or to train your own small routing model on later.

## Getting the data

- **In the app:** Settings (the gear in the top bar) > **Models and usage** > **Download routing data**.
- **By hand:** `GET /api/outcomes/export` on the running server, with the session key, like every other route. Add `?text=0` to leave out task titles and details (only numbers and labels).

The file is [JSON Lines](https://jsonlines.org): one JSON object per line, oldest first, named `roundtable-outcomes-<date>.jsonl`. Nothing is sent anywhere by itself.

## One row

| Field | Type | Meaning |
|---|---|---|
| `run_id`, `task_id`, `table_id` | number | Which run, task and table. Rows stay after a task is deleted. |
| `created_at`, `updated_at` | ISO time | When the verdict was first recorded and last changed. |
| `seat` | `claude` \| `agy` \| `codex` | The seat that did the work. |
| `model` | string \| null | The model it ran with (e.g. `sonnet`, `gpt-6.2-sol`, `gemini-4-hydrogen`). `null` = the CLI's own default. |
| `effort` | string \| null | `low` … `max`. `null` = the CLI's own default. |
| `kind` | string \| null | `ui`, `feature`, `bugfix`, `refactor`, `tests`, `docs`, `research`, `media`, `config`, `other`. From the Chair, you, or Roundtable's keyword guess. |
| `difficulty` | string \| null | `easy`, `medium`, `hard`, from the same places. |
| `round` | number | 1 for the first try, 2 after the first failed check, and so on. |
| `result` | string | See below. |
| `passed` | bool \| null | `true` for `pass` and `user_approved`, `null` for `limit`, else `false`. This is the label to train on. |
| `routing_mode` | string \| null | The table's mode at the time: `save`, `balanced` or `quality`. |
| `chair_seat`, `check_model` | string \| null | Who checked it and with which model. |
| `command_passed` | bool \| null | The table's check command: passed, failed, or `null` when none ran. |
| `problems` | number | How many problems the Chair's check listed. |
| `duration_ms`, `turns` | number \| null | How long the seat ran and how many turns it took. |
| `input_tokens`, `output_tokens`, `cached_tokens`, `reasoning_tokens` | number \| null | As the seat's CLI reported them. Not every CLI reports every field. |
| `cost_usd` | number \| null | Only when the CLI reports one (Claude Code does), for this run alone. On a subscription it is what the run would cost on the API, not what you paid. |
| `files_changed`, `lines_added`, `lines_removed` | number \| null | The size of the change. |
| `title`, `details` | string | The task, with secrets hidden and details cut to 4,000 characters. Empty with `?text=0`. |

### Results

| `result` | Meaning | Counts as |
|---|---|---|
| `pass` | The Chair's check (and the check command) passed. | pass |
| `fail_check` | The check found problems, or the check command failed. | fail |
| `fail_run` | The seat crashed or reported an error. | fail |
| `limit` | The seat ran out of usage. Says nothing about quality. | not counted |
| `user_approved` | You approved it from Needs you. | pass |
| `user_rejected` | You sent it back with feedback (from Needs you or Review). | fail |

Your own verdict replaces the Chair's for that run, and a later, weaker result never overwrites a stronger one.

## How the router uses it

For each seat, model and effort that could take a task, the router starts from a guess (a stronger model, more effort, an easier task and a good fit for the seat all raise it) and moves it toward what really happened. Runs of the same seat, model, effort, kind and difficulty count fully; the same kind at another difficulty counts 3/4; the same model and effort on another kind 1/2; another effort 1/4; another model 1/10. The guess counts as 4 runs, so a handful of real results moves it a lot and one bad run doesn't. Then it picks the cheapest choice that clears the table's quality bar (save 60%, balanced 75%, quality 90%), where cheaper means the model's rough usage weight times effort, raised as the seat's own 5-hour or weekly meter fills and as its queue grows.

## Training your own model later

The rows are already in a shape most tools take as-is (pandas `read_json(..., lines=True)`, a spreadsheet import, scikit-learn). A simple start:

- **Features:** `seat`, `model`, `effort`, `kind`, `difficulty`, `round`, and optionally the length or an embedding of `title` + `details`.
- **Label:** `passed` (drop rows where it is `null`).
- **Cost to weigh against it:** `input_tokens + output_tokens` or `duration_ms`.

Then pick, for a new task, the cheapest option whose predicted pass rate clears your bar, which is what the built-in router does with counts. Keep in mind that the data only covers what Roundtable chose to try, so options it never picked have no rows; turning a table to **quality** for a while, or pinning a model on a few tasks, fills those gaps.
