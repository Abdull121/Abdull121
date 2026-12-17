// Fetch public GitHub data for the profile cards -> profile/data/github.json
// With GITHUB_TOKEN: GitHub GraphQL API (used by the daily Action).
// Without a token: public contribution pages + REST API (handy locally).
import { mkdir, readFile, writeFile } from "node:fs/promises";

const root = new URL("./", import.meta.url);
const config = JSON.parse(await readFile(new URL("config.json", root), "utf8"));
const login = config.username;
const token = process.env.GITHUB_TOKEN;
const headers = {
  "User-Agent": `${login}-profile-cards`,
  Accept: "application/vnd.github+json",
  ...(token ? { Authorization: `bearer ${token}` } : {}),
};

async function getJSON(url, init = {}) {
  const res = await fetch(url, { ...init, headers: { ...headers, ...init.headers } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return res.json();
}

async function graphql(query, variables) {
  const body = await getJSON("https://api.github.com/graphql", {
    method: "POST",
    body: JSON.stringify({ query, variables }),
  });
  if (body.errors) throw new Error(JSON.stringify(body.errors));
  return body.data;
}

function addLanguages(totals, edges) {
  for (const { size, node } of edges) {
    totals[node.name] ??= { size: 0, color: node.color };
    totals[node.name].size += size;
  }
}

async function viaGraphQL() {
  const base = await graphql(
    `query($login: String!) {
      user(login: $login) {
        createdAt
        followers { totalCount }
        pullRequests { totalCount }
        issues { totalCount }
        contributionsCollection { contributionYears }
        repositories(ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, first: 100) {
          totalCount
          nodes {
            stargazerCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges { size node { name color } }
            }
          }
        }
      }
    }`,
    { login },
  );
  const user = base.user;
  const days = [];
  let commits = 0;
  for (const year of user.contributionsCollection.contributionYears) {
    const data = await graphql(
      `query($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) {
          contributionsCollection(from: $from, to: $to) {
            totalCommitContributions
            restrictedContributionsCount
            contributionCalendar { weeks { contributionDays { date contributionCount } } }
          }
        }
      }`,
      { login, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
    );
    const c = data.user.contributionsCollection;
    commits += c.totalCommitContributions;
    for (const w of c.contributionCalendar.weeks)
      for (const d of w.contributionDays) days.push({ date: d.date, count: d.contributionCount });
  }
  const languages = {};
  let stars = 0;
  for (const repo of user.repositories.nodes) {
    stars += repo.stargazerCount;
    addLanguages(languages, repo.languages.edges);
  }
  return {
    source: "graphql",
    commits,
    pullRequests: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: user.repositories.totalCount,
    followers: user.followers.totalCount,
    languages,
    days,
  };
}

async function publicCalendar(year) {
  const res = await fetch(
    `https://github.com/users/${login}/contributions?from=${year}-01-01&to=${year}-12-31`,
    { headers: { "User-Agent": headers["User-Agent"] } },
  );
  if (!res.ok) throw new Error(`calendar ${year}: ${res.status}`);
  const html = await res.text();
  const ids = new Map();
  for (const m of html.matchAll(/data-date="(\d{4}-\d{2}-\d{2})"[^>]*id="([^"]+)"/g)) ids.set(m[2], m[1]);
  const counts = new Map();
  for (const m of html.matchAll(/<tool-tip[^>]*for="([^"]+)"[^>]*>([^<]*)<\/tool-tip>/g)) {
    const date = ids.get(m[1]);
    if (!date) continue;
    const n = /^(\d[\d,]*) contribution/.exec(m[2].trim());
    counts.set(date, n ? Number(n[1].replace(/,/g, "")) : 0);
  }
  return [...counts].map(([date, count]) => ({ date, count }));
}

async function viaPublic() {
  const user = await getJSON(`https://api.github.com/users/${login}`);
  const repos = (await getJSON(`https://api.github.com/users/${login}/repos?per_page=100&type=owner`))
    .filter((r) => !r.fork);
  const languages = {};
  let stars = 0;
  for (const repo of repos) {
    stars += repo.stargazers_count;
    const langs = await getJSON(repo.languages_url);
    for (const [name, size] of Object.entries(langs)) {
      languages[name] ??= { size: 0, color: null };
      languages[name].size += size;
    }
  }
  const search = async (q) =>
    (await getJSON(`https://api.github.com/search/issues?q=${encodeURIComponent(q)}&per_page=1`)).total_count;
  const pullRequests = await search(`author:${login} type:pr`);
  const issues = await search(`author:${login} type:issue`);
  const commits = (
    await getJSON(`https://api.github.com/search/commits?q=${encodeURIComponent(`author:${login}`)}&per_page=1`)
  ).total_count;
  const firstYear = new Date(user.created_at).getUTCFullYear();
  const days = [];
  for (let y = firstYear; y <= new Date().getUTCFullYear(); y++) days.push(...(await publicCalendar(y)));
  return {
    source: "public",
    commits,
    pullRequests,
    issues,
    stars,
    repos: repos.length,
    followers: user.followers,
    languages,
    days,
  };
}

let data;
try {
  data = token ? await viaGraphQL() : await viaPublic();
} catch (err) {
  console.error(`Fetch failed (${err.message}).`);
  try {
    if (!token) throw err;
    console.error("Retrying with public pages...");
    data = await viaPublic();
  } catch (err2) {
    console.error(`Could not fetch GitHub data (${err2.message}). No data written.`);
    process.exit(0);
  }
}
const today = new Date().toISOString().slice(0, 10);
data.days = data.days.filter((d) => d.date <= today).sort((a, b) => a.date.localeCompare(b.date));
data.fetchedAt = new Date().toISOString();
await mkdir(new URL("data/", root), { recursive: true });
await writeFile(new URL("data/github.json", root), JSON.stringify(data, null, 2));
console.log(
  `Saved ${data.source} data: ${data.days.length} days, ${data.commits} commits, ${data.pullRequests} PRs, ${Object.keys(data.languages).length} languages.`,
);
