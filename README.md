> i built this for mambo a personal passion project that went a lot further than planned. the project is complete and these pieces deserve to live on. take it use it make it yours.
>
> federico

# household-projection

Pure TypeScript engines that project a household's money year by year: income, spending, US taxes,
savings, debt, home and investments, through retirement to the end of the plan. Then they run the
same year loop over simulated markets and say how often the money lasts.

No framework, no database, no network, no runtime dependencies. Every function is a function of its
arguments, so the same input gives the same figures on every machine.

## What it computes

- **A deterministic projection** (`runProjection`). One row per year: income by source, spending by
  kind, federal, state, city and payroll tax, savings by destination, withdrawals by pool, required
  minimum distributions, debt service loan by loan, and a balance sheet that ties to the flows.
- **Stochastic paths** (`runMonteCarloSimulation`). Each path draws a lognormal return for every
  year from the portfolio's own mean and volatility (`σ = √(wᵀΣw)` with a full correlation matrix)
  and runs the *same* year loop, taxes included. There is no simplified second engine. The generator
  is seeded, so a household gets the same answer every time.
- **Depletion.** A path succeeds only when the household paid for its own spending out of drawable
  assets in every year. A home does not count as money. `1 - successRate` is the depletion
  probability, and `depletion.poorMarketsYear` is the year the money runs out in the worst one path
  in ten (`null` when it outlasts the plan).
- **The horizon** (`resolveProjectionHorizon`). One planning age for every household, 95 for the
  youngest adult, with its source.
- **Honest unknowns** (`resolveProjectionCompleteness`). Each run says which facts were missing.
  A household with no income on file is refused, not projected at zero.

### How assumptions resolve

`resolveStoredAssumptions(row, overrides)` returns the set the engine runs on, in this order:

1. **The stored row**, or the default set when nothing is stored.
2. **Overrides**, field by field.
3. **The market posture** (`CONSERVATIVE`, `EXPECTED`, `OPTIMISTIC`) shifts the eight return fields.
   Overriding a return field moves the posture to `CUSTOM`, and under `CUSTOM` the returns stand as
   given.

`basisOf` says, for each field, whether the value was stored or a default. `ASSUMPTION_REGISTER`
lists every number the household did not state, with its source. The ones with no source are marked
`pending` rather than dressed up.

## Inputs and outputs

| Input (`ProjectionInput`) | Type | What it is |
| --- | --- | --- |
| `members` | `ProjectionMember[]` | Age, retirement age, pay, income sources, Social Security at full retirement age and claiming age |
| `snapshot` | `ProjectionSnapshot` | Assets, liabilities, cash, the three tax pools, cost basis, allocation, spending, loans |
| `assumptions` | `ProjectionAssumptions` | Thirteen rates, as ratios: `0.025` is 2.5% |
| `milestones` | `ProjectionMilestone[]` | Dated events with cost lines: a home, a child, a sale, a raise, a move |
| `projectionYears` | `number` | From `resolveProjectionHorizon` |
| `taxConfig?` | `ProjectionTaxConfig` | Filing status, state, city. Left out, no tax is computed and the result says so |
| `dependents?` `equityLots?` `allocationPlan?` `preMedicareHealth?` | | Children, stock lots, a glidepath, cover before Medicare |

| Output | Type | What it is |
| --- | --- | --- |
| `ProjectionResult.years` | `ProjectionYear[]` | The ledger, one row a year |
| `ProjectionResult.summary` | | Retirement year, net worth then, first unfunded year, peak, ending net worth |
| `ProjectionResult.completeness` | `ProjectionCompleteness` | `COMPLETE`, `PARTIAL` or `CANNOT_PROJECT`, and what is missing |
| `MonteCarloResult.successRate` | `number \| null` | Share of paths that stayed funded. `null` when nothing was run |
| `MonteCarloResult.percentiles` | `{ p10 … p90: number[] }` | Net worth by year |
| `MonteCarloResult.depletion` | `MonteCarloDepletion` | When the money runs out in poor markets |

Money is in nominal dollars. `cumulativeInflation` on each year converts to today's.

