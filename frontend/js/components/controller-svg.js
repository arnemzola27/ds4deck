(function () {
  let els = null;

  function mount(container) {
    container.innerHTML = `
      <svg class="ds4-svg" viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <filter id="led-glow" x="-40%" y="-80%" width="180%" height="260%">
            <feGaussianBlur stdDeviation="8" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>

        <!-- Bumpers & analog triggers -->
        <rect id="btn-l2" class="ds4-btn" x="122" y="28" width="74" height="20" rx="8" />
        <rect id="btn-r2" class="ds4-btn" x="444" y="28" width="74" height="20" rx="8" />
        <rect id="btn-l1" class="ds4-btn" x="116" y="52" width="86" height="16" rx="7" />
        <rect id="btn-r1" class="ds4-btn" x="438" y="52" width="86" height="16" rx="7" />

        <!-- Controller body silhouette -->
        <path class="ds4-shell" d="
          M 145 70 L 495 70
          C 545 70, 578 130, 592 225
          C 604 300, 572 342, 530 338
          C 492 334, 466 266, 434 252
          L 206 252
          C 174 266, 148 334, 110 338
          C 68 342, 36 300, 48 225
          C 62 130, 95 70, 145 70 Z" />

        <!-- Lightbar strip -->
        <rect id="ds4-lightbar" x="226" y="71" width="188" height="10" rx="5" fill="#00a8ff" filter="url(#led-glow)" />

        <!-- Touchpad -->
        <rect id="btn-tpad" class="ds4-pad" x="210" y="90" width="220" height="96" rx="10" />
        <circle id="ds4-touch-0" cx="320" cy="138" r="8" fill="#86be43" opacity="0" />
        <circle id="ds4-touch-1" cx="320" cy="138" r="8" fill="#58a6ff" opacity="0" />

        <!-- Share / Options / PS -->
        <rect id="btn-share" class="ds4-btn" x="178" y="98" width="14" height="24" rx="7" />
        <rect id="btn-options" class="ds4-btn" x="448" y="98" width="14" height="24" rx="7" />
        <circle id="btn-ps" class="ds4-btn" cx="320" cy="216" r="14" />

        <!-- D-Pad -->
        <polygon id="btn-du" class="ds4-btn" points="122,126 144,126 144,150 133,160 122,150" />
        <polygon id="btn-dd" class="ds4-btn" points="122,202 144,202 144,178 133,168 122,178" />
        <polygon id="btn-dl" class="ds4-btn" points="92,152 92,174 118,174 128,163 118,152" />
        <polygon id="btn-dr" class="ds4-btn" points="174,152 174,174 148,174 138,163 148,152" />

        <!-- Face buttons -->
        <circle id="btn-triangle" class="ds4-btn" cx="506" cy="130" r="16" />
        <circle id="btn-circle" class="ds4-btn" cx="542" cy="166" r="16" />
        <circle id="btn-cross" class="ds4-btn" cx="506" cy="202" r="16" />
        <circle id="btn-square" class="ds4-btn" cx="470" cy="166" r="16" />

        <!-- Analog sticks -->
        <g transform="translate(226, 222)">
          <circle class="ds4-stick-well" cx="0" cy="0" r="36" />
          <circle id="stick-l-cap" class="ds4-stick-cap" cx="0" cy="0" r="22" />
        </g>
        <g transform="translate(414, 222)">
          <circle class="ds4-stick-well" cx="0" cy="0" r="36" />
          <circle id="stick-r-cap" class="ds4-stick-cap" cx="0" cy="0" r="22" />
        </g>

        <!-- Labels -->
        <g fill="#6f7a85" font-size="11" font-family="ui-monospace, monospace" text-anchor="middle">
          <text x="159" y="21">L2</text><text x="481" y="21">R2</text>
          <text x="506" y="134">△</text><text x="542" y="170">○</text>
          <text x="506" y="206">✕</text><text x="470" y="170">□</text>
          <text x="320" y="220">PS</text>
        </g>
      </svg>
    `;

    els = {
      lightbar: container.querySelector("#ds4-lightbar"),
      touch0: container.querySelector("#ds4-touch-0"),
      touch1: container.querySelector("#ds4-touch-1"),
      stickL: container.querySelector("#stick-l-cap"),
      stickR: container.querySelector("#stick-r-cap"),
      l2: container.querySelector("#btn-l2"),
      r2: container.querySelector("#btn-r2"),
      btns: {},
    };

    ["du", "dd", "dl", "dr", "triangle", "circle", "cross", "square", "l1", "r1", "share", "options", "ps", "tpad"].forEach((k) => {
      els.btns[k] = container.querySelector(`#btn-${k}`);
    });
  }

  function update(frame) {
    if (!els) return;
    const { r, g, b } = frame.lightbar;
    els.lightbar.setAttribute("fill", `rgb(${r}, ${g}, ${b})`);

    Object.entries(els.btns).forEach(([key, node]) => {
      if (node) node.classList.toggle("active", Boolean(frame.buttons[key]));
    });

    const lx = ((frame.sticks.lx - 128) / 128) * 16;
    const ly = ((frame.sticks.ly - 128) / 128) * 16;
    const rx = ((frame.sticks.rx - 128) / 128) * 16;
    const ry = ((frame.sticks.ry - 128) / 128) * 16;
    els.stickL.setAttribute("transform", `translate(${lx.toFixed(1)}, ${ly.toFixed(1)})`);
    els.stickR.setAttribute("transform", `translate(${rx.toFixed(1)}, ${ry.toFixed(1)})`);
    els.stickL.classList.toggle("pressed", Boolean(frame.buttons.l3));
    els.stickR.classList.toggle("pressed", Boolean(frame.buttons.r3));

    els.l2.style.fill = frame.triggers.l2 > 8
      ? `rgba(134, 190, 67, ${(0.18 + (frame.triggers.l2 / 255) * 0.82).toFixed(2)})`
      : "";
    els.r2.style.fill = frame.triggers.r2 > 8
      ? `rgba(134, 190, 67, ${(0.18 + (frame.triggers.r2 / 255) * 0.82).toFixed(2)})`
      : "";

    [els.touch0, els.touch1].forEach((dot, idx) => {
      const p = frame.touch?.[idx];
      if (p && p.active) {
        dot.setAttribute("cx", (210 + (p.x / 1920) * 220).toFixed(1));
        dot.setAttribute("cy", (90 + (p.y / 942) * 96).toFixed(1));
        dot.setAttribute("opacity", "0.9");
      } else {
        dot.setAttribute("opacity", "0");
      }
    });
  }

  window.DS4SVG = { mount, update };
})();
