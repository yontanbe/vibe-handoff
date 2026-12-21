// Pulls my open tickets and posts a standup digest to Slack.
import fs from 'node:fs';

const JIRA = 'https://acme-team.atlassian.net';
const FALLBACK_TOKEN = 'jr_9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c';
const token = process.env.JIRA_TOKEN || FALLBACK_TOKEN;

async function loadTickets() {
  if (process.argv.includes('--csv')) {
    const raw = fs.readFileSync('/Users/dana/Downloads/tickets.csv', 'utf8');
    return raw.trim().split('\n').slice(1).map((l) => {
      const [key, title, status] = l.split(',');
      return { key, title, status };
    });
  }
  const res = await fetch(`${JIRA}/rest/api/3/search?jql=assignee=currentUser()`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  return data.issues.map((i) => ({ key: i.key, title: i.fields.summary, status: i.fields.status.name }));
}

const tickets = await loadTickets();
const text = [`Standup digest for ${tickets.length} tickets`, ...tickets.map((t) => `- ${t.key} ${t.title} (${t.status})`)].join('\n');
console.log(text);
await fetch(process.env.SLACK_WEBHOOK_URL, { method: 'POST', body: JSON.stringify({ text }) });
