import { captains, radius } from "./captains.js";
import { icon } from "./icons.js";

const build = ["mill", "spire", "shipyard", "tower", "academy"];
const train = ["scout", "frigate", "dreadnought", "tender"];
const research = ["gunnery", "plating", "turbines"];
const orders = ["move", "attack", "patrol", "hold", "stop"];
const keys = { fleet: "F", build: "B", move: "M", attack: "T", patrol: "R", hold: "H", stop: "X" };
const about = {
  fleet: "Select every airship. Press Space to center the fleet.",
  build: "Place a structure on land you control.",
  move: "Choose a destination.",
  attack: "Choose a target or attack along a route.",
  patrol: "Choose a point to patrol to and back.",
  hold: "Hold position. Stop clears this order.",
  stop: "Clear orders and stop here.",
  ore: "Spend ore to build and commission airships. Build mills to earn more.",
  aether: "Power advanced ships and research. Build spires to gather more.",
  supply: "Airships in service or queued. Each shipyard raises capacity by five.",
  chart: "Drag to explore. Right-click to send your fleet. With an order active, tap its destination.",
  crew: "Link an agent or task to a ship or island.",
  home: "Return to your citadel · Home",
};
const paths = {
  pause: "M7 5v14M17 5v14",
  play: "M6 4 20 12 6 20Z",
  menu: "M3 5h18M3 12h18M3 19h18",
  close: "M5 5l14 14M5 19 19 5",
  sound: "M3 9h4l6-5v16l-6-5H3zM16 8q4 4 0 8M19 5q6 7 0 14",
  mute: "M3 9h4l6-5v16l-6-5H3zM17 9l5 6m-5 0 5-6",
  night: "M21 14A10 10 0 0 1 10 3a9.7 9.7 0 1 0 11 11ZM18 3v5M15.5 5.5h5",
  day: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  help: "M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M9 9a3 3 0 1 1 5 2.3q-2 1-2 3M12 17.5v.1",
  crew: "M14 8a4 4 0 1 0-8 0 4 4 0 1 0 8 0ZM2 20a8 7 0 0 1 16 0ZM17 5q5 3 0 6m1 3q4 1 4 6",
  home: "M3 20V6l3 2 3-2v5h6V6l3 2 3-2v14ZM9 20v-3a3 3 0 0 1 6 0v3M12 10V2l4 1-4 2",
  flag: "M5 22V3c6-4 8 5 16 1l-4 5 4 4c-8 4-10-5-16-1",
};
const mark = (name) =>
  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name === "pause" ? 4 : 1.9}" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const button = (cmd, label, body, cls = "") =>
  `<button type="button" class="${cls}" data-cmd="${cmd}" aria-label="${esc(label)}">${body}</button>`;
const tool = (cmd, label) => button(cmd, label, mark(cmd), "tool");
const filigree = `<svg class="filigree" viewBox="0 0 180 18" aria-hidden="true"><path fill="currentColor" d="M0 12h68l12-4-37-1 30-1-8-5 23 7-13 6zM180 12h-68l-12-4 37-1-30-1 8-5-23 7 13 6z"/><path fill="#153144" stroke="currentColor" d="M80 9 90 1l10 8-10 8Z"/><path fill="#9dfff6" d="m86 9 4-5 4 5-4 5Z"/></svg>`;

