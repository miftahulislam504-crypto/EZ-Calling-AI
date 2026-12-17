# 07. Cost and Concurrency Model

Plan reference: sections 9, 14, 16.3, 20 (Phase 0: measure cost, concurrency and call quality). The model turns measured provider behaviour into a budget and a concurrency limit. All values in `data/cost-scenario.example.json` are placeholders.

## Run

```text
npm run phase0:cost                       # uses the example scenario
npm run phase0:cost -- path/to/own.json   # uses your measured values
```

## Inputs

Scenario: orders per day, average attempts per order, answer rate per attempt, confirm rate and transfer rate among answered calls, average ring seconds, average connected seconds, average transfer-leg seconds, share of daily calls in the peak hour, safety factor.

Provider: rate per minute, billing increment seconds, minimum billed seconds, whether unanswered attempts are charged, per-attempt fee, TTS cost per call, monthly number fee, whether the transfer leg is billed and at which rate.

## Formulas

- Attempts per day = orders per day x average attempts per order.
- Answered per day = attempts x answer rate. Confirmed per day = answered x confirm rate. (Assumes about one answered call per order, because a confirmed order stops retries.)
- Billed seconds = ceil(max(seconds, minimum) / increment) x increment.
- Answered call cost = billed connected time x rate + TTS + per-attempt fee.
- Unanswered attempt cost = (billed ring time x rate if charged) + per-attempt fee.
- Daily cost = answered x answered cost + unanswered x unanswered cost + transfers x transfer cost.
- Monthly cost = daily x 30 + monthly number fee.
- Cost per confirmed order = daily cost / confirmed per day.
- Average line occupancy (seconds) = answer rate x (ring + connected) + (1 - answer rate) x ring.
- Peak concurrent calls = attempts per day x peak-hour share x occupancy / 3600.
- Recommended concurrency limit = ceil(peak concurrent x safety factor), minimum 1.

## How the results are used

- The recommended limit becomes the per-business and provider concurrency cap in Phase 3 and 4.
- Cost per confirmed order is compared across providers and later feeds spend caps and the usage ledger.
- Test T-H01 compares a real invoice with the model to check the billing assumptions.
