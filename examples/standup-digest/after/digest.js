// Turns open Jira tickets into a short standup digest and posts it to Slack.
//
//   node digest.js --sample          read the sample file, print, post nothing
//   node digest.js --dry-run         read Jira, print, post nothing
//   node digest.js                   read Jira, print, post to Slack
import fs from 'node:fs';

const args = process.argv.slice(2);
const sample = args.includes('--sample');
const dryRun = sample || args.includes('--dry-run');

function need(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name}. See HANDOFF.md, "What you need before you start".`);
    process.exit(1);
  }
  return v;
}

async function loadTickets() {
  if (sample) {
    return JSON.parse(fs.readFileSync(new URL('./fixtures/tickets.sample.json', import.meta.url), 'utf8'));
  }
  const base = need('JIRA_BASE_URL');
  const token = need('JIRA_TOKEN');
  const res = await fetch(`${base}/rest/api/3/search?jql=assignee=currentUser()%20AND%20statusCategory!=Done`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    console.error(`Jira answered ${res.status}. Check JIRA_BASE_URL and JIRA_TOKEN.`);
    process.exit(1);
  }
  const data = await res.json();
  return data.issues.map((i) => ({ key: i.key, title: i.fields.summary, status: i.fields.status.name }));
}

const tickets = await loadTickets();
const text = [
  `Standup digest for ${tickets.length} tickets`,
  ...tickets.map((t) => `- ${t.key} ${t.title} (${t.status})`),
].join('\n');
console.log(text);

if (dryRun) {
  console.log('\nNothing was posted.');
} else {
  const res = await fetch(need('SLACK_WEBHOOK_URL'), { method: 'POST', body: JSON.stringify({ text }) });
  console.log(res.ok ? '\nPosted to Slack.' : `\nSlack answered ${res.status}. Nothing was posted.`);
}
