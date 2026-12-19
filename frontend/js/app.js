(function () {
  const root = document.getElementById("view-root");
  const nav = document.getElementById("sidebar-nav");
  const ctrlSelect = document.getElementById("controller-select");
  const familyBadge = document.getElementById("family-badge");
  const transportBadge = document.getElementById("transport-badge");
  const genuineBadge = document.getElementById("genuine-badge");
  const pollReadout = document.getElementById("poll-readout");
  const batteryPctEl = document.getElementById("battery-pct");
  const batteryFill = document.getElementById("battery-fill");
  const modePill = document.getElementById("mode-pill");
  const toggleSimBtn = document.getElementById("toggle-sim");

  let activeView = "dashboard";
  let viewMode = "3d";
  let gyroEnabled = true;
  const sectorsL = new Float32Array(72);
  const sectorsR = new Float32Array(72);

  function resetCircularity() {
    sectorsL.fill(0);
    sectorsR.fill(0);
  }

  function recordCircularity(sectors, rawX, rawY) {
    const x = (rawX - 128) / 128;
    const y = (rawY - 128) / 128;
    const r = Math.hypot(x, y);
    if (r < 0.7) return;
    let deg = (Math.atan2(y, x) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    const idx = Math.floor(deg / 5) % 72;
    if (r > sectors[idx]) sectors[idx] = Math.min(r, 1.25);
  }

  function drawRadar(canvas, sectors, rawX, rawY) {
    if (!canvas) return 0;
    const ctx = canvas.getContext("2d");
    const w = canvas.width, h = canvas.height;
    const cx = w / 2, cy = h / 2, maxR = w * 0.4;

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = "#2b333c";
    ctx.lineWidth = 1;
    [0.5, 1.0].forEach((s) => {
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * s, 0, Math.PI * 2);
      ctx.stroke();
    });
    ctx.beginPath();
    ctx.moveTo(cx - maxR, cy); ctx.lineTo(cx + maxR, cy);
    ctx.moveTo(cx, cy - maxR); ctx.lineTo(cx, cy + maxR);
    ctx.stroke();

    ctx.beginPath();
    let started = false, sumSqErr = 0, count = 0;
    for (let i = 0; i < 72; i++) {
      const val = sectors[i];
      if (val <= 0) continue;
      sumSqErr += (val - 1.0) ** 2;
      count++;
      const ang = (i * 5 * Math.PI) / 180;
      const px = cx + Math.cos(ang) * val * maxR;
      const py = cy + Math.sin(ang) * val * maxR;
      if (!started) { ctx.moveTo(px, py); started = true; }
      else ctx.lineTo(px, py);
    }
    if (started) {
      ctx.closePath();
      ctx.fillStyle = "rgba(134, 190, 67, 0.22)";
      ctx.strokeStyle = "#86be43";
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
    }

    const dx = cx + ((rawX - 128) / 128) * maxR;
    const dy = cy + ((rawY - 128) / 128) * maxR;
    ctx.beginPath();
    ctx.arc(dx, dy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = "#e6edf3";
    ctx.fill();
    return count > 0 ? Math.sqrt(sumSqErr / count) * 100 : 0;
  }

  function hexToRgb(hex) {
    const clean = hex.replace("#", "");
    return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
  }
  function rgbToHex(r, g, b) {
    return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
  }

  function mountDashboardStage() {
    const stage = document.getElementById("stage-mount");
    if (!stage) return;
    if (window.DS43D && viewMode === "3d") {
      stage.className = "three-stage";
      window.DS43D.mount(stage);
      window.DS43D.setGyroSync(gyroEnabled);
    } else {
      if (window.DS43D) window.DS43D.unmount();
      stage.className = "svg-stage";
      window.DS4SVG.mount(stage);
    }
  }

  function renderView(view) {
    if (activeView === "dashboard" && view !== "dashboard" && window.DS43D) {
      window.DS43D.unmount();
    }
    activeView = view;
    nav.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === view);
    });

    const activeCtrl = window.DS4Bridge.getActiveController();
    const isPS5 = activeCtrl.family === "ds5";

    if (view === "dashboard") {
      root.innerHTML = `
        <div class="view-header">
          <h1>Live Controller Tester</h1>
          <p>Supports DualShock 4 (v1/v2) and DualSense / Edge with interactive 3D inspection, lightbar reflections, triggers, touchpad, and IMU tilt.</p>
        </div>
        <div class="card stage-card">
          <div class="stage-toolbar">
            <span class="muted" id="stage-status">${window.DS43D ? "3D WebGL Ready" : "Loading 3D engine (2D fallback active)..."}</span>
            <div class="stage-controls">
              <button class="tool-btn ${viewMode === "3d" ? "active" : ""}" id="btn-mode-3d">3D View</button>
              <button class="tool-btn ${viewMode === "2d" ? "active" : ""}" id="btn-mode-2d">2D SVG</button>
              <button class="tool-btn ${gyroEnabled ? "active" : ""}" id="btn-gyro-sync">Gyro Tilt</button>
              <button class="tool-btn" id="btn-reset-cam">Reset Camera</button>
              <button class="tool-btn" id="btn-inspect-glb">Inspect .glb</button>
              <button class="tool-btn" id="btn-reload-glb">Reload Models</button>
            </div>
          </div>
          <div id="stage-mount" class="three-stage"></div>
          <div id="glb-inspector" class="inspector-panel" hidden></div>
        </div>
        <div class="grid-4 mt-16">
          <div class="card"><div class="stat-label">Left Stick (LX / LY)</div><div class="stat-val mono" id="stat-ls">128 / 128</div></div>
          <div class="card"><div class="stat-label">Right Stick (RX / RY)</div><div class="stat-val mono" id="stat-rs">128 / 128</div></div>
          <div class="card"><div class="stat-label">Triggers (L2 / R2)</div><div class="stat-val mono" id="stat-trig">0 / 0</div></div>
          <div class="card"><div class="stat-label">Gyro (X / Y / Z)</div><div class="stat-val mono" id="stat-gyro" style="font-size:15px;margin-top:8px;">0 / 0 / 0</div></div>
        </div>
      `;
      document.getElementById("btn-mode-3d").onclick = () => { viewMode = "3d"; renderView("dashboard"); };
      document.getElementById("btn-mode-2d").onclick = () => { viewMode = "2d"; renderView("dashboard"); };
      document.getElementById("btn-gyro-sync").onclick = (e) => {
        gyroEnabled = !gyroEnabled;
        e.currentTarget.classList.toggle("active", gyroEnabled);
        if (window.DS43D) window.DS43D.setGyroSync(gyroEnabled);
      };
      document.getElementById("btn-reset-cam").onclick = () => { if (window.DS43D) window.DS43D.resetCamera(); };
      const renderInspector = () => {
        const panel = document.getElementById("glb-inspector");
        if (!panel || !window.DS43D) return;
        const info = window.DS43D.getLoadedModelInfo();
        const status = document.getElementById("stage-status");
        if (status) {
          status.textContent = info.source === "glb"
            ? `Loaded ${info.fileName} (${Object.keys(info.matched).length} parts auto-rigged)`
            : "Procedural PBR Ready (no .glb in frontend/models/)";
        }
        if (panel.hidden) return;
        if (info.source !== "glb") {
          panel.innerHTML = `<div class="muted">No custom .glb loaded for this controller yet. Place <code>ds4.glb</code> or <code>dualsense.glb</code> in <code>frontend/models/</code> and click <b>Reload Models</b>.</div>`;
          return;
        }
        const mappedSet = new Set(Object.values(info.matched));
        const reverseMap = Object.fromEntries(Object.entries(info.matched).map(([role, name]) => [name, role]));
        panel.innerHTML = `
          <div class="inspector-head">
            <span><b>${info.fileName}</b> — ${info.nodes.length} nodes (green = auto-rigged). Click any chip to flash it in 3D:</span>
            <span class="mono">models/mappings.json</span>
          </div>
          <div class="node-grid">
            ${info.nodes.map((n) => `<button class="node-chip mono ${mappedSet.has(n) ? "mapped" : ""}" data-node="${n.replace(/"/g, "&quot;")}">${n}${reverseMap[n] ? " → " + reverseMap[n] : ""}</button>`).join("")}
          </div>
        `;
        panel.querySelectorAll(".node-chip").forEach((chip) => {
          chip.onclick = () => window.DS43D.highlightNode(chip.dataset.node);
        });
      };
      document.getElementById("btn-inspect-glb").onclick = () => {
        const panel = document.getElementById("glb-inspector");
        panel.hidden = !panel.hidden;
        renderInspector();
      };
      document.getElementById("btn-reload-glb").onclick = async () => {
        if (window.DS43D) await window.DS43D.reloadCustomModels();
        renderInspector();
      };
      window.addEventListener("ds4deck:modelloaded", renderInspector);
      mountDashboardStage();
      return;
    }

    if (view === "health") {
      root.innerHTML = `
        <div class="view-header">
          <h1>Health, Circularity &amp; Polling</h1>
          <p>72-sector outer ring coverage, trigger linearity, and USB/Bluetooth timing jitter.</p>
        </div>
        <div class="grid-2">
          <div class="card canvas-wrap">
            <h2>Left Stick Circularity</h2>
            <canvas id="canvas-l" width="240" height="240"></canvas>
            <div class="mono" id="err-l">Error: 0.0%</div>
          </div>
          <div class="card canvas-wrap">
            <h2>Right Stick Circularity</h2>
            <canvas id="canvas-r" width="240" height="240"></canvas>
            <div class="mono" id="err-r">Error: 0.0%</div>
          </div>
        </div>
        <div class="grid-2 mt-16">
          <div class="card">
            <h2>Trigger Linearity (0-255)</h2>
            <div class="control-row"><span class="mono">L2</span><div class="meter" style="flex:1;"><div id="bar-l2"></div></div><span class="mono" id="val-l2">0</span></div>
            <div class="control-row"><span class="mono">R2</span><div class="meter" style="flex:1;"><div id="bar-r2"></div></div><span class="mono" id="val-r2">0</span></div>
            <button class="btn-ghost mt-12" id="btn-reset-circ">Reset Circularity Rings</button>
          </div>
          <div class="card">
            <h2>Link Timing &amp; Drops</h2>
            <div class="grid-3">
              <div><div class="stat-label">Polling</div><div class="stat-val mono" id="h-poll">250 Hz</div></div>
              <div><div class="stat-label">Jitter</div><div class="stat-val mono" id="h-jitter">0.14 ms</div></div>
              <div><div class="stat-label">Dropped</div><div class="stat-val mono" id="h-drops">0</div></div>
            </div>
          </div>
        </div>
      `;
      document.getElementById("btn-reset-circ").onclick = resetCircularity;
      return;
    }

    if (view === "lightbar") {
      const led = window.DS4Bridge.getLedState();
      const ds5 = window.DS4Bridge.getDs5State();
      root.innerHTML = `
        <div class="view-header">
          <h1>Lightbar, Rumble &amp; DualSense Haptics</h1>
          <p>Live changes update the 3D controller lighting immediately (and send HID output reports once the Python backend is wired in).</p>
        </div>
        <div class="grid-2">
          <div class="card">
            <h2>Lightbar Color &amp; Mode</h2>
            <div class="control-row">
              <span>Base Color</span>
              <div style="display:flex;align-items:center;gap:10px;">
                <span class="mono" id="led-hex">${rgbToHex(led.r, led.g, led.b)}</span>
                <input type="color" id="led-picker" value="${rgbToHex(led.r, led.g, led.b)}" />
              </div>
            </div>
            <div class="control-row">
              <span>Brightness</span>
              <input type="range" id="led-bright" min="0" max="100" value="${led.brightness}" />
              <span class="mono" id="led-bright-val">${led.brightness}%</span>
            </div>
            <div class="mode-row" id="led-modes">
              ${["solid", "pulse", "rainbow", "battery"].map((m) =>
                `<button class="mode-btn ${led.mode === m ? "active" : ""}" data-mode="${m}">${m[0].toUpperCase() + m.slice(1)}</button>`
              ).join("")}
            </div>
          </div>
          <div class="card">
            <h2>Rumble / LRA Motor Test</h2>
            <div class="control-row"><span>Heavy (Left)</span><input type="range" id="rum-l" min="0" max="255" value="0" /><span class="mono" id="rum-l-val">0</span></div>
            <div class="control-row"><span>Light (Right)</span><input type="range" id="rum-r" min="0" max="255" value="0" /><span class="mono" id="rum-r-val">0</span></div>
            <div class="mode-row mt-12">
              <button class="btn-primary" id="btn-rum-pulse">Test Pulse (300ms)</button>
              <button class="btn-ghost" id="btn-rum-stop">Stop Motors</button>
            </div>
          </div>
        </div>
        <div class="card mt-16" style="opacity:${isPS5 ? 1 : 0.6};">
          <h2>DualSense-Only Controls ${isPS5 ? "(Active)" : "(Select a PS5 controller in the top bar)"}</h2>
          <div class="grid-2">
            <div>
              <div class="stat-label">Player Indicator LEDs (5 LEDs under touchpad)</div>
              <div class="mode-row" id="ds5-player-row">
                ${[0, 1, 2, 3, 4].map((n) =>
                  `<button class="mode-btn ${ds5.playerLed === n ? "active" : ""}" data-p="${n}" ${isPS5 ? "" : "disabled"}>${n === 0 ? "Off" : "P" + n}</button>`
                ).join("")}
                <button class="mode-btn ${ds5.muteLed ? "active" : ""}" id="btn-mute-led" ${isPS5 ? "" : "disabled"}>Mute LED: ${ds5.muteLed ? "ON" : "OFF"}</button>
              </div>
            </div>
            <div>
              <div class="stat-label">Adaptive Trigger Effect (R2 Preview)</div>
              <div class="mode-row" id="ds5-trig-row">
                ${["off", "continuous", "feedback", "weapon"].map((m) =>
                  `<button class="mode-btn ${ds5.triggerR.mode === m ? "active" : ""}" data-tm="${m}" ${isPS5 ? "" : "disabled"}>${m[0].toUpperCase() + m.slice(1)}</button>`
                ).join("")}
              </div>
            </div>
          </div>
        </div>
      `;
      const picker = document.getElementById("led-picker");
      const bright = document.getElementById("led-bright");
      picker.oninput = () => {
        const [r, g, b] = hexToRgb(picker.value);
        document.getElementById("led-hex").textContent = picker.value;
        window.DS4Bridge.call("set_lightbar", ctrlSelect.value, r, g, b, "solid", Number(bright.value));
      };
      bright.oninput = () => {
        document.getElementById("led-bright-val").textContent = `${bright.value}%`;
        const [r, g, b] = hexToRgb(picker.value);
        window.DS4Bridge.call("set_lightbar", ctrlSelect.value, r, g, b, null, Number(bright.value));
      };
      document.getElementById("led-modes").onclick = (e) => {
        const mode = e.target.dataset?.mode;
        if (!mode) return;
        document.querySelectorAll("#led-modes .mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
        const [r, g, b] = hexToRgb(picker.value);
        window.DS4Bridge.call("set_lightbar", ctrlSelect.value, r, g, b, mode, Number(bright.value));
      };
      const rl = document.getElementById("rum-l");
      const rr = document.getElementById("rum-r");
      rl.oninput = () => { document.getElementById("rum-l-val").textContent = rl.value; window.DS4Bridge.call("set_rumble", ctrlSelect.value, Number(rl.value), Number(rr.value)); };
      rr.oninput = () => { document.getElementById("rum-r-val").textContent = rr.value; window.DS4Bridge.call("set_rumble", ctrlSelect.value, Number(rl.value), Number(rr.value)); };
      document.getElementById("btn-rum-pulse").onclick = () => {
        rl.value = 180; rr.value = 180; rl.oninput();
        setTimeout(() => { rl.value = 0; rr.value = 0; rl.oninput(); }, 300);
      };
      document.getElementById("btn-rum-stop").onclick = () => { rl.value = 0; rr.value = 0; rl.oninput(); };

      if (isPS5) {
        document.getElementById("ds5-player-row").onclick = (e) => {
          const p = e.target.dataset?.p;
          if (p !== undefined) {
            document.querySelectorAll("#ds5-player-row [data-p]").forEach((b) => b.classList.toggle("active", b.dataset.p === p));
            window.DS4Bridge.call("set_ds5_leds", ctrlSelect.value, Number(p), window.DS4Bridge.getDs5State().muteLed);
          }
        };
        document.getElementById("btn-mute-led").onclick = (e) => {
          const cur = window.DS4Bridge.getDs5State();
          const next = !cur.muteLed;
          e.currentTarget.classList.toggle("active", next);
          e.currentTarget.textContent = `Mute LED: ${next ? "ON" : "OFF"}`;
          window.DS4Bridge.call("set_ds5_leds", ctrlSelect.value, cur.playerLed, next);
        };
        document.getElementById("ds5-trig-row").onclick = (e) => {
          const tm = e.target.dataset?.tm;
          if (!tm) return;
          document.querySelectorAll("#ds5-trig-row .mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.tm === tm));
          window.DS4Bridge.call("set_adaptive_trigger", ctrlSelect.value, "right", { mode: tm, start: 2, strength: 6 });
        };
      }
      return;
    }

    if (view === "calibrate") {
      const isUsb = (activeCtrl.transport || "").toUpperCase() === "USB";
      root.innerHTML = `
        <div class="view-header">
          <h1>USB-Only Stick Calibration (NVS)</h1>
          <p>${isPS5 ? "DualSense calibration reads feature report 0x05; NVS flash writes are disabled for hardware safety." : "DualShock 4 calibration writes are locked behind 4 safety guards; hardware flash writes remain disabled in favor of safe read-only backups and software centering."}</p>
        </div>
        <div class="card">
          <h2>Hardware Write Safety Gate</h2>
          <div class="guard-list">
            <div class="guard-item"><span>1. Transport is USB (not Bluetooth)</span><span class="badge ${isUsb ? "badge-ok" : "badge-warn"}" id="g-usb">${isUsb ? "USB OK" : "Bluetooth (Read-Only)"}</span></div>
            <div class="guard-item"><span>2. Genuine board signature (${activeCtrl.probeReport} response)</span><span class="badge badge-ok" id="g-gen">Verified</span></div>
            <div class="guard-item"><span>3. Fresh flash / NVS backup saved</span><span class="badge badge-warn" id="g-bak">Checking...</span></div>
            <div class="guard-item"><span>4. Software / RAM calibration profile</span><span class="badge badge-ok" id="g-ram">Software Safe Mode</span></div>
          </div>
          <div class="mode-row mt-16">
            <button class="btn-primary" id="g-btn-bak">Backup Calibration Data</button>
            <button class="btn-ghost" id="g-btn-ram">Apply Software Calibration</button>
            <button class="btn-ghost" disabled title="Hardware NVS flash writes are disabled for safety">Commit Permanently (Locked)</button>
          </div>
        </div>
      `;
      document.getElementById("g-btn-bak").onclick = () => {
        const p3Bak = document.getElementById("p3-bak-btn");
        if (p3Bak) p3Bak.click();
      };
      document.getElementById("g-btn-ram").onclick = () => {
        const p3Save = document.getElementById("p3-cal-save");
        if (p3Save) p3Save.click();
      };
      return;
    }

    if (view === "compare") {
      const ctrls = window.DS4Bridge.getMockControllers();
      root.innerHTML = `
        <div class="view-header">
          <h1>Compare Controllers &amp; Snapshot History</h1>
          <p>Mixed PS4 and PS5 controllers keyed by Bluetooth MAC address in local SQLite.</p>
        </div>
        <div class="card">
          <table class="table">
            <thead>
              <tr><th>Controller</th><th>Family</th><th>MAC</th><th>Transport</th><th>Polling</th><th>L / R Circ. Error</th><th>Battery</th></tr>
            </thead>
            <tbody>
              ${ctrls.map((c) => `
                <tr>
                  <td>${c.name}</td>
                  <td><span class="badge ${c.family === "ds5" ? "badge-ps5" : ""}">${c.family === "ds5" ? "PS5" : "PS4"}</span></td>
                  <td class="mono">${c.mac}</td>
                  <td>${c.transport}</td>
                  <td class="mono">${c.pollHz} Hz</td>
                  <td class="mono">${c.circularityErrL}% / ${c.circularityErrR}%</td>
                  <td class="mono">${c.batteryPct}%</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
      return;
    }

    if (view === "profiles") {
      root.innerHTML = `
        <div class="view-header">
          <h1>Software Deadzone &amp; uinput Profiles</h1>
          <p>Fallback curve and deadzone layer for worn sticks, clones, or custom DualSense Edge mapping.</p>
        </div>
        <div class="grid-2">
          <div class="card">
            <h2>Deadzone &amp; Curve</h2>
            <div class="control-row"><span>Inner Deadzone</span><input type="range" min="0" max="25" value="6" id="p-dz" /><span class="mono" id="p-dz-v">6%</span></div>
            <div class="control-row"><span>Outer Threshold</span><input type="range" min="70" max="100" value="98" id="p-out" /><span class="mono" id="p-out-v">98%</span></div>
            <div class="mode-row">
              <button class="mode-btn active">Linear</button>
              <button class="mode-btn">Aggressive</button>
              <button class="mode-btn">Precision</button>
            </div>
          </div>
          <div class="card">
            <h2>Preset Actions</h2>
            <p class="muted">Wire up to backend/linux/uinput_mapper.py next.</p>
            <div class="mode-row mt-12">
              <button class="btn-primary" disabled>Enable Virtual Pad (uinput)</button>
              <button class="btn-ghost" disabled>Export SDL / Steam Mapping</button>
            </div>
          </div>
        </div>
      `;
      const dz = document.getElementById("p-dz");
      const out = document.getElementById("p-out");
      dz.oninput = () => (document.getElementById("p-dz-v").textContent = `${dz.value}%`);
      out.oninput = () => (document.getElementById("p-out-v").textContent = `${out.value}%`);
      return;
    }

    root.innerHTML = `
      <div class="view-header">
        <h1>60-Second Used Controller Check</h1>
        <p>Read-only diagnostic wizard producing a pass/fail score for PS4 or PS5 controllers before you buy.</p>
      </div>
      <div class="card">
        <div class="wizard-list">
          <div class="guard-item"><span>Step 1: Verify genuine Sony board signature (0xA3 for DS4 / 0x20 for DualSense)</span><span class="badge">Ready</span></div>
          <div class="guard-item"><span>Step 2: Press every button (D-Pad, face, L1/R1, Share/Create, Options, PS, L3/R3, touchpad, Mute on PS5)</span><span class="badge">Ready</span></div>
          <div class="guard-item"><span>Step 3: Spin both sticks 3 full circles (circularity &amp; center return)</span><span class="badge">Ready</span></div>
          <div class="guard-item"><span>Step 4: Pull L2 and R2 smoothly from 0 to 255</span><span class="badge">Ready</span></div>
          <div class="guard-item"><span>Step 5: Tilt/shake controller to verify IMU gyro + accelerometer</span><span class="badge">Ready</span></div>
        </div>
        <button class="btn-primary mt-16" disabled>Start Guided Check (next milestone)</button>
      </div>
    `;
  }

  function populateSelector() {
    const ctrls = window.DS4Bridge.getMockControllers();
    ctrlSelect.innerHTML = ctrls.map((c) => `<option value="${c.mac}">${c.name} — ${c.mac.slice(-5)}</option>`).join("");
    ctrlSelect.onchange = () => {
      resetCircularity();
      window.DS4Bridge.call("select_controller", ctrlSelect.value);
      if (activeView !== "dashboard") renderView(activeView);
    };
  }

  window.addEventListener("ds4deck:3dready", () => {
    if (activeView === "dashboard" && viewMode === "3d") {
      const s = document.getElementById("stage-status");
      if (s) s.textContent = "3D WebGL Ready";
      mountDashboardStage();
    }
  });

  nav.onclick = (e) => {
    const view = e.target.dataset?.view;
    if (view) renderView(view);
  };

  toggleSimBtn.onclick = () => {
    const paused = window.DS4Bridge.toggleSimPause();
    toggleSimBtn.textContent = paused ? "Resume Sim" : "Pause Sim";
  };

  window.DS4Bridge.onState((frame) => {
    const { r, g, b } = frame.lightbar;
    document.documentElement.style.setProperty("--led-rgb", `${r}, ${g}, ${b}`);
    modePill.textContent = frame.simulated ? "SIM FEED (60 Hz)" : "LIVE HID STREAM";
    modePill.classList.toggle("live", !frame.simulated);

    familyBadge.textContent = frame.family === "ds5" ? (frame.variant === "edge" ? "PS5 Edge" : "PS5") : "PS4";
    familyBadge.className = `badge ${frame.family === "ds5" ? "badge-ps5" : ""}`;
    transportBadge.textContent = frame.transport;
    genuineBadge.textContent = frame.genuine ? `Genuine (${frame.probeReport})` : "Clone Suspected";
    genuineBadge.className = `badge ${frame.genuine ? "badge-ok" : "badge-warn"}`;
    pollReadout.textContent = `${frame.pollHz} Hz`;
    batteryPctEl.textContent = `${frame.batteryPct}%${frame.charging ? " ⚡" : ""}`;
    batteryFill.style.width = `${frame.batteryPct}%`;
    batteryFill.style.background = frame.batteryPct < 25 ? "var(--danger)" : frame.batteryPct < 50 ? "var(--warn)" : "var(--accent)";

    recordCircularity(sectorsL, frame.sticks.lx, frame.sticks.ly);
    recordCircularity(sectorsR, frame.sticks.rx, frame.sticks.ry);

    if (activeView === "dashboard") {
      if (window.DS43D && viewMode === "3d") window.DS43D.update(frame);
      else window.DS4SVG.update(frame);
      document.getElementById("stat-ls").textContent = `${frame.sticks.lx} / ${frame.sticks.ly}`;
      document.getElementById("stat-rs").textContent = `${frame.sticks.rx} / ${frame.sticks.ry}`;
      document.getElementById("stat-trig").textContent = `${frame.triggers.l2} / ${frame.triggers.r2}`;
      document.getElementById("stat-gyro").textContent = `${frame.gyro.x} / ${frame.gyro.y} / ${frame.gyro.z}`;
    } else if (activeView === "health") {
      const errL = drawRadar(document.getElementById("canvas-l"), sectorsL, frame.sticks.lx, frame.sticks.ly);
      const errR = drawRadar(document.getElementById("canvas-r"), sectorsR, frame.sticks.rx, frame.sticks.ry);
      document.getElementById("err-l").textContent = `Error: ${(errL || 0).toFixed(1)}%`;
      document.getElementById("err-r").textContent = `Error: ${(errR || 0).toFixed(1)}%`;
      document.getElementById("bar-l2").style.width = `${(frame.triggers.l2 / 255) * 100}%`;
      document.getElementById("bar-r2").style.width = `${(frame.triggers.r2 / 255) * 100}%`;
      document.getElementById("val-l2").textContent = frame.triggers.l2;
      document.getElementById("val-r2").textContent = frame.triggers.r2;
      document.getElementById("h-poll").textContent = `${frame.pollHz} Hz`;
      document.getElementById("h-jitter").textContent = `${frame.jitterMs} ms`;
      document.getElementById("h-drops").textContent = frame.drops;
    } else if (activeView === "calibrate") {
      const gUsb = document.getElementById("g-usb");
      gUsb.textContent = frame.transport === "USB" ? "USB OK" : "Blocked (BT)";
      gUsb.className = `badge ${frame.transport === "USB" ? "badge-ok" : "badge-warn"}`;
    }
  });

  populateSelector();
  renderView("dashboard");
})();
