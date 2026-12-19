# Capabilities extension point (design only; nothing new is enabled)

The daily essay is the only capability that runs today. Future ways for the Mind to express itself and act plug in here. Each channel is a capability in `config/capabilities.json`.

## Channels planned
essays (live), living canvas / pixel art, images, short posts, small code builds, music, and eventually hardware.

## Every capability has
- **on/off**: `enabled`, false by default.
- **dev approval**: `requiresDevApproval`, true by default. `canUse()` in `src/capabilities.js` is the only door; it refuses unless enabled, approved, inside budget and not killed.
- **budget caps**: `budgetUsdPerDay` and `budgetUsdPerMonth`, inside the treasury (below).
- **sandbox**: writes only to its own folder under `/data/made/<channel>`; no network unless granted; never wallets, keys, the live site, the fee program, the live Railway project or the dev's repos.
- **logging**: everything it makes is logged to memory (`made-log.jsonl`) with date, capability, cost and output path.
- **kill switch**: `MIND_CAPABILITIES_KILL=1`, `killSwitch: true`, or a file `/data/CAPABILITIES_OFF` stops every capability at once.

## Treasury (replaces any fixed monthly budget)
Funding is irregular. The Mind keeps `treasury.json`: a ledger of top-ups (date, amount, source). A top-up is recorded when
- a dev note says it, e.g. "sent $5",
- a top-up is recorded on the site: `POST /api/mind/topups` (token only),
- a recorded credit balance rises (`MIND_CREDIT_BALANCE_USD`).
Use one method per top-up, or the same money is counted twice.
Each run the Mind sees its balance, the reserve kept for the daily essay, what is left for projects, a suggested daily pace and runway. It manages runway itself, keeps its playbook (`playbook.json`: strategy, principles, roadmap, projects with goal, status, spend, next step, lessons), and acknowledges new top-ups in its own way without naming the dev. It stops cleanly when the balance cannot pay for one attempt, without using up the day's tries, and continues after a top-up. The hard daily safety cap (`spendCapPerDayUsd`) always stays.

## Build budget mode (later)
`buildBudgetMode` lets the Mind propose and build its own projects inside its treasury, still gated per capability.

## Build capability: its own GitHub and Railway (later, design only)
- Its own GitHub org or account, with a fine-grained token scoped only to its own repos (`MIND_GITHUB_TOKEN`).
- Its own separate Railway project, with a project-scoped token and a hard usage limit (`MIND_RAILWAY_TOKEN`).
- It can never touch the main site, the fee program, the live Railway project, wallets or the dev's repos.
- Every repo, commit, deploy and dollar spent is logged to its memory and shown on a public build log page on the site.
- Deploys need dev approval at first; auto-allow can be switched on later.
