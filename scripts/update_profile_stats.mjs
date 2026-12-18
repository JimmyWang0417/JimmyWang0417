import { authoredCommits, languagesFor, pages, renderContribution } from "./contributions.mjs";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "node:os";
import fs from "node:fs/promises";

const USER = "JimmyWang0417";
const headers = { Accept: "application/vnd.github+json", "User-Agent": `${USER}-profile-readme` };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

async function json(path, options = {}) {
  const url = `https://api.github.com/${path}`;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { headers, ...options });
    if (response.ok) {
      const data = await response.json();
      if (!data.incomplete_results) return data;
      if (attempt >= 3) throw new Error(`Incomplete search: ${url}`);
      await sleep(5000);
      continue;
    }
    const message = (await response.json().catch(() => ({}))).message ?? response.statusText;
    const limited = response.status === 429 || (response.status === 403 &&
      (response.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(message)));
    const reset = Number(response.headers.get("x-ratelimit-reset")) - Date.now() / 1000;
    const delay = limited ? Math.max(60, Number(response.headers.get("retry-after")), reset + 2) : 5;
    if (attempt >= 3 || delay > 125 || (!limited && response.status < 500)) {
      throw new Error(`${response.status} ${message}: ${url}`);
    }
    console.log(`GitHub API ${response.status}, retrying in ${Math.ceil(delay)}s`);
    await sleep(Math.ceil(delay) * 1000);
  }
}

async function search(query, kind = "issues") {
  const data = await json(`search/${kind}?q=${encodeURIComponent(query + " is:public")}&per_page=1`);
  return data.total_count;
}

async function discussionCount(repo) {
  // Count threads once even when the author replies. Exclude mere mentions.
  const scope = `repo:${repo} is:public`;
  const query = `query($created: String!, $replied: String!, $both: String!) {
    created: search(type: DISCUSSION, query: $created, first: 1) { discussionCount }
    replied: search(type: DISCUSSION, query: $replied, first: 1) { discussionCount }
    both: search(type: DISCUSSION, query: $both, first: 1) { discussionCount }
  }`;
  const variables = {
    created: `${scope} author:${USER}`,
    replied: `${scope} commenter:${USER}`,
    both: `${scope} author:${USER} commenter:${USER}`,
  };
  const { data, errors } = await json("graphql", {
    method: "POST", body: JSON.stringify({ query, variables }),
  });
  if (errors?.length) throw new Error(errors[0].message);
  return data.created.discussionCount + data.replied.discussionCount - data.both.discussionCount;
}