export function hud(api) {
  const root = document.querySelector("#hud"),
    D = api.defs;
  const $ = (sel) => root.querySelector(sel);
  const name = (k) => D[k]?.name || cap(k);
  const output = (key) => `<span id="${key}"></span>`;
  const labels = {
    pause: "Tactical pause · P",
    night: "Change light",
    mute: "Sound",
    speed: "Change game speed",
    help: "Field guide · ?",
    menu: "Campaign menu",
    crew: "Crew",
    home: "Home",
    chart: "Sea chart",
    aim: "Campaign objective",
    focus: "Center selection",
  };
  root.innerHTML = `<div class="treasury metal">
    ${button("home", "Home", icon("crest", 64), "crest")}
    ${["ore", "aether", "supply"].map((k) => button(k, cap(k), `${icon(k, 30)}<span><b id="${k}"></b>${k === "supply" ? "" : `<small id="${k}flow"></small>`}</span>`, "resource")).join("")}
  </div>
  <div class="instruments metal">
    ${button("crew", "Crew", mark("crew") + "<span>Crew</span>", "crew")}
    ${tool("pause", labels.pause)}${button("speed", labels.speed, "", "tool")}
    ${tool("night", labels.night)}${tool("mute", "Sound")}${tool("help", labels.help)}${tool("menu", labels.menu)}
  </div>
  ${button("aim", labels.aim, mark("flag") + output("goal") + output("crown") + output("warning"), "mission")}
  <div class="chart metal"><canvas width="380" height="380" data-cmd="chart" role="img" aria-label="Sea chart"></canvas>${button("home", "Return home", mark("home"), "pin")}</div>
  <section class="bridge metal" aria-label="Command deck">
    <div class="portrait"></div><div class="details"><div id="rank"></div><div id="title"></div><div id="track"><div></div></div><div id="readout"></div></div>
    <div id="context"></div><div class="racks"></div><div class="globals"></div><div id="queue"></div>
  </section>
  <div class="signals"><div id="notice" role="status"></div>${button("cancelMode", "Cancel", output("modeText") + mark("close"), "targeting")}</div>
  <div class="briefing metal" role="tooltip"></div>
  <dialog class="almanac metal" aria-labelledby="heading"></dialog>`;
  const card = $(".briefing"),
    dialog = $("dialog"),
    chart = $("canvas"),
    ctx = chart.getContext("2d");
  const set = (selector, text) => {
    const el = $(selector);
    if (el.textContent !== String(text)) el.textContent = text;
  };
  const clearHint = () => {
    card.hidden = true;
    hintTarget = null;
  };
  let hintTarget,
    building = false,
    signature = "",
    pending = "",
    section = "",
    result = "",
    lastGame,
    timeout,
    dragged;
  clearHint();
  function toast(text) {
    clearTimeout(timeout);
    set("#notice", text);
    timeout = setTimeout(() => set("#notice", ""), 3200);
  }
  function cost(d) {
    return ["ore", "aether"]
      .filter((k) => d[k])
      .map((k) => `<span>${icon(k, 16)}${d[k]}</span>`)
      .join("");
  }
  function describe(el) {
    const k = el.dataset.cmd,
      d = D[k],
      first = api.selection[0];
    if (d) return [d.name, d.description, d, api.reason(k)];
    if (k === "move" && first?.kind === "shipyard") return ["Rally", "Set a destination for new airships."];
    if (k === "focus" && first) return [name(first.kind), D[first.kind].description];
    if (k.startsWith("queue")) return [el.ariaLabel, "Click to cancel."];
    if (k === "aim") return [labels.aim, api.game.objective];
    return [labels[k] || name(k), about[k]];
  }
  function stats(d) {
    if (!d) return "";
    const numbers = [
      ["hp", "HP"],
      ["damage", "Power"],
      ["range", "Range"],
      ["speed", "Speed"],
    ]
      .filter(([k]) => d[k])
      .map(([k, label]) => `${label} ${d[k]}`);
    return `<small>${numbers.join(" · ")}</small><div class="price">${cost(d)} · ${d.time}s</div>`;
  }
  function hint(el) {
    if (!el || el.closest("dialog") || el === chart || section) return clearHint();
    const k = el.dataset.cmd,
      hot = keys[k];
    const [title, text, d, reason] = describe(el);
    if (!text && !labels[k]) return clearHint();
    placeHint(
      el,
      `<strong>${esc(title)}</strong>${hot ? ` <kbd>${hot}</kbd>` : ""}<div>${esc(text)}</div>${stats(d)}${reason ? `<div class="blocked">${esc(reason)}</div>` : ""}`,
    );
  }
  function placeHint(el, html) {
    hintTarget = el;
    card.innerHTML = html;
    card.hidden = false;
    const r = el.getBoundingClientRect(),
      w = card.offsetWidth,
      h = card.offsetHeight;
    card.style.left = Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2)) + "px";
    card.style.top = Math.max(6, r.top > h + 15 ? r.top - h - 10 : r.bottom + 10) + "px";
  }
  const control = (e) => e.target.closest("[data-cmd]");
  root.addEventListener("pointerover", (e) => {
    if (e.pointerType === "mouse") hint(control(e));
  });
  root.addEventListener("pointerout", (e) => {
    if (!hintTarget?.contains(e.relatedTarget)) clearHint();
  });
  root.addEventListener("focusin", (e) => {
    if (e.target.matches(":focus-visible")) hint(control(e));
  });
  root.addEventListener("focusout", clearHint);
  root.addEventListener("contextmenu", (e) => e.preventDefault());

  function action(k, override) {
    const def = D[k];
    const label =
      override ||
      {
        scout: "Kestrel",
        dreadnought: "Dread",
        shipyard: "Shipyard",
        mill: "Mill",
        spire: "Spire",
        tower: "Tower",
        academy: "Academy",
      }[k] ||
      cap(k);
    return button(
      k,
      name(k),
      `${icon(k, 44)}<span>${label}</span>${def ? `<div class="price">${cost(def)}</div>` : ""}`,
      "action",
    );
  }
  $(".globals").innerHTML = ["fleet", "build"].map((k) => action(k)).join("");
  function showBuild() {
    api.setMode("");
    building = !building;
    api.play("open");
  }
  const speed = () => api.action("speed", api.speed === 1 ? 2 : api.speed === 2 ? 0.5 : 1);
  const targeting = (k) => api.setMode(api.mode === k ? "" : k);
  function commission(k) {
    const problem = api.reason(k);
    if (problem) {
      toast(problem);
      api.play("error");
      return;
    }
    if (build.includes(k)) {
      api.setMode(k);
      building = false;
    } else api.action(train.includes(k) ? "train" : "research", k);
  }
  const commands = {
    build: showBuild,
    menu: () => open("menu"),
    help: () => open("help"),
    aim: () => open("help"),
    crew: () => api.openHost(),
    home: () => api.focus(0, 0),
    focus: () => {
      const ship = api.selection[0];
      if (ship) api.focus(ship.x, ship.z);
    },
    speed,
    cancelMode: () => api.setMode(""),
    move: targeting,
    attack: targeting,
    patrol: targeting,
    fleet: () => {
      building = false;
      api.action("fleet");
    },
  };
  function doAction(k) {
    if (section) return menuAction(k);
    if (api.locked()) return;
    if (commands[k]) commands[k](k);
    else if (["ore", "aether", "supply"].includes(k)) toast(about[k]);
    else if (k.startsWith("queue")) api.action("cancel", Number(k.slice(5)));
    else if (D[k]) commission(k);
    else api.action(k);
    update();
  }
  let held, preview;
  root.addEventListener("pointerdown", (event) => {
    preview = null;
    if (event.pointerType !== "touch") return;
    const el = control(event);
    if (!el?.classList.contains("action")) return;
    held = setTimeout(() => {
      preview = el;
      hint(el);
    }, 400);
  });
  for (const e of ["pointerup", "pointercancel"]) window.addEventListener(e, () => clearTimeout(held));
  root.addEventListener("click", (e) => {
    if (preview === control(e)) {
      preview = null;
      return;
    }
    const el = control(e);
    if (!el || el === chart) return;
    clearHint();
    doAction(el.dataset.cmd);
    if (e.detail) el.blur();
  });
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat || api.locked()) return;
    const cmd = { p: "pause", "?": "help", b: "build" }[e.key.toLowerCase()];
    if (cmd) {
      e.preventDefault();
      doAction(cmd);
    }
  });
  function cycle(k, active, off, on, label) {
    const el = $(`[data-cmd="${k}"]`);
    if (el.dataset.state === String(active)) return;
    el.innerHTML = mark(active ? on : off);
    el.dataset.state = String(active);
    el.ariaLabel = labels[k] = label;
  }
  function clockControl(g) {
    const label = g.time === 0 ? "Begin" : "Resume";
    const el = $(".tool[data-cmd=pause]");
    const state = api.paused ? label : "Pause";
    if (el.dataset.state === state) return;
    el.dataset.state = state;
    el.classList.toggle("paused", api.paused);
    el.innerHTML = api.paused ? `${mark("play")}<span>${label}</span>` : mark("pause");
    el.ariaLabel = labels.pause = state + " · P";
  }
  function overview(g, count) {
    for (const k of ["ore", "aether"]) {
      set("#" + k, Math.floor(g[k]));
      set("#" + k + "flow", `+${+g.income[k].toFixed(1)}/s`);
    }
    set("#supply", `${g.supply}/${g.cap}`);
    $("#supply").classList.toggle("full", g.supply >= g.cap);
    set("[data-cmd=speed]", `${api.speed}×`);
    set("#goal", `${count}/6 islands`);
    set(
      "#crown",
      g.difficulty !== "peace" && g.entities.some((e) => e.kind === "citadel" && e.owner === 2)
        ? "· Break the Crown"
        : "",
    );
    set("#warning", g.raid == null ? "" : `Raid ${clock(Math.max(0, g.raid))}`);
    $("#warning").classList.toggle("urgent", g.raid < 30);
    cycle("night", api.night, "day", "night", api.night ? "Switch to day" : "Switch to night");
    clockControl(g);
    cycle("mute", api.muted, "sound", "mute", api.muted ? "Enable sound" : "Mute sound");

    $(".targeting").hidden = !api.mode;
    if (api.mode)
      set(
        "#modeText",
        build.includes(api.mode) ? `Place ${name(api.mode)} on friendly land` : `${name(api.mode)} · Choose target`,
      );
  }
  function department(e) {
    if (building) return "build";
    if (!e || e.owner !== 1 || e.progress < 1) return "";
    if (e.ship) return "orders";
    if (e.kind === "shipyard") return "train";
    if (e.kind === "academy") return "research";
    return "";
  }
  function advice(g, count) {
    const ally = (k) => g.entities.some((e) => e.owner === 1 && e.kind === k);
    if (!ally("shipyard")) return "Build a shipyard to launch your airships.";
    if (!g.entities.some((e) => e.owner === 1 && e.ship)) return "Select your shipyard to commission ships.";
    if (count < 2) return "Choose Fleet, then Move. Tap a gold island on the chart to claim it.";
    if (!ally("mill")) return "Build mills on ore islands for double income.";
    if (!ally("academy") && g.difficulty !== "peace") return "Build an academy to unlock dreadnoughts.";
    return g.objective;
  }
  function rebuild(tab, e) {
    const next = [tab, e?.kind].join("|");
    if (signature === next) return;
    signature = next;
    clearHint();
    const actions = { build, train, research, orders }[tab] || [];
    $(".racks").innerHTML = actions.map((k) => action(k)).join("") + (tab === "train" ? action("move", "Rally") : "");
    $(".portrait").innerHTML =
      filigree + button(e ? "focus" : "home", e ? "Center selection" : "Home", icon(e?.kind || "citadel", 74), "cameo");
    $(".bridge").dataset.tab = tab;
  }
  let queueStamp = "";
  function jobs(e) {
    const q = e?.owner === 1 ? e.queue : [];
    const stamp = [e?.id, ...(q || []).map((job) => job.kind)].join("|");
    if (stamp === queueStamp) return;
    queueStamp = stamp;
    clearHint();
    $("#queue").innerHTML = (q || [])
      .map((job, i) => button("queue" + i, "Cancel " + name(job.kind), icon(job.kind, 28) + "<span>×</span><i></i>"))
      .join("");
  }
  function updateActions(tab, e) {
    const buttons = root.querySelectorAll(".racks .action,.globals .action");
    for (const b of buttons) {
      const k = b.dataset.cmd;
      b.classList.toggle("unavailable", !!D[k] && !!api.reason(k));
      const active = k === api.mode || (k === "build" && tab === "build") || (k === "hold" && e?.hold);
      if (b.ariaPressed !== String(!!active)) b.ariaPressed = String(!!active);
    }
    const progress = $("#queue i");
    if (progress) progress.style.width = 100 * e.queue[0].progress + "%";
  }
  function status(e) {
    if (e.progress < 1) return `Building · ${Math.floor(e.progress * 100)}%`;
    if (e.queue?.length) return `${name(e.queue[0].kind)} · ${Math.floor(100 * e.queue[0].progress)}%`;
    const hp = api.selection.reduce((total, s) => total + Math.max(0, Math.ceil(s.hp)), 0);
    const max = api.selection.reduce((total, s) => total + s.max, 0);
    return `${hp} / ${max} HP${e.hold ? " · Holding" : ""}`;
  }
  function assignment(e, island, rank) {
    return e.link?.name || island?.link?.name || rank;
  }
  function focusPanel(g, e, tab) {
    $("#track").hidden = !e || e.kind === "beacon";
    if (!e) {
      set("#rank", "The Sunward Sea");
      set("#title", "Dominion");
      set("#readout", `${cap(g.difficulty)} · ${clock(g.time)}`);
      return;
    }
    const n = api.selection.length,
      island = g.islands.find((i) => i.id === e.island);
    const rank =
      { orders: "Orders", train: "Commission", research: "Research" }[tab] || ["Neutral", "Sunward", "Vesper"][e.owner];
    set("#rank", assignment(e, island, n === 1 && e.captain ? `Captain ${captains[e.captain].name}` : rank));
    set("#title", n > 1 ? `${n} airships` : name(e.kind));
    const frac = api.selection.reduce((a, s) => a + s.hp / s.max, 0) / n;
    $("#track div").style.width = Math.max(0, 100 * frac) + "%";
    $("#track").classList.toggle("wounded", frac < 0.4);
    set("#readout", e.kind === "beacon" ? island?.name : status(e));
  }
  let previous;
  function update() {
    const g = api.game,
      e = api.selection[0];
    if (section === "menu") set("#save", api.saveStatus);
    if (previous !== e) {
      building = false;
      previous = e;
    }
    if (g !== lastGame) {
      lastGame = g;
      building = false;
      result = "";
      signature = "";
      queueStamp = "";
    }
    if (g.result && g.result !== result && !api.modal) {
      result = g.result;
      open(result);
    }
    const count = g.islands.filter((i) => i.owner === 1).length;
    overview(g, count);
    const tab = department(e);
    rebuild(tab, e);
    jobs(e);
    updateActions(tab, e);
    focusPanel(g, e, tab);
    if (!tab) set("#context", e ? D[e.kind].description : advice(g, count));
    map(ctx, api);
  }
  function chartPoint(event) {
    const b = chart.getBoundingClientRect();
    return [((event.clientX - b.left) / b.width) * 190 - 95, ((event.clientY - b.top) / b.height) * 190 - 95];
  }
  chart.onpointerdown = (e) => {
    if (api.locked()) return;
    e.preventDefault();
    const [x, z] = chartPoint(e);
    clearHint();
    if (e.button === 2 && api.mode) return api.setMode("");
    if (e.button === 2 || orders.includes(api.mode)) {
      // A whole island can be eight pixels across on a phone. Aim at its beacon.
      const target = api.game.islands.find((i) => Math.hypot(x - i.x, z - i.z) <= i.r) || { x, z };
      return api.order(target.x, target.z, null, e.shiftKey);
    }
    dragged = e.pointerId;
    chart.setPointerCapture(dragged);
    api.focus(x, z);
  };
  chart.onpointermove = (e) => {
    const [x, z] = chartPoint(e);
    if (dragged === e.pointerId) {
      clearHint();
      api.focus(x, z);
      return;
    }
    if (e.pointerType !== "mouse") return;
    const island = api.game.islands.find((i) => Math.hypot(x - i.x, z - i.z) <= i.r);
    if (!island) return placeHint(chart, about.chart);
    const owner = island.seen ? ["Neutral", "Sunward", "Vesper"][island.owner] : "Unexplored";
    placeHint(chart, `<strong>${esc(island.name)}</strong><div>${owner} · ${cap(island.resource)}</div>`);
  };
  chart.onlostpointercapture = () => {
    dragged = null;
  };

  let fromMenu = false;
  function open(page) {
    if (page === "help") fromMenu = section === "menu";
    clearHint();
    api.modal = true;
    section = page;
    const g = api.game;
    const options = (cmd, label, cls = "") => button(cmd, label, label, cls);
    const back = options("back", "Back");
    const pages = {
      menu: () => [
        "Dominion",
        `<p>${cap(g.difficulty)} · ${clock(g.time)}<br><span id="save">${esc(api.saveStatus)}</span></p>
        ${options("resume", "Return to the sea", "primary")}${options("help", "Field guide")}
        <div class="pair">${options("mute", api.muted ? "Enable sound" : "Mute sound")}${options("night", api.night ? "Daylight" : "Nightfall")}</div>
        ${options("speed", `Game speed · ${api.speed}×`)}${options("difficulty", "New campaign")}`,
      ],
      help: () => ["Field guide", `<p>${esc(g.objective)}</p>${guide()}${options("back", "Back", "primary")}`],
      difficulty: () => [
        "New campaign",
        `<p>Set the strength of the Vesper Crown.</p>${["peace", "easy", "normal", "hard"].map((k) => options(k, k === "peace" ? "Peaceful · No enemies" : cap(k))).join("")}${back}`,
      ],
      confirm: () => [
        "Set sail anew?",
        `<p>A new ${pending === "peace" ? "peaceful" : pending} campaign will replace this one, including its saved progress.</p>${options("restart", "Replace campaign", "primary")}${back}`,
      ],
      win: () => [
        "Victory",
        `<p>The Sunward Sea is yours.<br>Campaign time · ${clock(g.time)}</p>${options("continue", "Keep playing", "primary")}${options("difficulty", "New campaign")}`,
      ],
      lose: () => [
        "Defeat",
        `<p>The Sun Court has fallen.<br>Campaign time · ${clock(g.time)}</p>${options("difficulty", "New campaign", "primary")}`,
      ],
    };
    const [heading, body] = pages[page]();
    dialog.innerHTML = `${icon("crest", 54)}${filigree}<h1 id="heading">${heading}</h1>${body}`;
    if (!dialog.open) dialog.showModal();
    const focus = page === "confirm" ? "[data-cmd=back]" : page === "help" ? ".manual" : "button";
    dialog.querySelector(focus)?.focus({ preventScroll: true });
    dialog.scrollTop = 0;
  }
  function close() {
    api.modal = false;
    section = "";
    dialog.close();
  }
  function escape() {
    if (section === "confirm") open("difficulty");
    else if (section === "help" && !fromMenu) close();
    else if (["difficulty", "help"].includes(section)) open(api.game.result || "menu");
    else if (section === "menu") close();
    else if (section) return true;
    else if (building) building = false;
    else return false;
    return true;
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    escape();
  };
  function menuAction(k) {
    if (k === "back") return escape();
    if (k === "resume") return close();
    if (["restart", "continue"].includes(k)) {
      close();
      api.action(k, pending);
      return;
    }
    if (k === "speed") {
      speed();
      open("menu");
      return;
    }
    if (["mute", "night"].includes(k)) {
      api.action(k);
      open("menu");
      return;
    }
    if (["easy", "normal", "hard", "peace"].includes(k)) {
      pending = k;
      open("confirm");
      return;
    }
    open(k);
  }
  return { update, toast, escape };
}

