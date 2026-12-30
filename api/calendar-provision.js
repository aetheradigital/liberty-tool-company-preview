// Creates LTC's Cal.com teams, meetings, workflows and webhook from calendar-blueprint.js.
// Idempotent: anything that already exists (matched by slug or name) is left alone, except renames:
// a meeting or workflow whose blueprint has `was` is renamed in place, and descriptions still using the old word are updated.
//
// Run on Render by setting CAL_PROVISION=check (report only) or CAL_PROVISION=apply,
// then read the "[provision]" lines in the logs. Set it back to "off" afterwards.

const BP = require("./calendar-blueprint");

const OLD_WORD = /ambassador/i; // the affiliate program's name before Dec 30, 2026

const V = {
  eventTypes: "2026-06-12",
  workflows: "2026-09-22",
};

// Some list endpoints accept ?take=, some reject unknown params; try with, then without.
async function getList(cal, path, version) {
  try {
    return list(await cal(`${path}?take=250`, { version }));
  } catch (e) {
    if (e.status !== 400) throw e;
    return list(await cal(path, { version }));
  }
}

function list(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.data)) return data.data;
  if (data && data.data && Array.isArray(data.data.items)) return data.data.items;
  return [];
}

async function provision(cal, { mode = "check", webhookUrl, webhookSecret, log = console.log } = {}) {
  const apply = mode === "apply";
  const report = { mode, teams: {}, meetings: {}, workflows: {}, webhook: null, errors: [] };
  const fail = (what, e) => {
    report.errors.push(`${what}: ${e.message}`);
    log(`[provision] FAILED ${what}: ${e.message}`);
  };

  // Who is the key, and which org?
  const me = (await cal("/me", {})).data || {};
  const orgId = me.organizationId || (me.organization && me.organization.id);
  log(`[provision] key owner: ${me.username || me.email} (user ${me.id}), org ${orgId || "NONE"}`);
  if (!orgId) throw new Error("The API key's user is not in a Cal.com organization");
  report.orgId = orgId;
  report.userId = me.id;

  // Who leads the calls, and who comes off every team
  let hosts = [];
  let removeUsers = [];
  try {
    const users = await getList(cal, `/organizations/${orgId}/users`);
    const uname = (u) => [u.username, u.profile && u.profile.username, u.email, (u.email || "").split("@")[0]].filter(Boolean).map((x) => String(x).toLowerCase());
    hosts = BP.DEFAULT_HOSTS.map((h) => users.find((u) => uname(u).includes(h.toLowerCase()))).filter(Boolean);
    removeUsers = BP.REMOVE_HOSTS.map((h) => users.find((u) => uname(u).includes(h.toLowerCase()))).filter(Boolean)
      .filter((u) => !hosts.find((x) => x.id === u.id));
    if (removeUsers.length) log(`[provision] to remove from teams: ${removeUsers.map((u) => `${u.username || u.email} (${u.id})`).join(", ")}`);
    const missing = BP.DEFAULT_HOSTS.filter((h) => !hosts.find((u) => uname(u).includes(h.toLowerCase())));
    log(`[provision] hosts: ${hosts.map((u) => `${u.username || u.email} (${u.id})`).join(", ") || "none found"}${missing.length ? `; not in org: ${missing.join(", ")}` : ""}`);
  } catch (e) {
    fail("list org users", e);
  }
  const hostIds = hosts.map((u) => u.id);
  report.hosts = hostIds;
  // Keep the key's account off the teams unless it is one of the hosts (or no host was found)
  const addCreator = !hostIds.length || hostIds.includes(me.id);

  // Teams
  let teams;
  try {
    teams = await getList(cal, `/organizations/${orgId}/teams`);
  } catch (e) {
    throw new Error(`Can't list org teams (the key needs org owner/admin): ${e.message}`);
  }
  for (const t of BP.TEAMS) {
    let team = teams.find((x) => x.slug === t.slug);
    if (!team && apply) {
      try {
        team = (await cal(`/organizations/${orgId}/teams`, {
          method: "POST",
          body: { name: t.name, slug: t.slug, bio: t.bio, timeZone: BP.TZ, hideBookATeamMember: false, addCreatorAsOwner: addCreator },
        })).data;
        log(`[provision] created team ${t.slug} (${team.id})`);
      } catch (e) {
        fail(`team ${t.slug}`, e);
      }
    }
    if (team && OLD_WORD.test(team.bio || "")) {
      if (!apply) log(`[provision] would update the description of team ${t.slug}`);
      else try {
        await cal(`/organizations/${orgId}/teams/${team.id}`, { method: "PATCH", body: { bio: t.bio } });
        log(`[provision] updated the description of team ${t.slug}`);
      } catch (e) { fail(`update team ${t.slug}`, e); }
    }
    report.teams[t.key] = team ? { id: team.id, slug: t.slug, existed: !!teams.find((x) => x.slug === t.slug) } : { missing: true, slug: t.slug };
  }

  // Team members: make sure every placeholder host is on every team
  for (const t of BP.TEAMS) {
    const team = report.teams[t.key];
    if (!team.id || !hostIds.length) continue;
    let members = [];
    try {
      members = await getList(cal, `/organizations/${orgId}/teams/${team.id}/memberships`);
    } catch (e) {
      fail(`list members of ${t.slug}`, e);
      continue;
    }
    team.members = members.map((m) => m.userId);
    team.memberships = members;
    for (const uid of hostIds) {
      if (team.members.includes(uid)) continue;
      if (!apply) { team.addMembers = (team.addMembers || []).concat(uid); continue; }
      try {
        await cal(`/organizations/${orgId}/teams/${team.id}/memberships`, { method: "POST", body: { userId: uid, accepted: true, role: "ADMIN" } });
        team.members.push(uid);
        log(`[provision] added user ${uid} to ${t.slug}`);
      } catch (e) {
        fail(`add user ${uid} to ${t.slug}`, e);
      }
    }
  }

  // Take people off teams (after the leads are on): make a lead the team owner first, then remove
  for (const t of BP.TEAMS) {
    const team = report.teams[t.key];
    if (!team.id || !removeUsers.length) continue;
    let members = [];
    try {
      members = await getList(cal, `/organizations/${orgId}/teams/${team.id}/memberships`);
    } catch (e) {
      fail(`list members of ${t.slug}`, e);
      continue;
    }
    const leaving = members.filter((m) => removeUsers.find((u) => u.id === m.userId));
    team.allMembers = members.map((m) => m.userId);
    if (!leaving.length) continue;
    if (!apply) { team.removeMembers = leaving.map((m) => m.userId); continue; }
    const staying = members.filter((m) => !leaving.includes(m));
    if (!staying.length) { fail(`remove from ${t.slug}`, new Error("nobody else would be left on the team")); continue; }
    if (!staying.some((m) => String(m.role).toUpperCase() === "OWNER")) {
      const lead = staying.find((m) => hostIds.includes(m.userId)) || staying[0];
      try {
        await cal(`/organizations/${orgId}/teams/${team.id}/memberships/${lead.id}`, { method: "PATCH", body: { role: "OWNER", accepted: true } });
        log(`[provision] made user ${lead.userId} owner of ${t.slug}`);
      } catch (e) {
        fail(`make user ${lead.userId} owner of ${t.slug}`, e);
        continue;
      }
    }
    for (const m of leaving) {
      const del = () => cal(`/organizations/${orgId}/teams/${team.id}/memberships/${m.id}`, { method: "DELETE" });
      try {
        try {
          await del();
        } catch (e) {
          // Cal.com won't let the key's own account leave a team it owns: step down to member, then leave
          if (m.userId !== me.id) throw e;
          await cal(`/organizations/${orgId}/teams/${team.id}/memberships/${m.id}`, { method: "PATCH", body: { role: "MEMBER" } });
          await del();
        }
        log(`[provision] removed user ${m.userId} from ${t.slug}`);
      } catch (e) {
        // Still on the team: keep them off every meeting's host list instead
        team.excludeHosts = (team.excludeHosts || []).concat(m.userId);
        log(`[provision] user ${m.userId} stays on ${t.slug} (${e.message}); taking them off its meetings as a host`);
      }
    }
  }

  // Meetings (team event types)
  const eventsByTeam = {};
  for (const t of BP.TEAMS) {
    const team = report.teams[t.key];
    if (!team.id) continue;
    try {
      eventsByTeam[t.key] = await getList(cal, `/organizations/${orgId}/teams/${team.id}/event-types`, V.eventTypes);
    } catch (e) {
      eventsByTeam[t.key] = [];
      fail(`list meetings for ${t.slug}`, e);
    }
  }
  for (const m of BP.MEETINGS) {
    const team = report.teams[m.team];
    let ev = (eventsByTeam[m.team] || []).find((x) => x.slug === m.slug || (m.was && x.slug === m.was));
    const existed = !!ev;
    if (ev && ((m.was && ev.slug === m.was) || OLD_WORD.test(`${ev.title || ""} ${ev.description || ""}`))) {
      if (!apply) log(`[provision] would rename meeting ${m.team}/${ev.slug} to ${m.slug}`);
      else try {
        await cal(`/organizations/${orgId}/teams/${team.id}/event-types/${ev.id}`, { method: "PATCH", version: V.eventTypes, body: { title: m.title, slug: m.slug, description: m.description } });
        log(`[provision] renamed meeting ${m.team}/${ev.slug} to ${m.slug}`);
      } catch (e) { fail(`rename meeting ${ev.slug}`, e); }
    }
    if (!ev && apply && team.id) {
      try {
        ev = (await cal(`/organizations/${orgId}/teams/${team.id}/event-types`, {
          method: "POST",
          version: V.eventTypes,
          body: {
            title: m.title,
            slug: m.slug,
            lengthInMinutes: m.length,
            description: m.description,
            schedulingType: "roundRobin",
            assignAllTeamMembers: true,
            hidden: !!m.hidden,
            locations: m.locations,
            ...BP.COMMON,
          },
        })).data;
        if (Array.isArray(ev)) ev = ev[0];
        log(`[provision] created meeting ${m.team}/${m.slug} (${ev.id})`);
      } catch (e) {
        fail(`meeting ${m.slug}`, e);
      }
    }
    report.meetings[m.key] = ev ? { id: ev.id, team: m.team, slug: m.slug, existed, url: ev.bookingUrl } : { missing: true, team: m.team, slug: m.slug };
  }

  // Meetings in teams where someone must not be booked: explicit hosts = everyone else on the team
  for (const t of BP.TEAMS) {
    const team = report.teams[t.key];
    if (!team.id || !(team.excludeHosts && team.excludeHosts.length)) continue;
    let members = [];
    try {
      members = (await getList(cal, `/organizations/${orgId}/teams/${team.id}/memberships`)).map((m) => m.userId);
    } catch (e) {
      fail(`list members of ${t.slug}`, e);
      continue;
    }
    const hostsFor = members.filter((u) => !team.excludeHosts.includes(u));
    if (!hostsFor.length) { fail(`hosts for ${t.slug}`, new Error("nobody left to host")); continue; }
    for (const m of BP.MEETINGS.filter((x) => x.team === t.key)) {
      const ev = report.meetings[m.key];
      if (!ev || !ev.id) continue;
      if (!apply) { ev.setHosts = hostsFor; continue; }
      try {
        await cal(`/organizations/${orgId}/teams/${team.id}/event-types/${ev.id}`, {
          method: "PATCH",
          version: V.eventTypes,
          body: { assignAllTeamMembers: false, hosts: hostsFor.map((userId) => ({ userId, mandatory: false, priority: "medium" })) },
        });
        log(`[provision] ${t.slug}/${m.slug}: hosts set to ${hostsFor.join(", ")}`);
      } catch (e) {
        fail(`set hosts on ${m.slug}`, e);
      }
    }
  }

  // Workflows (per team)
  for (const t of BP.TEAMS) {
    const team = report.teams[t.key];
    const wanted = BP.WORKFLOWS[t.key] || [];
    report.workflows[t.key] = {};
    if (!team.id) continue;
    let existing = [];
    try {
      existing = await getList(cal, `/organizations/${orgId}/teams/${team.id}/workflows`, V.workflows);
    } catch (e) {
      fail(`list workflows for ${t.slug}`, e);
    }
    const teamMeetingIds = BP.MEETINGS.filter((m) => m.team === t.key)
      .map((m) => report.meetings[m.key] && report.meetings[m.key].id)
      .filter(Boolean);
    for (const w of wanted) {
      const have = existing.find((x) => x.name === w.name) || (w.was && existing.find((x) => x.name === w.was));
      if (have) {
        if (w.was && have.name === w.was) {
          if (!apply) log(`[provision] would rename workflow ${w.was} to ${w.name}`);
          else {
            const ids = (w.eventKeys || []).map((k) => report.meetings[k] && report.meetings[k].id).filter(Boolean);
            // Cal.com wants each step's own id when a workflow is changed, and refuses the "custom" template on some triggers.
            const path = `/organizations/${orgId}/teams/${team.id}/workflows/${have.id}`;
            let now = have, err = null;
            try { now = (await cal(path, { version: V.workflows })).data || have; } catch (e) { log(`[provision] couldn't read workflow ${have.id}: ${e.message}`); }
            const old = now.steps || [], withIds = (tpl) => w.steps.map((st, i) => {
              const { skipNoShowAttendees, ...rest } = st;
              return { ...(old[i] && old[i].id ? { id: old[i].id } : {}), ...(tpl ? { ...rest, template: tpl } : st) };
            });
            const activation = { isActiveOnAllEventTypes: false, activeOnEventTypeIds: ids };
            const same = old[0] && old[0].template;
            for (const body of [{ name: w.name, trigger: w.trigger, activation, steps: withIds(null) }, ...[same, "completed", "reminder"].filter(Boolean).map((t) => ({ name: w.name, trigger: w.trigger, activation, steps: withIds(t) }))]) {
              try {
                await cal(path, { method: "PATCH", version: V.workflows, body });
                log(`[provision] renamed workflow ${w.was} to ${w.name} (template: ${body.steps[0].template})`); err = null; break;
              } catch (e) { err = e; log(`[provision] workflow ${have.id} refused: ${e.message} ${JSON.stringify(e.details || "").slice(0, 600)}`); if (e.status && e.status !== 403 && e.status !== 400) break; }
            }
            if (err) fail(`rename workflow ${w.was}`, err);
          }
        }
        report.workflows[t.key][w.name] = { id: have.id, existed: true };
        continue;
      }
      const ids = w.eventKeys
        ? w.eventKeys.map((k) => report.meetings[k] && report.meetings[k].id).filter(Boolean)
        : teamMeetingIds;
      if (!ids.length) {
        report.workflows[t.key][w.name] = { missing: true, reason: "no meetings yet" };
        continue;
      }
      if (!apply) {
        report.workflows[t.key][w.name] = { missing: true };
        continue;
      }
      try {
        const body = {
          name: w.name,
          activation: { isActiveOnAllEventTypes: false, activeOnEventTypeIds: ids },
          trigger: w.trigger,
          steps: w.steps,
        };
        // Cal.com can refuse the "custom" template on some triggers; retry with its built-in
        // template types (our own subject and wording are kept either way).
        const fallback = { eventCancelled: "cancelled", afterEvent: "completed" }[w.trigger.type];
        const variants = [null, fallback, "reminder"].filter((x, i, a) => i === 0 || (x && a.indexOf(x) === i));
        let made = null, lastErr = null, used = null;
        for (const tpl of variants) {
          const tryBody = tpl
            ? { ...body, steps: body.steps.map((st) => { const { skipNoShowAttendees, ...rest } = st; return { ...rest, template: tpl }; }) }
            : body;
          try {
            made = (await cal(`/organizations/${orgId}/teams/${team.id}/workflows`, { method: "POST", version: V.workflows, body: tryBody })).data;
            used = tpl || "as designed";
            break;
          } catch (e) {
            lastErr = e;
            if (e.status && e.status !== 403 && e.status !== 400) break;
          }
        }
        if (!made) throw lastErr;
        report.workflows[t.key][w.name] = { id: made && made.id, template: used };
        log(`[provision] created workflow ${t.slug}: ${w.name} (template: ${used})`);
      } catch (e) {
        report.workflows[t.key][w.name] = { failed: e.message };
        fail(`workflow ${t.slug}: ${w.name}`, e);
      }
    }
  }

  // Booking webhook -> ltc-api
  if (webhookUrl) {
    try {
      const hooks = await getList(cal, `/organizations/${orgId}/webhooks`);
      const have = hooks.find((h) => h.subscriberUrl === webhookUrl);
      if (have) report.webhook = { id: have.id, existed: true };
      else if (apply) {
        const made = (await cal(`/organizations/${orgId}/webhooks`, {
          method: "POST",
          body: { active: true, subscriberUrl: webhookUrl, triggers: BP.WEBHOOK_TRIGGERS, ...(webhookSecret ? { secret: webhookSecret } : {}) },
        })).data;
        report.webhook = { id: made && made.id };
        log(`[provision] created org webhook -> ${webhookUrl}`);
      } else report.webhook = { missing: true };
    } catch (e) {
      fail("webhook", e);
    }
  }

  const count = (o) => Object.values(o).filter((x) => x && x.id).length;
  log(
    `[provision] ${mode} done: teams ${count(report.teams)}/${BP.TEAMS.length}, meetings ${count(report.meetings)}/${BP.MEETINGS.length}, workflows ${Object.values(report.workflows).reduce((n, o) => n + count(o), 0)}/${Object.values(BP.WORKFLOWS).reduce((n, a) => n + a.length, 0)}, errors ${report.errors.length}`
  );
  log(`[provision] meetings ${JSON.stringify(Object.fromEntries(Object.entries(report.meetings).map(([k, v]) => [k, v.id || "missing"])))}`);
  return report;
}

module.exports = { provision, V };
