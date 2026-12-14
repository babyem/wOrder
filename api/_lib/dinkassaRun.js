// api/_lib/dinkassaRun.js — trigger the dinkassa GitHub Action from inside wOrder.
// Served as POST /api/dinkassa (kept out of api/ root: the Vercel Hobby plan allows
// at most 12 functions per deployment). Admin JWT required. Dispatches the workflow_dispatch event with an optional date.
//
// Env: GH_DISPATCH_TOKEN (PAT with Actions: read/write on the repo),
//      optional GITHUB_REPO (default "babyem/wOrder"), GH_WORKFLOW_FILE (default file).

import { getUserFromJwt } from "./supabaseAdmin.js";

function getBearer(req) {
  const h = req.headers.authorization || req.headers.Authorization || "";
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1] : null;
}

export async function runDinkassaWorkflow(req, res) {
  const user = await getUserFromJwt(getBearer(req));
  if (!user) return res.status(401).json({ error: "Unauthorized" });

  const token = process.env.GH_DISPATCH_TOKEN;
  if (!token) return res.status(500).json({ error: "GH_DISPATCH_TOKEN saknas i miljövariabler" });
  const repo = process.env.GITHUB_REPO || "babyem/wOrder";
  const workflow = process.env.GH_WORKFLOW_FILE || "dinkassa-fortnox.yml";

  const { from, to, date } = req.body || {};
  const start = from || date; // accept legacy 'date' too
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  const inputs = {};
  if (start) {
    if (!ymd.test(start)) return res.status(400).json({ error: "from måste vara YYYY-MM-DD" });
    inputs.from = start;
    if (to) {
      if (!ymd.test(to)) return res.status(400).json({ error: "to måste vara YYYY-MM-DD" });
      inputs.to = to;
    }
  }

  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "wOrder",
      },
      body: JSON.stringify({ ref: "main", inputs }),
    });
    if (r.status === 204) return res.status(200).json({ triggered: true, from: start || "yesterday", to: to || start || "" });
    const t = await r.text();
    return res.status(500).json({ error: `GitHub dispatch ${r.status}: ${t.slice(0, 200)}` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
