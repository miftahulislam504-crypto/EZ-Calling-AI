# Workflow marketplace

Plan section 20, Phase 8: "workflow marketplace/templates", and plan 4.6, "approved script templates". Built in part 4. The marketplace is a catalogue of workflows and Voice Studio script packs that a workspace can install, and that a workspace can share with others.
Screens: Workflows, Marketplace tab (workspace); Platform, Marketplace tab (platform team).

## The rules

- Installing never publishes anything. A workflow arrives as a draft and must pass your own simulation and publish checks; prompts arrive as drafts.
- Settings that belong to one workspace (segments, message templates, provider accounts, phone numbers, caller IDs, brand names) are removed from a shared workflow and listed as requirements.
- A listing cannot contain phone numbers, email addresses, web addresses, card numbers or requests for passwords and one-time codes.
- All listings are free in this release. There is no paid listing and no revenue share.
- Listings from other businesses are not endorsed by the platform. Read the boxes and the wording before you publish an installed workflow.

## What a listing is

| Kind | What is shared | What installing does |
|---|---|---|
| Workflow | The newest published version of a workflow, with settings of your workspace removed | Creates a draft workflow in the chosen environment. Nothing is published or switched on |
| Voice script pack | The published Voice Studio wording of one language (the 13 prompts of the order confirmation call) | Adds draft prompt versions in the installing workspace, which must have that language turned on. What is live is not changed |

Official listings are made by the platform: the eleven templates of the template library plus **Order shipped notice**, **Order confirmation with text message fallback** and **Payment overdue follow-up**. They are built from code, so a listing and its template never differ.
The Order confirmation listing carries wording for English, Sylheti, Chittagonian and Rangpuri. At start-up the catalogue is brought up to date: a template that changed in a release becomes a new version of its listing, and old versions stay.

## Sharing (publisher)

1. Publish the workflow in your workspace first (simulation, checks, publish). Only a published version can be shared. The newest published version is copied; later edits to the workflow do not change what was shared.
2. **Check what will be shared.** The check reports private data (phone numbers, email addresses, web addresses, card numbers with a valid check digit, requests for passwords, PINs or one-time codes) in every sentence a person would read or hear, including the wording in other languages. Any finding blocks sharing and says which box and field.
3. Workspace settings are removed from the copy and listed as requirements for whoever installs it: message templates and segments (needed), provider account, caller ID, customer care number, spoken business name and greeting (optional).
4. Optionally choose up to 8 settings the installer may change (whole numbers inside a range you set, for example the minutes to wait). Anything else installs exactly as shared.
5. Choose who can find it. **Public**: waits for the platform team. **Unlisted**: live at once, found only with a share key (listing id and share code joined by a dot), and the installer is told it was not reviewed.
6. A new version of a public listing waits for review while the approved version stays installable. One version waits at a time. A version that is the same as an earlier one is refused.

Limits: 20 listings per workspace, 50 versions per listing, 200 thousand characters per workflow. Only owners and admins share (`marketplace.publish`).

## Installing

Anyone who can manage workflows (`workflows.manage`) can install. The installer picks a name, the environment (test by default) and any settings the publisher allowed. The result says whether the draft passes the checks and what is still to be supplied.
The draft carries the same publish gate as any other workflow: it cannot be published until simulation, checks and the requirements are met. The audit trail records `marketplace.installed`.

**Updates.** When a newer version exists the Installed tab says so. Installing the update creates a new draft next to your copy with a plain description of what changed (boxes added, removed, changed, wording changed). Your copy is never touched.

## Reviews and reports

- Only a workspace that installed a listing can review it; one review per workspace, 1 to 5 stars and optional words (no phone numbers, email or web addresses). Reviewers are not named. The platform team can hide a review.
- The list is ordered by installs, rating or date. The rating score is pulled toward the middle until a listing has several reviews, so one lucky five-star review does not outrank two hundred good ones.
- Anyone who installed can report a listing (misleading, unsafe wording, private data, spam, does not work, other). One open report per workspace. Reports from three different workspaces hide a public community listing from browse and install until a reviewer has looked.

## Platform team

Permission `platform.marketplace.manage` (platform administrator). The queue shows each waiting version with its wording in every language, the scan result, what was removed and, for a new version, what changed against the approved one.
Approve or reject (a reason is required to reject). Delist with a reason; the publisher is told and cannot list it again themselves. Restore. Feature. Hide a review. Dismiss a report or act on it (which delists). Official listings cannot be delisted by hand.
Every decision is written to the platform audit chain and the publisher's owners and admins receive a notice.

## Routes

All under `/api/v1`. Workspace routes are `/businesses/:businessId/marketplace...`; platform routes are `/admin/marketplace...`.

| Route | Permission | Purpose |
|---|---|---|
| GET `marketplace` | workflows.read | Browse: `q`, `kind`, `category`, `language`, `purpose`, `publisher` (official, community, mine), `sort`, `limit`, `offset`; filter counts |
| GET `marketplace/listings/:id` | workflows.read | Detail: wording, requirements, settings, versions, your installs, your review. `shareCode` opens an unlisted listing |
| GET `marketplace/listings/:id/reviews` | workflows.read | Reviews |
| POST `marketplace/listings/:id/install` | workflows.manage | Install as a draft: `environment`, `name`, `parameters`, `versionId`, `shareCode` |
| GET `marketplace/installs` | workflows.read | What you installed and updates available |
| POST `marketplace/installs/:id/update` | workflows.manage | Install the newest version next to the earlier copy |
| PUT, DELETE `marketplace/listings/:id/review` | workflows.manage | Your review |
| POST `marketplace/listings/:id/report` | workflows.manage | Report |
| GET `marketplace/mine` | marketplace.publish | Your listings with versions |
| POST `marketplace/check` | marketplace.publish | What would be shared, without sharing |
| POST `marketplace/listings` | marketplace.publish | Share a workflow or a language of prompts |
| POST `marketplace/listings/:id/versions`, `delist`, `relist` | marketplace.publish | New version; take down; put back |
| GET `/admin/marketplace/queue`, `listings`, `listings/:id`, `reports` | platform.marketplace.manage | Review views |
| POST `/admin/marketplace/listings/:id/versions/:versionId/decision`, `delist`, `restore`, `feature`; `reviews/:id/hide`; `reports/:id/resolve` | platform.marketplace.manage | Decisions |

## Data (migration `0011_marketplace_languages`)

| Table | Purpose |
|---|---|
| marketplace_listings | One listing: words, category, languages, visibility, status, counts, rating sums. Not tenant owned (shared catalogue); the application decides who may change a row |
| marketplace_versions | Immutable versions: the portable definition, settings, requirements, scan result, hash |
| marketplace_installs | What a workspace installed (version, environment, the workflow or prompts created). Tenant owned, row-level security |
| marketplace_reviews, marketplace_reports | Reviews and reports. Tenant owned; visible reviews are readable by every workspace |

## Not done

- No paid listings and no revenue share (D8-41). This needs a payment arrangement and tax and legal terms.
- No automatic trust: a community listing is reviewed by people reading wording, not by a machine. The private-data scan is cautious pattern matching and misses anything it has no pattern for.
- Installing from a listing never copies a workspace's message templates, segments or connectors; the installer supplies their own.
- Migration 0011 has not run against PostgreSQL (no network here). Screens were rendered in Node against the real API; a Playwright run (`tests/e2e/marketplace.test.mjs`) has not been done.
