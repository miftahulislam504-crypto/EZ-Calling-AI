# Phase 8, part 3: advanced analytics and optimization

Plan section 13.2 (business intelligence) and 13.3 (optimization). The dashboard has them under **Analytics, Insights**. Everything here is read from records the platform already keeps; nothing was added to the call path except one small hook for script experiments (below).

Two rules run through every view:

1. **A number always says how much data stands behind it.** Rates carry a 95 percent interval (Wilson) and the count of calls. Advice carries a confidence label (low under 30 calls, medium under 100, high above) and, where a test applies, an evidence label (strong or weak).
2. **Advice is never applied.** It tells a person what the numbers suggest. The contact policy is applied first, so advice cannot suggest a call in quiet hours, outside working hours, sooner than the minimum gap, or beyond the contact limits (D8-05, D8-29).

## What each tab answers

| Tab | Question | How it is counted |
|---|---|---|
| Overview | How are we doing and what needs attention? | Built from the other tabs: funnel, return on calling, open anomalies, experiments ready for a result, forecast warnings |
| Funnel | Where do orders drop out between "order received" and "confirmed"? | Orders received, a call planned, dialled, answered, pressed a key, reached a decision, confirmed. Orders that never got a call are split into invalid phone, cancelled before the call, other. Median time to a decision and to a confirmation |
| Products | Which products and groups confirm well? | By product (SKU or name) and by **product group**. Orders carry items but no category, so the workspace defines groups with rules on SKU or name (starts with, contains, is). An order counts in every group it contains, so rows add up to more than the number of calls (D8-31) |
| Contact time | When do customers answer? | Weekday by hour heat map and hour and weekday tables, in the business time zone. Hours the policy forbids are faded. Attempts to customers who chose their own time window are left out, because their time was chosen, not tested |
| Segments | How does each saved segment compare with everyone? | Same numbers as the funnel, per saved segment. Evaluated as customers are today (D8-38). Erased customers are not counted |
| Retries | Does retrying help, and does the wait matter? | Per attempt number: attempts, answered, new decisions, share of all decisions, cost per decision (from the usage ledger). Per wait since the last attempt: how many retries were answered |
| Agents | How do agents close transferred calls? | Per agent: offered, taken, missed, average talk, closed with an outcome code, resolved share, follow-up share, escalated share, calls still without an outcome. Needs `contactcenter.read`. Quality scores are not part of it (D8-36) |
| Return | What did calling return? | Confirmed order value divided by calling cost from the ledger, per campaign. Shown only when the revenue data can be trusted (D8-32) |
| Advice | When should we call, how long should we wait, how many attempts? | See below |
| Experiments | Does new wording confirm more orders? | See below |
| Anomalies | Is anything unusual right now? | See below |
| Forecast | How many calls are coming and will capacity and budget hold? | See below |
| Setup | Sensitivity, minimum data, product groups | Settings and groups |

Provider cost comparison and route advice (part 1) stay on the Providers tab; the advice tab lists any route advice too.

## Advice

- **Best time.** Per local hour: attempts, answered, with a Wilson interval. A window is suggested when its hours are allowed by the policy, have at least the minimum attempts (default 30) and answer better than the average over the allowed hours. The best windows are ranked by the low end of the interval, not the raw rate, so a lucky small hour does not win. A hour such as 02:00 with a perfect rate is listed as "left out", never suggested. Can be filtered by a saved segment.
- **Retry wait.** For retries, the wait since the previous attempt ended is put into buckets (under 30 minutes, 30 to 60, 1 to 2 hours, and so on). The bucket with the best low end among those the policy allows is suggested, never shorter than the minimum gap. It needs at least two waits with enough retries; if every retry used the same wait it says so, because nothing can be compared. Only waits your settings actually produced can be compared.
- **Number of attempts.** Shows what each attempt number adds and suggests a limit when the next attempt adds under 3 percent of all decisions or costs more than four times a first-attempt decision.

## Script experiments

Compare two wordings of one prompt of the fixed confirmation script.

- Create the new wording in Voice Studio (it can stay a draft), then **Experiments, New experiment**: pick the prompt, the current and the new version, the share of calls that hear the new one (10 to 90 percent, default 50), the answered calls needed per wording (default 200, 30 to 5000) and optionally one campaign.
- While running, each call is given a version by a stable draw from the experiment and the call, so **every retry of one call hears the same wording** and the split holds over many calls. The call plays exactly the version it was given (its pinned snapshot records it).
- The judged number is the **share of answered calls that end in a confirmation**. A winner is shown only after both wordings reach the planned number of answered calls, with the difference, its interval and a p value. Before that the page says it is still collecting; an interim number exists but is not offered as a result (looking early and stopping when it looks good gives false winners).
- A split far from the plan is flagged and the result is not trusted.
- **Safety stop:** with at least 50 answered calls per wording, if the new wording confirms clearly fewer (p value under 0.01), the experiment pauses by itself and the owners and campaign managers get a notice. It decides nothing about a winner.
- **Concluding records a decision; publishing is a separate button** ("Publish the new wording") that uses Voice Studio's normal publish, with an audit entry. Pausing returns every new call to the published wording at once.
- At most three experiments run at once per environment, and two cannot test the same prompt on overlapping calls.
- Workflows are not randomised. **Workflow comparison** (`/insights/workflow-comparison`) puts two workflows side by side with the same test and says plainly that the audiences were not chosen at random.