function guide() {
  return `<div class="manual" tabindex="0"><h2>Take the sky</h2>
  Press Begin to start time. Hold six islands and, outside Peaceful mode, destroy the enemy citadel in the northeast. Send ships to an island’s center and keep rivals out for about ten seconds. Destroy enemy Sun lances and the Sun Court before claiming defended islands. Keep your own Court standing: it repairs nearby ships.
  <h2>Captains</h2>
  Select a portrait to find your captain. Shift adds to your selection. Call a maneuver beside the portrait to empower every friendly ship within ${radius} units, selected or not. Nia (Z) lends speed, Sora (C) rapid fire, Irio (V) protection. If a captain loses a ship, commission a new hull of the same class to bring them back.
  <h2>Grow a fleet</h2>
  Build on your islands. Mills harvest ore; spires harvest aether. Match the island’s resource for double output. Select a shipyard to commission ships or set a rally point. Click a queued job to cancel. Each shipyard adds five berths. An academy unlocks research and dreadnoughts.
  <h2>Command</h2>
  Click or tap to select. Double-click for the same class, Shift to toggle, drag a box to select a group. Tap a destination or enemy to send ships, or right-click. Shift chains orders. Right-click or Esc cancels targeting. On touch, hold then drag to select, or to preview construction before lifting to place.
  <h2>Navigate</h2>
  Drag the chart, drag the world with a finger or middle button, or use WASD / arrows. Wheel, pinch or + / − to zoom. Q / E rotates. Space centers selection; Home returns to base.
  <h2>Shortcuts</h2>
  P pauses time while you give orders. B opens construction; F selects your fleet. M move · T attack · R patrol · H hold · X stop. Shift + 1–9 assigns a group. Number to recall, twice to center.<br><br>
  Hold a command button to inspect it on touch. Use Crew to associate ships and islands with agents or tasks. These links are optional.</div>`;
}

