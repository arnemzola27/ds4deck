(function () {
  const listeners = new Set();
  let backendReady = false;
  let simActive = true;
  let simPaused = false;
  let simTimer = null;
  let simTick = 0;

  const mockControllers = [
    {
      mac: "A4:AE:12:34:56:78",
      name: "DualShock 4 v2 (CUH-ZCT2U)",
      family: "ds4",
      variant: "v2",
      pid: "09cc",
      probeReport: "0xA3",
      transport: "USB",
      genuine: true,
      fw: "0x0100 (Build Sep 2019)",
      batteryPct: 72,
      charging: true,
      pollHz: 250,
      drops: 0,
      circularityErrL: 6.4,
      circularityErrR: 5.1,
    },
    {
      mac: "D0:BC:C1:44:88:12",
      name: "DualSense (PS5 CFI-ZCT1W)",
      family: "ds5",
      variant: "standard",
      pid: "0ce6",
      probeReport: "0x20",
      transport: "USB",
      genuine: true,
      fw: "0x0520 (Build 2025)",
      batteryPct: 84,
      charging: false,
      pollHz: 250,
      drops: 0,
      circularityErrL: 4.8,
      circularityErrR: 4.2,
    },
    {
      mac: "F4:6A:DD:21:09:EE",
      name: "DualSense Edge (PS5)",
      family: "ds5",
      variant: "edge",
      pid: "0df2",
      probeReport: "0x20",
      transport: "Bluetooth",
      genuine: true,
      fw: "0x0195 (Build 2025)",
      batteryPct: 58,
      charging: false,
      pollHz: 250,
      drops: 1,
      circularityErrL: 3.1,
      circularityErrR: 3.4,
    },
    {
      mac: "B8:78:2E:9A:BC:10",
      name: "DualShock 4 v1 (CUH-ZCT1E)",
      family: "ds4",
      variant: "v1",
      pid: "05c4",
      probeReport: "0xA3",
      transport: "Bluetooth",
      genuine: true,
      fw: "0x0001 (Build May 2014)",
      batteryPct: 40,
      charging: false,
      pollHz: 118,
      drops: 3,
      circularityErrL: 11.8,
      circularityErrR: 9.2,
    },
  ];

  let activeMac = mockControllers[0].mac;

  const ledState = { r: 0, g: 168, b: 255, brightness: 100, mode: "solid" };
  const ds5State = {
    playerLed: 1,
    muteLed: false,
    triggerL: { mode: "off", start: 2, strength: 6 },
    triggerR: { mode: "off", start: 2, strength: 6 },
  };
  const rumbleState = { left: 0, right: 0 };

  function hslToRgb(h, s, l) {
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [Math.round(255 * f(0)), Math.round(255 * f(8)), Math.round(255 * f(4))];
  }

  function effectiveRgb(t, batteryPct) {
    const scale = ledState.brightness / 100;
    let r = ledState.r, g = ledState.g, b = ledState.b;

    if (ledState.mode === "pulse") {
      const p = 0.22 + 0.78 * (0.5 + 0.5 * Math.sin(t * 2.8));
      r *= p; g *= p; b *= p;
    } else if (ledState.mode === "rainbow") {
      [r, g, b] = hslToRgb((t * 60) % 360, 100, 52);
    } else if (ledState.mode === "battery") {
      if (batteryPct >= 60) { r = 134; g = 190; b = 67; }
      else if (batteryPct >= 30) { r = 210; g = 153; b = 34; }
      else { r = 248; g = 81; b = 73; }
    }

    return [Math.round(r * scale), Math.round(g * scale), Math.round(b * scale)];
  }

  function buildSimFrame() {
    const ctrl = mockControllers.find((c) => c.mac === activeMac) || mockControllers[0];
    const t = simTick / 60;
    const lxRaw = Math.round(128 + 114 * Math.cos(t * 1.4) * (1 + 0.05 * Math.cos(2 * t * 1.4)));
    const lyRaw = Math.round(128 + 110 * Math.sin(t * 1.4));
    const rxRaw = Math.round(128 + 80 * Math.sin(t * 0.9));
    const ryRaw = Math.round(128 + 76 * Math.cos(t * 1.2));
    const l2 = Math.round(127.5 + 127.5 * Math.sin(t * 1.9));
    const r2 = Math.round(127.5 + 127.5 * Math.cos(t * 1.9));
    const phase = Math.floor(t * 2) % 14;
    const [lr, lg, lb] = effectiveRgb(t, ctrl.batteryPct);

    return {
      simulated: true,
      mac: ctrl.mac,
      name: ctrl.name,
      family: ctrl.family,
      variant: ctrl.variant,
      probeReport: ctrl.probeReport,
      transport: ctrl.transport,
      genuine: ctrl.genuine,
      fw: ctrl.fw,
      batteryPct: ctrl.batteryPct,
      charging: ctrl.charging,
      pollHz: ctrl.pollHz + Math.round(Math.sin(t * 5) * 2),
      drops: ctrl.drops,
      jitterMs: ctrl.transport === "USB" ? 0.14 : 1.12,
      sticks: {
        lx: Math.max(0, Math.min(255, lxRaw)),
        ly: Math.max(0, Math.min(255, lyRaw)),
        rx: Math.max(0, Math.min(255, rxRaw)),
        ry: Math.max(0, Math.min(255, ryRaw)),
      },
      triggers: { l2, r2 },
      buttons: {
        du: phase === 0, dr: phase === 1, dd: phase === 2, dl: phase === 3,
        triangle: phase === 4, circle: phase === 5, cross: phase === 6, square: phase === 7,
        l1: phase === 8, r1: phase === 9, share: phase === 10, options: phase === 11,
        ps: phase === 12, tpad: phase === 13, mute: ds5State.muteLed,
        l3: l2 > 240, r3: r2 > 240,
      },
      touch: [
        { active: true, x: Math.round(960 + 520 * Math.sin(t * 1.1)), y: Math.round(470 + 250 * Math.cos(t * 1.5)) },
        { active: false, x: 0, y: 0 },
      ],
      gyro: {
        x: Math.round(Math.sin(t * 1.4) * 220),
        y: Math.round(Math.cos(t * 1.1) * 180),
        z: Math.round(Math.sin(t * 0.7) * 120),
      },
      lightbar: { r: lr, g: lg, b: lb, mode: ledState.mode, brightness: ledState.brightness },
      ds5: {
        playerLed: ds5State.playerLed,
        muteLed: ds5State.muteLed,
        triggerL: { ...ds5State.triggerL },
        triggerR: { ...ds5State.triggerR },
      },
      rumble: { ...rumbleState },
    };
  }

  function emit(frame) {
    listeners.forEach((cb) => cb(frame));
  }

  function startSim() {
    if (simTimer) return;
    simTimer = setInterval(() => {
      if (!simActive || simPaused) return;
      simTick++;
      emit(buildSimFrame());
    }, 1000 / 60);
  }

  window.addEventListener("pywebviewready", async () => {
    if (window.pywebview?.api?.list_controllers) {
      backendReady = true;
      simActive = false;
      clearInterval(simTimer);
      simTimer = null;
    }
  });

  startSim();

  window.DS4Bridge = {
    onState(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    pushState(frame) {
      if (simActive) {
        simActive = false;
        clearInterval(simTimer);
        simTimer = null;
      }
      emit(frame);
    },
    toggleSimPause() {
      simPaused = !simPaused;
      return simPaused;
    },
    getLedState() { return { ...ledState }; },
    getDs5State() { return JSON.parse(JSON.stringify(ds5State)); },
    getMockControllers() { return mockControllers; },
    getActiveController() {
      return mockControllers.find((c) => c.mac === activeMac) || mockControllers[0];
    },
    isLive() { return backendReady && !simActive; },
    async call(method, ...args) {
      if (backendReady && window.pywebview?.api?.[method]) {
        return window.pywebview.api[method](...args);
      }
      if (method === "list_controllers") return mockControllers;
      if (method === "select_controller") { activeMac = args[0]; return { ok: true }; }
      if (method === "set_lightbar") {
        const [, r, g, b, mode, brightness] = args;
        if (typeof r === "number") ledState.r = r;
        if (typeof g === "number") ledState.g = g;
        if (typeof b === "number") ledState.b = b;
        if (mode) ledState.mode = mode;
        if (typeof brightness === "number") ledState.brightness = brightness;
        return { ok: true, simulated: true };
      }
      if (method === "set_rumble") {
        rumbleState.left = args[1] || 0;
        rumbleState.right = args[2] || 0;
        return { ok: true, simulated: true };
      }
      if (method === "set_ds5_leds") {
        const [, playerLed, muteLed] = args;
        if (typeof playerLed === "number") ds5State.playerLed = playerLed;
        if (typeof muteLed === "boolean") ds5State.muteLed = muteLed;
        return { ok: true, simulated: true };
      }
      if (method === "set_adaptive_trigger") {
        const [, side, cfg] = args;
        if (side === "left") ds5State.triggerL = { ...cfg };
        if (side === "right") ds5State.triggerR = { ...cfg };
        return { ok: true, simulated: true };
      }
      return { ok: false, error: "Backend not connected yet (sim mode)" };
    },
  };
})();