If the experiment code ever fails during a call, the call continues with the published wording.

## Anomaly detection

Every ten minutes (live environment) the platform compares the **last six hours** with **the same six hours on each of the previous 14 days**, so a busy morning is judged against earlier busy mornings.

| Reading | Bad direction | Where |
|---|---|---|
| Network failure rate | up | each provider account |
| Provider refusal or timeout rate | up | each provider account |
| Answer rate | down | workspace |
| Confirmation rate | down | workspace |
| Cost per answered call | up | each provider account |
| Cost per connected minute | up | each provider account |
| Spend in the window | up | workspace |
| Average connected call length | either way | workspace |

Rates use a binomial z test against the pooled baseline; amounts use the median and a robust spread (median absolute deviation) so one earlier spike does not hide the next. A reading is flagged only when **all** hold: enough calls in the window (20), enough history (14 windows, 100 calls for rates; 7 days for amounts), a change of at least 10 points (rates) or 30 percent (amounts, 50 percent for spend), and the change is in the bad direction. Sensitivity (low, normal, high) moves the threshold from about 4 to 3 to 2.5 standard units for a warning (6, 5, 4 for critical).

One record exists per ongoing problem: it is opened once, a notice goes to owners, admins and supervisors, repeats only raise its count, and **two clean scans in a row close it**. A person can acknowledge or close it with a note. Scans can be switched off, and so can the notice, in Setup.

## Forecast

Next seven days of attempts: the same weekday in recent weeks (recent weeks count more) with an 80 percent band, and **calls already booked as a floor** (a booked call will certainly be attempted). History starts on the first day that has any attempt, so a new workspace is not forecast as quiet for weeks it did not exist.

Capacity: the number of calls in progress at once follows a Poisson distribution with mean (attempts in the peak hour) times (seconds a line is held) divided by 3600, so the 95th percentile is the number of lines worth planning for. It is compared with the lowest of the provider account limits and the contact policy limit, and with the provider calls-per-minute limit. Spend: expected attempts times the recent cost per attempt, against the daily budget. A workspace with no history gets an empty forecast with confidence "low", not an error.

## Permissions

| Action | Permission |
|---|---|
| Read funnel, products, contact time, segments, retries, return, advice, experiments, anomalies, forecast, settings | `analytics.read` (analyst, supervisor, campaign manager, admin, owner) |
| Agent resolution metrics | `contactcenter.read` |
| Product groups, settings, experiments, anomaly actions, scan now | `insights.manage` (campaign manager, admin, owner) |

## Privacy

The new tables hold no phone number, name or order content. Experiment assignments hold a call id, a version id and the draw; they are removed when the call they point to is purged (cleaned on the periodic scan). Anomalies hold only readings and account names. Product groups hold the rules the workspace typed. Segment results are counts and rates. The views never draw a phone number.

## Data

Migration `0010_insights`: `product_groups`, `insight_settings`, `experiments`, `experiment_assignments`, `anomalies`, with row-level security. Nothing existing is altered. The in-memory schema, the SQL and the Prisma schema agree (drift test).

## API

All under `/api/v1/businesses/:businessId/insights`: `overview`, `funnel`, `products`, `contact-time`, `segments`, `retries`, `roi`, `agents`, `workflow-comparison`, `recommendations`, `forecast`, `anomalies` (list, `scan`, `:id/acknowledge`, `:id/resolve`), `experiments` (list, create, get, `start`, `pause`, `conclude`, `promote`, delete), `product-groups` (list, create, update, remove), `settings`. Read views take `environment` (default `live`) and `days` (1 to 90). The OpenAPI document is regenerated.

## Not done, and limits to know

| Item | Why |
|---|---|
| Tuning on real traffic | Everything was proven on the sandbox and on synthetic history. The thresholds (minimum calls, sensitivity, 3 percent yield, four times cost) are sensible defaults, not measured ones. Expect to adjust them after a few weeks of live calls |
| True uplift of calling | There is no group of customers who are not called, so "return" is confirmed value, not extra revenue. A holdout would withhold a confirmation call from some customers; that is your decision (D8-32) |
| Retry-wait experiments | Only waits that settings actually produced can be compared. A controlled retry experiment is not built |
| Experiments on workflow wording | Workflow calls are compared, not randomised. Experiments cover the fixed script only |
| Speed on very large histories | Views read the call tables directly. Fine for tens of thousands of calls; a daily summary table would be needed for millions |
| Browser check | The screens were drawn in Node against the real API. Layout and colour still need the Playwright run |
| PostgreSQL run of migration 0010 | No network here, as in earlier phases |
