import { useEffect, useState } from "react";

// A modal confirmation; resolves true only for the named action. A list body prints each consequence as a fact.
export function ask(title: string, body: string | string[], verb: string) {
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "confirm";
    const form = document.createElement("form");
    form.method = "dialog";
    form.className = "form";
    const heading = document.createElement("h2");
    heading.textContent = title;
    const text = document.createElement(typeof body === "string" ? "p" : "ul");
    if (typeof body === "string") text.textContent = body;
    else {
      text.className = "facts";
      text.append(...body.map((fact) => Object.assign(document.createElement("li"), { textContent: fact })));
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
    no.focus();
  });
}

// Copies a value; the control says "copied" until it returns to rest.
export function Copy({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const rest = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(rest);
  }, [copied]);
  return (
    <button
      type="button"
      className="copy"
      data-copied={copied}
      title={`Copy ${value}`}
      onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}
    >
      <span aria-live="polite">{copied ? "copied" : "copy"}</span>
    </button>
  );
}
