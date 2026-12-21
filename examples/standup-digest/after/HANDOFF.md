# standup-digest: handoff guide

<!-- Rendered from handoff.json by vibe-handoff. Change handoff.json and run `vibe-handoff render`. -->

**What it does:** Turns your open Jira tickets into a short standup digest and posts it to Slack.

**Who it is for:** Anyone on the Ops team who writes a daily standup update from their Jira tickets.

**Not for:** People whose work is not tracked in the Ops Jira project. The digest will come out empty.

**Where it stands:** supported, team tool, last recorded run by a teammate: pass, Omar Haddad (example) on 2026-12-21. Run `vibe-handoff check` for the current verdict.

## Try it

1. Get the code and open a terminal in its folder.
2. `cp .env.example .env  # then fill in your own values`
3. Run it: `node digest.js --dry-run`

**A safe first run, as described by the owner:**

```
node digest.js --sample
```

You should see: Standup digest for 3 tickets
Sample input: `fixtures/tickets.sample.json`

## What you need before you start

| You need | What it is | How to get it | Minimum scope | Who approves |
| --- | --- | --- | --- | --- |
| `JIRA_BASE_URL` | The address of your Jira site, for example https://acme-team.atlassian.net | Copy it from your browser when Jira is open. | Not a secret | Nobody |
| `JIRA_TOKEN` | Your personal Jira API token | Create one in your Atlassian account settings, under Security, API tokens. | Read access to the Ops project is enough | Nobody. It is your own token. |
| `SLACK_WEBHOOK_URL` | An incoming webhook for the channel your standup goes to | Ask in the ops-tools channel for a webhook to your team channel. | One channel | The Slack workspace admin on duty |

Use your own credentials. Do not borrow the owner's.

## What it touches

- **Data sensitivity:** internal
- **Reads:** Your open Jira tickets: key, title and status
- **Changes or sends:** Posts one message to the Slack channel behind your webhook. Nothing in Jira is changed.
- **Outside services:**
  - `your Jira site (JIRA_BASE_URL)`: Your token goes in. Ticket keys, titles and statuses come back.
  - `hooks.slack.com`: The digest text: ticket keys, titles and statuses.
- **Check by hand:** Read the printed digest before you post. Run with --dry-run first.

## Known limits

- Only tickets assigned to you. Tickets you watch or review are left out.
- Jira Cloud only. It was never tried against Jira Server.

## Who owns it

- **Owner:** Dana Levi (example) (dana@acme.example)
- **Where to ask for help:** The ops-tools channel in Slack
- **Backup:** Noa Peretz (example)
- **If the owner leaves:** Noa takes it over. If nobody uses it for a quarter it gets archived.
- **Next review:** 2027-06-01

## Stopping

- **Give back access:** Delete your Jira API token in your Atlassian account settings, and remove your Slack webhook in the Slack app settings.
- **Undo what it did:** Delete the posted message in Slack. Nothing else is changed.
- **Delete its data:** The tool stores nothing.

## Runs recorded by other people

| Who | When | Commit | Machine | Result | How | Needed the owner | Got own access | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Omar Haddad (example) | 2026-12-21 | 3f64970fb5eb | linux 6.18.44-fc-v3140, node v22.24.0 | pass | ran the safe first run | no | yes | Example receipt, recorded when this demo was built. |

Tried it yourself? Add your run, pass or fail:

```
npx -y github:yontanbe/vibe-handoff receipt --by "Your Name" --run --needed-owner no
```

Say `--needed-owner yes` if you had to ask the owner for help. That is the most useful thing a receipt can tell the next person.

<!-- handoff:notes Anything below this line is yours and is kept when the guide is rendered again. -->
