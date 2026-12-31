export const $ = (id) => document.getElementById(id);
const icons = {
  sound: "M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14",
  guide: "M2 5l7-3 7 3 6-3v17l-6 3-7-3-7 3zM9 2v17M16 5v17",
  bag: "M4 8h16l1 13H3zM8 10V6a4 4 0 1 1 8 0v4",
  moon: "M19 17A9 9 0 0 1 8 4a9 9 0 1 0 11 13z",
  find: "M17 10a7 7 0 1 0-14 0 7 7 0 1 0 14 0M15 15l6 6",
  tasks: "M3 4h18v16H3zM9 4v16M15 4v16M5 8h2M11 11h2M17 8h2",
  home: "M2 11L12 3l10 8M5 9v12h14V9M10 21v-7h4v7",
  walk: "M15 4a1.6 1.6 0 1 0-3.2 0A1.6 1.6 0 1 0 15 4M5 13l2-4 5-2 4 5 4 1M12 7l-2 7 5 2 2 6M10 14l-2 5-4 3",
  names: "M3 5h18v14H3zM11 10a2 2 0 1 0-4 0 2 2 0 1 0 4 0M6 16q3-6 6 0M15 10h3M15 14h2",
  settings: "M3 6h4m4 0h10M3 12h10m4 0h4M3 18h5m4 0h9M7 4h4v4H7zM13 10h4v4h-4zM8 16h4v4H8z",
  close: "M6 6l12 12M6 18L18 6",
  rain: "M5 14a4 4 0 0 1 0-8 6 6 0 0 1 11 1 4 4 0 0 1 3 7M9 13l-2 4m7-4-4 8m8-5-2 4",
};
export function buttons() {
  document.querySelectorAll("[data-icon]").forEach((el) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", icons[el.dataset.icon]);
    svg.append(path);
    el.prepend(svg);
    if (el.title) el.setAttribute("aria-label", el.title);
  });
}
export function directory(roster, visit, meet) {
  const dialog = $("directory"),
    q = $("query"),
    list = $("choices");
  let choose;
  function render() {
    const term = q.value.toLowerCase().trim();
    list.replaceChildren();
    list.classList.toggle("visits", choose === visit);
    const rows = Array.from(roster.people.values()).filter((a) => a.name.toLowerCase().includes(term));
    rows.sort((a, b) => Number(b.name.toLowerCase().startsWith(term)) - Number(a.name.toLowerCase().startsWith(term)));
    for (const agent of rows) {
      const b = document.createElement("button"),
        small = document.createElement("small");
      const i = roster.seats.indexOf(agent.id);
      b.className = agent.working ? "active" : "";
      b.textContent = agent.name;
      small.textContent = (i >= 0 ? `Desk ${i + 1} · ` : "") + (agent.held ? "Held" : agent.state);
      b.append(small);
      b.onclick = () => {
        dialog.close();
        choose(agent.id);
      };
      list.append(b);
      if (choose === visit) {
        const talk = document.createElement("button");
        talk.textContent = "Meet";
        talk.setAttribute("aria-label", `Meet ${agent.name}`);
        talk.onclick = () => {
          dialog.close();
          meet(agent.id);
        };
        list.append(talk);
      }
    }
    if (!rows.length) {
      const p = document.createElement("p");
      p.textContent = "No matching people";
      list.append(p);
    }
  }
  q.oninput = render;
  dialog.onkeydown = (e) => {
    if (e.key === "Enter" && e.target === q) {
      e.preventDefault();
      list.firstElementChild?.click();
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      (e.target === q ? list.firstElementChild : e.target.nextElementSibling)?.focus();
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      (e.target.previousElementSibling ?? q).focus();
    }
  };
  $("cancel").onclick = () => dialog.close();
  return (fn = visit) => {
    choose = fn;
    q.value = "";
    render();
    dialog.showModal();
    q.focus();
  };
}
export function pointer(canvas, nav, room, click, hover, editor) {
  let drag = null;
  canvas.onpointerdown = (e) => {
    if (nav.busy && !nav.inspecting) return;
    hover(null);
    $("mix").hidden = true;
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    if (editor.begin(e.clientX, e.clientY)) return;
    drag = { x: e.clientX, y: e.clientY, d: 0, pan: e.shiftKey || e.button === 2 };
  };
  function aim(x, y) {
    return nav.inspecting ? room.inspect(nav.station, x, y) : room.pick(x, y);
  }
  canvas.onpointermove = (e) => {
    if (nav.busy && !nav.inspecting) return;
    if (editor.move(e.clientX, e.clientY)) return;
    if (!drag) {
      const hit = aim(e.clientX, e.clientY);
      canvas.style.cursor = hit ? "pointer" : "grab";
      hover(hit);
      return;
    }
    const x = e.clientX - drag.x,
      y = e.clientY - drag.y;
    drag.d += Math.hypot(x, y);
    if (drag.d > 4) nav.drag(x, y, drag.pan);
    drag.x = e.clientX;
    drag.y = e.clientY;
  };
  canvas.onpointerup = (e) => {
    editor.end();
    if (drag && drag.d <= 4 && !drag.pan) click(aim(e.clientX, e.clientY));
    drag = null;
  };
  canvas.onpointercancel = () => {
    drag = null;
    editor.end();
  };
  canvas.onpointerleave = () => hover(null);
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onwheel = (e) => {
    e.preventDefault();
    if (!nav.busy || nav.inspecting) nav.zoom(e.deltaY * (e.deltaMode === 1 ? 20 : 1));
  };
}