## Quickstart

```bash
npm install
npm test
npm run build
npx tsx examples/basic.ts
```

```ts
import {
  resolveProjectionHorizon,
  resolveStoredAssumptions,
  runMonteCarloSimulation,
  runProjection,
} from "household-projection";

const { years } = resolveProjectionHorizon(members, 2026);
const { assumptions } = resolveStoredAssumptions(null);
const input = { assumptions, members, snapshot, milestones: [], projectionYears: years, taxConfig };

const plan = runProjection(input, { currentYear: 2026 });
const odds = runMonteCarloSimulation(input, {
  numSimulations: 1_000,
  projectionYears: years,
  seed: 7,
  currentYear: 2026,
});
```

[`examples/basic.ts`](examples/basic.ts) has the whole thing with a two-earner household. Pass
`currentYear` whenever you want a result that does not move with the calendar.

## Tests

The suite is built on known-answer tests. Each one states a figure worked by hand from the
statute, the form instructions or the textbook formula, and asserts the engine lands on it to the
cent. The expected value is never read back from the code under test. Around them sit:

- **Identities** that must hold in every year for every household: the change in assets equals the
  flows, the change in liabilities equals the loans, each total equals the sum of its parts.
- **Pinned curves** for a handful of sample households, so a change that was not meant to move a
  number is caught when it does.
- **Refusals**: what the engine declines to compute, and that it says so.
- **Calendar proofs** (`npm run test:tz`) run under two non-UTC time zones.

`npm test` pins the clock to one date, so tests that ask for the current year keep passing.

## The example tables

Three tables ship with the code so it runs out of the box. They are example input, labelled so in
their headers. **Check every figure you rely on, or replace the table.**

- **US tax** ([`tax-data.ts`](src/tax/tax-data.ts) and the modules beside it). Published federal
  figures for 2024 to 2026, with later years inflated; 25 states and New York City. From IRS revenue
  procedures, the Internal Revenue Code, and the state statutes and instructions cited on the rows.
- **Contribution limits** ([`contribution-limits.ts`](src/planning/contribution-limits.ts)). IRS
  annual notices, 2024 to 2026.
- **Returns, volatility, correlation**
  ([`projection-defaults.ts`](src/planning/projection-defaults.ts),
  [`asset-risk.ts`](src/planning/asset-risk.ts)). The eight returns are the 10-year expected returns
  from the BlackRock Investment Institute's published Capital Market Assumptions, November 2025.
  Volatility and correlation are house judgement with the argument on each entry.

Social Security wage growth is the OASDI Trustees Report 2025 intermediate assumption. The planning
age is argued from the Social Security Administration's 2023 period life table.

## Limits

- **Not advice.** It is arithmetic on the inputs you give it. It is not financial, tax, legal or
  investment advice, and no one has reviewed it for your situation.
- **US only.** Taxes, retirement accounts, Social Security and Medicare ages are US rules. A state
  with no table gets no state tax, and the result says so.
- **Law as of 2026.** Tables age. Nothing here updates itself.
- **The conventional withdrawal order**: cash, taxable, tax-deferred, tax-exempt. It is not the
  tax-optimal order for every household, and Roth conversions are not modelled.
- **Returns are independent from year to year.** No mean reversion, no fat tails beyond the
  lognormal, no sequence of regimes. One draw moves the whole portfolio.
- **Homes hold their value in real terms** and are never sold to fund spending unless a milestone
  says so.
- **No long-term care, no disability, no mortality.** Everyone lives to the planning age.
- **Four defaults have no source** (`pending` in the register). Real spending growth is the one that
  moves a long plan most. State your own.

## How it ran at Mambo

Mambo was a household finance product. The app's own data layer assembled a `ProjectionInput` from
linked accounts and stated facts, the projections on screen came from `runProjection`, and the
confidence band around them came from the same input through the simulator. The
engines never knew about the database or the screens, which is why they lift out whole. Product
wording, account linking and the goal catalog stayed behind. Some names in the code (`licence` for
what a result may claim, `said` keys for a disclosure) come from that life.

## Licence

[MIT](LICENSE)
