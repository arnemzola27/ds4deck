(function () {
  const PANEL_ID = "ds4-phase3-panel";
  let currentView = "dashboard";
  let pollTimer = null;

  function activeMac() {
    const sel = document.getElementById("controller-select") || document.querySelector("select");
    return sel ? sel.value : null;
  }

  function call(method, ...args) {
    return window.DS4Bridge ? window.DS4Bridge.call(method, ...args) : Promise.resolve({ ok: false });
  }

  function ensurePanel() {
    let el = document.getElementById(PANEL_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = PANEL_ID;
      el.style.cssText =
        "margin:14px 0;padding:16px;border-radius:10px;background:#181d23;border:1px solid #2b323c;color:#e6ebf0;font-size:13px;";
      const main = document.querySelector("main") || document.querySelector(".content") || document.body;
      main.appendChild(el);
    }
    return el;
  }

  function stopPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function badge(v) {
    const col = v === "PASS" ? "#3fb950" : v === "WARN" ? "#d29922" : v === "FAIL" ? "#f85149" : "#8b949e";
    return `<span style="color:${col};font-weight:600">${v || "PENDING"}</span>`;
  }

  function renderHealth(el) {
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <strong style="font-size:15px">Live Health &amp; Drift Diagnostics</strong>
        <div style="display:flex;gap:8px">
          <button id="p3-diag-start" class="btn">Start Session</button>
          <button id="p3-diag-drift" class="btn">Capture Drift (Hands Off)</button>
          <button id="p3-diag-stop" class="btn">Stop &amp; Save</button>
        </div>
      </div>
      <div id="p3-diag-out" style="color:#9aa4b2">Click <b>Start Session</b> to track stick drift, circularity, L2/R2 range, and polling rate.</div>
    `;
    const out = el.querySelector("#p3-diag-out");
    el.querySelector("#p3-diag-start").onclick = async () => {
      await call("start_diagnostics", false);
      stopPoll();
      pollTimer = setInterval(async () => {
        const res = await call("get_diagnostics");
        if (!res || !res.ok) return;
        const d = res.data;
        out.innerHTML = `
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px">
            <div><strong>Drift L / R</strong><br>${d.drift.l.driftPct}% / ${d.drift.r.driftPct}% (${badge(d.drift.verdict)})</div>
            <div><strong>Circularity L / R</strong><br>${d.circularityL.errorPct}% / ${d.circularityR.errorPct}% (${d.circularityL.coveragePct}%/${d.circularityR.coveragePct}%)</div>
            <div><strong>Triggers L2 / R2</strong><br>${d.triggerL.max}/255 &middot; ${d.triggerR.max}/255</div>
            <div><strong>Buttons Seen</strong><br>${d.buttons.count}/${d.buttons.total} (${badge(d.buttons.verdict)})</div>
            <div><strong>Polling</strong><br>${d.polling.avgHz} Hz &middot; ${d.polling.jitterMs} ms jitter &middot; ${d.polling.drops} drops</div>
            <div><strong>Identity</strong><br>${badge(d.identity.verdict)} &middot; ${d.identity.note}</div>
          </div>`;
      }, 300);
    };
    el.querySelector("#p3-diag-drift").onclick = () => call("set_diag_drift_capture", true);
    el.querySelector("#p3-diag-stop").onclick = async () => {
      stopPoll();
      const res = await call("stop_diagnostics", true);
      if (res && res.ok) out.innerHTML += `<div style="margin-top:8px;color:#3fb950">Saved report #${res.reportId ?? "demo"}.</div>`;
    };
  }

  function renderWizard(el) {
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <strong style="font-size:15px">60-Second Buyer Check Wizard</strong>
        <div style="display:flex;gap:8px">
          <button id="p3-wiz-start" class="btn">Start 60s Check</button>
          <button id="p3-wiz-stop" class="btn">Finish &amp; Save</button>
        </div>
      </div>
      <div id="p3-wiz-out" style="color:#9aa4b2">Keep both sticks untouched for the first 3 seconds, then rotate sticks, pull L2/R2, press every button, and swipe the touchpad.</div>
    `;
    const out = el.querySelector("#p3-wiz-out");
    el.querySelector("#p3-wiz-start").onclick = async () => {
      await call("start_buyer_check", 60);
      stopPoll();
      pollTimer = setInterval(async () => {
        const res = await call("get_buyer_check");
        if (!res || !res.ok) return;
        const s = res.data;
        out.innerHTML = `
          <div style="margin-bottom:8px"><strong>${s.remainingSec}s left</strong> &middot; ${s.instruction} &middot; Overall: ${badge(s.verdict)}</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
            <div>Identity: ${badge(s.identity.verdict)}</div>
            <div>Drift: ${badge(s.drift.verdict)} (${s.drift.l.driftPct}% / ${s.drift.r.driftPct}%)</div>
            <div>Buttons: ${s.buttons.count}/${s.buttons.total} ${badge(s.buttons.verdict)}</div>
            <div>Circ L: ${s.circularityL.errorPct}% (${s.circularityL.coveragePct}%)</div>
            <div>Circ R: ${s.circularityR.errorPct}% (${s.circularityR.coveragePct}%)</div>
            <div>Polling: ${s.polling.avgHz} Hz ${badge(s.polling.verdict)}</div>
          </div>`;
        if (s.finished) stopPoll();
      }, 300);
    };
    el.querySelector("#p3-wiz-stop").onclick = async () => {
      stopPoll();
      const res = await call("stop_buyer_check", true);
      if (res && res.ok) out.innerHTML += `<div style="margin-top:8px;color:#3fb950">Buyer check saved (report #${res.reportId ?? "demo"}).</div>`;
    };
  }

  async function renderCalibrate(el) {
    const mac = activeMac();
    const sw = await call("get_sw_calibration", mac);
    const cal = (sw && sw.calibration) || { centerOffset: { lx: 0, ly: 0, rx: 0, ry: 0 }, innerDeadzone: { l: 0.04, r: 0.04 }, outerDeadzone: { l: 0.98, r: 0.98 } };
    const backups = (await call("list_calibration_backups", mac)) || [];
    const syncGateBadges = (bakList, swCfg) => {
      const gBak = document.getElementById("g-bak");
      if (gBak) {
        if (bakList && bakList.length > 0) {
          gBak.className = "badge badge-ok";
          gBak.textContent = `Saved (${bakList.length})`;
        } else {
          gBak.className = "badge badge-warn";
          gBak.textContent = "Backup Recommended";
        }
      }
      const gRam = document.getElementById("g-ram");
      if (gRam && swCfg && swCfg.centerOffset) {
        const co = swCfg.centerOffset;
        const hasOffset = co.lx || co.ly || co.rx || co.ry;
        gRam.className = "badge badge-ok";
        gRam.textContent = hasOffset ? "Active (Custom Offset)" : "Active (Software Safe Mode)";
      }
    };
    syncGateBadges(backups, cal);
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <strong style="font-size:15px">Stick Calibration &amp; Read-Only Hardware Backup</strong>
        <button id="p3-bak-btn" class="btn">Backup Hardware Calibration</button>
      </div>
      <div style="color:#9aa4b2;margin-bottom:10px">Hardware flash writes are disabled for safety. Use read-only backups and software deadzone/centering profiles below.</div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:10px">
        <label>LX offset <input id="cal-lx" type="number" min="-30" max="30" value="${cal.centerOffset.lx}" style="width:60px"></label>
        <label>LY offset <input id="cal-ly" type="number" min="-30" max="30" value="${cal.centerOffset.ly}" style="width:60px"></label>
        <label>RX offset <input id="cal-rx" type="number" min="-30" max="30" value="${cal.centerOffset.rx}" style="width:60px"></label>
        <label>RY offset <input id="cal-ry" type="number" min="-30" max="30" value="${cal.centerOffset.ry}" style="width:60px"></label>
        <label>L deadzone <input id="cal-idl" type="number" step="0.01" min="0" max="0.25" value="${cal.innerDeadzone.l}" style="width:60px"></label>
        <label>R deadzone <input id="cal-idr" type="number" step="0.01" min="0" max="0.25" value="${cal.innerDeadzone.r}" style="width:60px"></label>
      </div>
      <button id="p3-cal-save" class="btn">Save Software Calibration</button>
      <div id="p3-cal-msg" style="margin-top:8px;color:#3fb950"></div>
      <div style="margin-top:12px"><strong>Saved Backups (${backups.length})</strong><br><span style="color:#9aa4b2">${backups.slice(0, 5).map(b => `${b.createdUtc} (${b.reportId}, ${b.length}B)`).join("<br>") || "None yet."}</span></div>
    `;
    const msg = el.querySelector("#p3-cal-msg");
    el.querySelector("#p3-bak-btn").onclick = async () => {
      const r = await call("backup_calibration", activeMac());
      msg.textContent = r && r.ok ? `Backup saved: ${r.path}` : `Error: ${(r && r.error) || "failed"}`;
      if (r && r.ok) {
        const updated = (await call("list_calibration_backups", activeMac())) || [];
        syncGateBadges(updated, cal);
      }
    };
    el.querySelector("#p3-cal-save").onclick = async () => {
      const cfg = {
        centerOffset: {
          lx: Number(el.querySelector("#cal-lx").value),
          ly: Number(el.querySelector("#cal-ly").value),
          rx: Number(el.querySelector("#cal-rx").value),
          ry: Number(el.querySelector("#cal-ry").value),
        },
        innerDeadzone: {
          l: Number(el.querySelector("#cal-idl").value),
          r: Number(el.querySelector("#cal-idr").value),
        },
        outerDeadzone: cal.outerDeadzone,
      };
      const r = await call("save_sw_calibration", activeMac(), cfg);
      msg.textContent = r && r.ok ? `Saved software calibration to ${r.path}` : "Failed to save calibration.";
    };
  }

  async function renderHistory(el) {
    const rows = (await call("get_history", null, 30)) || [];
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <strong style="font-size:15px">Saved Diagnostic History (SQLite)</strong>
        <button id="p3-hist-refresh" class="btn">Refresh</button>
      </div>
      ${rows.length ? `<table style="width:100%;border-collapse:collapse;font-size:12px">
        <tr style="text-align:left;color:#9aa4b2;border-bottom:1px solid #2b323c"><th>#</th><th>Date (UTC)</th><th>Kind</th><th>Verdict</th><th>Controller</th><th>Transport</th></tr>
        ${rows.map(r => `<tr style="border-bottom:1px solid #232931"><td>${r.id}</td><td>${r.createdAt.slice(0, 19)}</td><td>${r.kind}</td><td>${badge(r.verdict)}</td><td>${r.name}</td><td>${r.transport}</td></tr>`).join("")}
      </table>` : `<div style="color:#9aa4b2">No saved reports yet. Run a Health session or 60s Buyer Check first.</div>`}
    `;
    el.querySelector("#p3-hist-refresh").onclick = () => renderHistory(el);
  }


  async function renderProfiles(el) {
    const items = (await call("list_profiles")) || [];
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <strong style="font-size:15px">Software Profiles &amp; Credits</strong>
        <button id="p4-prof-refresh" class="btn">Refresh</button>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:12px">
        <input id="p4-prof-name" placeholder="Profile name (e.g. FPS Low Deadzone)" style="flex:1;padding:6px 8px;border-radius:6px;background:#111417;border:1px solid #2b323c;color:#e6ebf0">
        <button id="p4-prof-save" class="btn">Save Current Settings</button>
      </div>
      <div style="display:grid;gap:8px">
        ${items.map(pr => `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:8px;background:#111417;border:1px solid #232931">
            <div>
              <strong>${pr.name}</strong>
              <span style="color:#8b949e;margin-left:8px;font-size:12px">${pr.lightbar?.mode || "solid"} &middot; DZ L:${pr.calibration?.innerDeadzone?.l ?? 0.04} R:${pr.calibration?.innerDeadzone?.r ?? 0.04}</span>
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn p4-apply" data-slug="${pr.slug}">Apply</button>
              ${pr.slug !== "default" ? `<button class="btn p4-del" data-slug="${pr.slug}">Delete</button>` : ""}
            </div>
          </div>`).join("")}
      </div>
      <div id="p4-prof-msg" style="margin-top:8px;color:#3fb950"></div>
      <div style="margin-top:14px;padding-top:10px;border-top:1px solid #232931;color:#8b949e;font-size:12px">
        <strong>Ds4Deck</strong> &mdash; Credits to <strong>Andrew Zein (Arnem27)</strong>.
      </div>
    `;
    const msg = el.querySelector("#p4-prof-msg");
    el.querySelector("#p4-prof-refresh").onclick = () => renderProfiles(el);
    el.querySelector("#p4-prof-save").onclick = async () => {
      const name = el.querySelector("#p4-prof-name").value.trim() || "Custom";
      const led = window.DS4Bridge && window.DS4Bridge.getLedState ? window.DS4Bridge.getLedState() : undefined;
      const calRes = await call("get_sw_calibration", activeMac());
      const res = await call("save_profile", name, { lightbar: led, calibration: calRes?.calibration });
      if (res && res.ok) renderProfiles(el);
      else msg.textContent = "Failed to save profile.";
    };
    el.querySelectorAll(".p4-apply").forEach((b) => {
      b.onclick = async () => {
        const res = await call("apply_profile", b.dataset.slug, activeMac());
        msg.textContent = res && res.ok ? `Applied profile: ${res.applied}` : "Failed to apply profile.";
      };
    });
    el.querySelectorAll(".p4-del").forEach((b) => {
      b.onclick = async () => {
        await call("delete_profile", b.dataset.slug);
        renderProfiles(el);
      };
    });
  }

  function updateView(view) {
    currentView = view;
    stopPoll();
    const el = ensurePanel();
    if (view === "health") { el.style.display = "block"; renderHealth(el); }
    else if (view === "wizard") { el.style.display = "block"; renderWizard(el); }
    else if (view === "calibrate") { el.style.display = "block"; renderCalibrate(el); }
    else if (view === "compare") { el.style.display = "block"; renderHistory(el); }
    else if (view === "profiles") { el.style.display = "block"; renderProfiles(el); }
    else { el.style.display = "none"; }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const nav = document.getElementById("sidebar-nav");
    if (!nav) return;
    nav.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-view]");
      if (btn) updateView(btn.dataset.view);
    });
  });
})();
