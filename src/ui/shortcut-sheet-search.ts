// Use the same vocabulary for the printed keycaps and the words people type.
// Keep punctuation: /, ?, [ and + are shortcuts in their own right.
const names: Record<string, string> = {
  "⌘": "cmd",
  "⌃": "ctrl",
  "⌥": "alt",
  "⇧": "shift",
  "↑": "up",
  "↓": "down",
  "←": "left",
  "→": "right",
  "+": "plus",
  "-": "minus",
  "/": "slash",
  ".": "period",
  "?": "question",
  "@": "@",
  "[": "[",
  "]": "]",
};
const aliases: Record<string, string> = {
  command: "cmd",
  control: "ctrl",
  option: "alt",
  opt: "alt",
  escape: "esc",
  return: "enter",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  spacebar: "space",
};

function keyWords(text: string) {
  return text
    .toLowerCase()
    .replace(/\b(ctrl|control|cmd|command|option|opt|alt|shift)\s*\+/g, "$1 ")
    .replace(/[⌘⌃⌥⇧↑↓←→+./?@[\]-]/g, (symbol) => ` ${names[symbol]} `)
    .trim()
    .split(/\s+/)
    .map((word) => (Object.hasOwn(aliases, word) ? aliases[word]! : word));
}

export function shortcutFilter(query: string) {
  const words = keyWords(query);
  return (title: string, binding: { keys: string[][]; does: string }) => {
    if (!query.trim()) return true;
    const description = `${title} ${binding.does}`.toLowerCase();
    const keys = keyWords(binding.keys.flat().join(" "));
    return words.every((word) => keys.includes(word) || (word.length > 1 && description.includes(word)));
  };
}