function escape(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

async function yearlyContributions() {
  const response = await fetch(`https://github.com/users/${USER}/contributions`, { headers: { "User-Agent": headers["User-Agent"] } });
  if (!response.ok) throw new Error(`Unable to load contribution calendar: ${response.status}`);
  const html = await response.text();
  const count = html.match(/([\d,]+)\s+contributions?\s+in the last year/i);
  if (!count) throw new Error("Missing contribution calendar count");
  return Number(count[1].replaceAll(",", ""));
}

// Mirrors github-readme-stats/src/calculateRank.js.
function rank({ commits, prs, issues, reviews, stars, followers }) {
  const exponentialCdf = value => 1 - 2 ** -value;
  const logNormalCdf = value => value / (1 + value);
  const percentile = 100 * (1 - (
    2 * exponentialCdf(commits / 1000) +
    3 * exponentialCdf(prs / 50) +
    exponentialCdf(issues / 25) +
    exponentialCdf(reviews / 2) +
    4 * logNormalCdf(stars / 50) +
    logNormalCdf(followers / 10)
  ) / 12);
  const thresholds = [1, 12.5, 25, 37.5, 50, 62.5, 75, 87.5, 100];
  const levels = ["S", "A+", "A", "A-", "B+", "B", "B-", "C+", "C"];
  return { level: levels[thresholds.findIndex(value => percentile <= value)], percentile };
}

const themes = {
  light: {
    bg: "#f5f9fc", border: "#cddde9", title: "#19334c", text: "#29425a", muted: "#52667b",
    accent: "#106d70", peak: "#578bb1", snow: "#c7e8f4", sun: "#ffb940", forest: "#286865",
  },
  dark: {
    bg: "#131d33", border: "#303f5d", title: "#fff3d8", text: "#e1eaf8", muted: "#b0bfd7",
    accent: "#87e1cf", peak: "#596aa1", snow: "#c5c6ee", sun: "#ffedb8", forest: "#335674",
  },
};

function card(theme, title, content) {
  const c = themes[theme];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="402" height="210" viewBox="-6 -6 402 210" role="img" aria-labelledby="title">
  <title id="title">${title}</title>
  <path fill="${c.bg}" stroke="${c.border}" d="M8 .5H382V3.5H386.5V8H389.5V190H386.5V194.5H382V197.5H8V194.5H3.5V190H.5V8H3.5V3.5H8Z"/>
  <g fill="${c.text}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" font-size="14">
    <text x="20" y="33" font-size="18" font-weight="700" fill="${c.title}">${title}</text>
    ${content}
  </g>
</svg>\n`;
}

function statsSvg(theme, data) {
  const c = themes[theme];
  const metrics = [
    ["Commits", data.commits], ["Pull requests", data.prs],
    ["Issues", data.issues], ["Stars earned", data.stars],
  ];
  const rows = metrics.map(([label, value], i) => {
    const x = 20 + (i % 2) * 190;
    const y = 110 + Math.floor(i / 2) * 28;
    return `<text x="${x}" y="${y}">${label}</text>
    <text x="${x + 160}" y="${y}" text-anchor="end" font-weight="700">${value.toLocaleString("en-US")}</text>`;
  }).join("\n    ");

  return card(theme, "Contributions", `<g shape-rendering="crispEdges" transform="translate(278 16) scale(2)">
      <path fill="${c.sun}" d="M28 0h5v1h2v2h1v5h-1v2h-2v1h-5v-1h-2V8h-1V3h1V1h2z"/>
      <path fill="${c.peak}" d="M0 25h3v-3h3v-3h3v-3h3v-3h2v-3h3V7h3v3h3v3h2v3h3v3h3v-3h3v-3h3v3h3v3h3v3h3v5H0z"/>
      <path fill="${c.snow}" d="M12 16v-3h2v-3h3V7h3v3h3v3h2v3h-4v-2h-3v3h-3v-2h-1v1z"/>
      <path fill="${c.forest}" d="M0 24h6v-2h7v1h5v1h5v-2h6v-2h5v2h6v2h6v3H0z"/>
    </g>
    <text x="20" y="69" font-size="28" font-weight="700" fill="${c.accent}">${data.yearly.toLocaleString("en-US")}<tspan dx="8" font-size="14" font-weight="400" fill="${c.muted}">in the last year</tspan></text>
    <path stroke="${c.border}" d="M20 84.5H370M20 153.5H370"/>
    ${rows}
    <text x="20" y="179">Activity Grade</text>
    <text x="370" y="179" text-anchor="end" fill="${c.muted}"><tspan font-weight="700" fill="${c.accent}">${data.rank.level}</tspan> · top ${data.rank.percentile.toFixed(1)}%</text>`);
}

function languagesSvg(theme, languages) {
  const c = themes[theme];
  const palette = ["#4988bc", "#e97250", "#e5b039", "#9275d4", "#3ba991", "#8eb74d", "#e477a2", "#4bb9d6"];
  let offset = 0;
  const bar = languages.map(({ ratio }, i) => {
    const width = 350 * ratio / 100;
    const part = `<rect x="${(20 + offset).toFixed(2)}" y="54" width="${width.toFixed(2)}" height="14" fill="${palette[i]}"/>`;
    offset += width;
    return part;
  }).join("\n    ");

  const rows = languages.map(({ name, ratio }, i) => {
    const x = 20 + (i % 2) * 190;
    const y = 100 + Math.floor(i / 2) * 26;
    const percent = ratio < 0.05 ? "&lt;0.1%" : `${ratio.toFixed(1)}%`;
    const label = name.length > 14 ? `${name.slice(0, 13)}…` : name;
    return `<rect x="${x}" y="${y - 10}" width="9" height="9" fill="${palette[i]}"/>
    <text x="${x + 16}" y="${y}">${escape(label)}</text>
    <text x="${x + 160}" y="${y}" fill="${c.muted}" text-anchor="end">${percent}</text>`;
  }).join("\n    ");

  return card(theme, "Most used languages", `<rect x="20" y="54" width="350" height="14" fill="${c.border}"/>
    ${bar}
    ${rows}`);
}

const repos = [];
for await (const repo of pages(json, `users/${USER}/repos?type=owner`)) repos.push(repo);
// github-readme-stats counts stars from all repositories with OWNER affiliation.
const stars = repos.reduce((sum, repo) => sum + repo.stargazers_count, 0);
const profile = await json(`users/${USER}`);
const [yearly, commits, prs, issues, reviews] = await Promise.all([
  yearlyContributions(),
  search(`author:${USER}`, "commits"),
  search(`author:${USER} type:pr`),
  search(`author:${USER} type:issue`),
  search(`reviewed-by:${USER} type:pr`),
]);

let readme = await fs.readFile("README.md", "utf8");
for (const repo of ["yan-xiaoo/XJTUToolBox", "xjtu-dzhz/dzhz"]) {
  let commits = 0;
  for await (const _ of pages(json, `repos/${repo}/commits?author=${USER}`)) commits++;
  const prs = await search(`repo:${repo} author:${USER} is:pr`);
  const issues = await search(`repo:${repo} author:${USER} is:issue`);
  const discussions = await discussionCount(repo);
  readme = renderContribution(readme, repo, USER, { commits, prs, issues, discussions });
}

const history = await authoredCommits(json, USER, repos);
console.log(`Analyzing ${history.size} unique authored commits`);
const languages = await languagesFor(json, history, `${tmpdir()}/profile-languages-v1`);
const data = { yearly, commits, prs, issues, reviews, stars, followers: profile.followers };
data.rank = rank(data);

await fs.writeFile("README.md", readme);
await fs.mkdir("assets", { recursive: true });
for (const theme of ["light", "dark"]) {
  await fs.writeFile(`assets/github-stats-${theme}.svg`, statsSvg(theme, data));
  await fs.writeFile(`assets/top-languages-${theme}.svg`, languagesSvg(theme, languages));
}
console.log(JSON.stringify({ ...data, languages }, null, 2));
