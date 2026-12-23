import { useEffect, useState } from "react";

type ReviewGroup = { heading: string; items: { name: string; detail: string }[] };

function reviewFact(fact: string | ReviewGroup) {
  const item = document.createElement("li");
  if (typeof fact === "string") {
    item.textContent = fact;
    return item;
  }
  item.className = "confirm-review";
  const heading = document.createElement("h3");
  heading.textContent = fact.heading;
  const list = document.createElement("dl");
  for (const { name, detail } of fact.items) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = name;
    description.textContent = detail;
    row.append(term, description);
    list.append(row);
  }
  item.append(heading, list);
  return item;
}

// A modal confirmation; resolves true only for the named action. A list body prints each consequence as a fact.
export function ask(title: string, body: string | (string | ReviewGroup)[], verb: string) {
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "confirm";
    dialog.setAttribute("aria-label", title);
    const form = document.createElement("form");
    form.method = "dialog";
    form.className = "form";
    const heading = document.createElement("h2");
    heading.textContent = title;
    const text = document.createElement(typeof body === "string" ? "p" : "ul");
    if (typeof body === "string") text.textContent = body;
    else {
      text.className = "facts";
      text.append(...body.map(reviewFact));
      text.tabIndex = 0;
    }
    const row = document.createElement("div");
    row.className = "row";
    const no = document.createElement("button");
    no.className = "btn";
    no.value = "no";
    no.textContent = "Cancel";
    const yes = document.createElement("button");
    yes.className = "btn primary stop";
    yes.value = "yes";
    yes.textContent = verb;
    row.append(no, yes);
    form.append(heading, text, row);
    dialog.append(form);
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "yes");
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    no.focus({ preventScroll: true });
    dialog.scrollTop = 0;
  });
}

// Copies a value; the control says "copied" until it returns to rest.
export function Copy({ value, label }: { value: string; label?: string }) {
  const [status, setStatus] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!status) return;
    const rest = setTimeout(() => setStatus(null), 1600);
    return () => clearTimeout(rest);
  }, [status]);
  return (
    <button
      type="button"
      className="copy"
      data-copied={status === "copied"}
      title={label ?? `Copy ${value}`}
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setStatus("copied");
        } catch {
          setStatus("failed");
        }
      }}
    >
      <span aria-live="polite">{status === "failed" ? "not copied" : (status ?? "copy")}</span>
    </button>
  );
}
