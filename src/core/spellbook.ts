import type { DesktopPreferences } from "./desktop-preferences.ts";

export type SpellLanguage = NonNullable<DesktopPreferences["apple-pi-spell-language"]>;

// One incantation per Markdown file. The keys stay stable for Pi and old muscle memory.
// Reading order is editorial, independent of filenames and the selected vocabulary.
function shelf(shelf: string) {
  return (verbs: string, conversation: string, concepts: string, magic: string) => ({
    shelf,
    names: { verbs, conversation, concepts, magic },
  });
}

const ambition = shelf("When I’m thinking too small");
const direction = shelf("When I don’t know what I want");
const belief = shelf("When I might be wrong");
const discovery = shelf("When I need to know");
const invention = shelf("When the obvious answer won’t do");
const taste = shelf("When it works but doesn’t sing");
const learning = shelf("When I want to understand");
const agency = shelf("When I want to let go");
const building = shelf("When it’s time to build");
const friction = shelf("When the work fights back");
const continuity = shelf("When I’ve lost the thread");
const memory = shelf("When something is worth keeping");

export const spellbook: Readonly<Record<string, { shelf: string; names: Record<SpellLanguage, string> }>> = {
  aspire: ambition("aspire", "think-bigger", "moonshot", "ascend"),
  deepen: ambition("deepen", "what-would-an-expert-do", "professional-rigor", "mastery"),
  transcend: ambition("transcend", "what-if-we-could", "post-scarcity", "unshackle"),
  uproot: ambition("uproot", "why-do-we-need-it", "root-problem", "banish"),
  pursue: ambition("pursue", "go-further", "frontier", "everflame"),

  listen: direction("listen", "think-with-me", "sounding-board", "echo"),
  grill: direction("question", "grill-me", "socratic-method", "mindfire"),
  wayfinder: direction("navigate", "where-next", "decision-tree", "north-star"),
  "to-questionnaire": direction("ask", "who-knows", "field-interview", "sending"),
  choose: direction("choose", "what-would-you-do", "opportunity-cost", "oracle"),

  challenge: belief("challenge", "push-back", "dissent", "dispel"),
  steelman: belief("steelman", "change-my-mind", "opposing-case", "mirror"),
  "second-opinion": belief("consult", "fresh-eyes", "independent-judgment", "summon"),
  duel: belief("compare", "which-wins", "adversarial-collaboration", "trial-by-fire"),
  falsify: belief("falsify", "prove-me-wrong", "counterexample", "shatter"),
  foresee: belief("foresee", "how-could-this-fail", "premortem", "foresight"),

  research: discovery("research", "find-out", "primary-sources", "scry"),
  witness: discovery("distinguish", "how-can-we-tell", "crucial-experiment", "reveal"),
  measure: discovery("measure", "does-it-help", "controlled-trial", "scales"),
  formalize: discovery("formalize", "prove-it", "formal-verification", "seal"),
  sieve: discovery("sift", "what-stands-out", "outliers", "dowsing"),
  calibrate: discovery("calibrate", "can-we-trust-it", "goodharts-law", "true-sight"),
  unmask: discovery("unmask", "would-we-catch-it", "fault-injection", "trickster"),

  reimagine: invention("reimagine", "start-over", "first-principles", "rebirth"),
  borrow: invention("borrow", "who-else-solved-this", "analogical-transfer", "portal"),
  "design-it-twice": invention("diverge", "what-else", "design-space", "prism"),
  prototype: invention("prototype", "let-me-try", "proof-of-concept", "conjure"),
  explore: invention("explore", "fan-out", "parallel-discovery", "scatter"),
  graft: invention("graft", "keep-the-best-bits", "synthesis", "fusion"),
  relay: invention("relay", "pass-it-on", "clean-room", "phoenix"),
  escape: invention("escape", "are-we-stuck", "local-optimum", "break-the-spell"),

  notice: taste("notice", "look-again", "habituation", "awaken"),
  inhabit: taste("inhabit", "i-just-got-here", "beginners-mind", "shapeshift"),
  polish: taste("polish", "make-it-sing", "craftsmanship", "charm"),
  subtract: taste("subtract", "let-it-speak", "affordance", "invisibility"),
  compose: taste("compose", "what-else-could-it-do", "composability", "alchemy"),
  surprise: taste("surprise", "surprise-me", "serendipity", "wonder"),

  "wait-what": learning("clarify", "wait-what", "plain-language", "lift-the-fog"),
  teach: learning("teach", "teach-me", "active-learning", "initiation"),
  predict: learning("predict", "let-me-guess", "mental-model", "second-sight"),
  "domain-model": learning("define", "what-do-we-mean", "domain-model", "true-names"),
  instrument: learning("illuminate", "show-me", "instrumentation", "looking-glass"),
  trace: learning("trace", "how-did-we-get-here", "archaeology", "timewalk"),

  steward: agency("steward", "take-it-from-here", "ownership", "guardian"),
  "watch-pr": agency("watch", "keep-an-eye-out", "pr-readiness", "sentinel"),
  conserve: agency("conserve", "spare-my-attention", "attention-budget", "stillness"),
  automate: agency("automate", "never-again", "division-of-labor", "animate"),
  adapt: agency("adapt", "fit-me", "personal-software", "enchant"),

  "to-spec": building("specify", "write-it-down", "specification", "inscribe"),
  "to-tasks": building("divide", "break-it-down", "vertical-slices", "cleave"),
  untangle: building("untangle", "why-must-we-coordinate", "decoupling", "free-the-threads"),
  tdd: building("test", "show-me-red", "test-first", "red-to-green"),
  review: building("review", "check-my-work", "code-review", "rune-sight"),
  "review-loop": building("refine", "make-it-hold-up", "independent-review", "temper"),
  "perfect-docs": building("document", "can-they-follow", "reader-journey", "grimoire"),

  diagnose: friction("diagnose", "why-is-it-broken", "root-cause", "unravel"),
  simplify: friction("simplify", "what-can-go", "occams-razor", "vanish"),
  "agent-proof": friction("audit", "where-will-we-slip", "mistake-proofing", "ward"),
  "architecture-convergence": friction("unify", "bring-it-together", "conceptual-integrity", "transmute"),
  "context-ablation": friction("ablate", "do-we-need-this", "ablation-study", "silence"),
  preserve: friction("preserve", "what-must-stay", "invariants", "bind"),
  interrupt: friction("interrupt", "what-if-we-stop", "recoverability", "resurrection"),

  "resume-work": continuity("resume", "catch-me-up", "situational-awareness", "reawaken"),
  compact: continuity("condense", "clear-your-head", "working-memory", "lighten"),
  handoff: continuity("brief", "bring-them-up-to-speed", "handover", "telepathy"),
  modernize: continuity("reconcile", "does-this-still-fit", "branch-recovery", "restore"),

  retro: memory("reflect", "what-did-we-learn", "retrospective", "recall"),
  distill: memory("distill", "make-it-a-spell", "spellcraft", "bottle"),
  "write-for-agents": memory("edit", "make-every-word-count", "instruction-design", "sharpen"),
  crystallize: memory("crystallize", "make-it-stick", "executable-knowledge", "carve-in-stone"),
};