// The chart is north-up. One unit of the drawing equals one unit on the sea.
function map(ctx, api) {
  ctx.setTransform(2, 0, 0, 2, 190, 190);
  ctx.clearRect(-95, -95, 190, 190);
  for (const isle of api.game.islands) drawIsland(ctx, isle);
  drawRoute(ctx, api.selection[0]);
  for (const e of api.game.entities) {
    if (!e.visible && e.owner !== 1) continue;
    if (e.ship || e.kind === "citadel") drawBlip(ctx, e, api.selection.includes(e));
  }
  ctx.beginPath();
  for (const [u, v] of [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ]) {
    const p = api.ground(innerWidth * u, innerHeight * v);
    ctx.lineTo(p.x, p.z);
  }
  ctx.closePath();
  ctx.fillStyle = "#a8ffed22";
  ctx.fill();
  ctx.lineWidth = 1.35;
  ctx.strokeStyle = "#fff5d2";
  ctx.stroke();
}
function drawRoute(c, lead) {
  if (lead?.owner !== 1 || !lead.orders.length) return;
  c.save();
  c.beginPath();
  c.moveTo(lead.x, lead.z);
  for (const p of lead.orders) c.lineTo(p.x, p.z);
  c.lineWidth = 1.6;
  c.strokeStyle = "#fff3bd";
  c.setLineDash([3, 2]);
  c.stroke();
  c.restore();
}
function drawIsland(c, i) {
  c.beginPath();
  for (let j = 0; j < 24; j++) {
    const a = (Math.PI * j) / 12,
      r = i.r * (0.87 + 0.11 * Math.cos(a * 4 + i.id) + 0.08 * Math.sin(a * 7));
    c.lineTo(i.x + Math.cos(a) * r, i.z + Math.sin(a) * r);
  }
  c.closePath();
  c.strokeStyle = "#8eddfe22";
  c.lineWidth = 5;
  c.stroke();
  const side = i.seen || i.owner === 1 ? i.owner : 0;
  c.fillStyle = ["#af9368", "#409f8c", "#a63d48"][side];
  c.fill();
  c.strokeStyle = ["#f3d7a5", "#73fbe1", "#ff8785"][side];
  c.lineWidth = 1.2;
  c.stroke();
  c.fillStyle = "#153144";
  c.fillRect(i.x - 1.5, i.z - 1.5, 3, 3);
}
function drawBlip(c, e, selected) {
  c.save();
  c.translate(e.x, e.z);
  c.rotate(e.ship ? -e.angle : Math.PI / 4);
  c.fillStyle = selected ? "#fffacc" : e.owner === 1 ? "#76fff3" : "#ff5458";
  c.strokeStyle = "#0d2b3c";
  c.lineWidth = 1.1;
  c.beginPath();
  if (e.ship) {
    c.moveTo(0, 3);
    c.lineTo(-2, -2);
    c.lineTo(2, -2);
    c.closePath();
  } else c.rect(-3, -3, 6, 6);
  c.fill();
  c.stroke();
  c.restore();
}
