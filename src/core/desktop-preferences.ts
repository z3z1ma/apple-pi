import { z } from "zod";

// Only presentation controls with a closed value shape. Not an origin storage dump:
// do not include drafts, auth, navigation history or arbitrary strings.
export const spellLanguageId = z.enum(["verbs", "conversation", "concepts", "magic"]);
export const paletteId = z.enum([
  "apple-pi",
  "github",
  "nord",
  "catppuccin",
  "tokyo-night",
  "dracula",
  "rose-pine",
  "solarized",
  "gruvbox",
  "everforest",
  "one",
  "contrast",
]);
export const frameOpacity = z.int().min(60).max(100);
export const soundId = z.enum(["chime", "bubble", "arcade", "sparkle"]);
export const layoutPreference = z.object({
  rail: z.number().optional(),
  panel: z.number().optional(),
  labels: z.boolean().optional(),
  folded: z.boolean().optional(),
  even: z.boolean().optional(),
});
const coordinate = z.number().min(0).max(1);
export const deferredNeeds = z.record(
  z.string().regex(/^(?:(?:request|elicitation|consultation):\d+|(?:choice|services):[0-9a-f]{16})$/),
  z.int().nonnegative(),
);
const fingerprint = z.string().regex(/^[0-9a-f]{16}$/);
const railLayout = z.strictObject({
  folded: z.array(z.enum(["apps", "needs", "agents", "machine"])),
  order: z.record(fingerprint, z.array(fingerprint)),
});
// Presentation-only identity: no file paths, titles or service names in desktop preferences.
export function preferenceId(source: string) {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < source.length; i++)
    hash = BigInt.asUintN(64, (hash ^ BigInt(source.charCodeAt(i))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}

// Migrate saved data only. The desktop write schema still requires current section names.
export const storedRailLayout = railLayout
  .extend({ folded: z.array(railLayout.shape.folded.element.or(z.literal("instruments"))) })
  .transform(({ folded, order }): z.infer<typeof railLayout> => {
    const sections = order[preferenceId("sections")];
    const index = sections?.indexOf(preferenceId("instruments")) ?? -1;
    if (sections && index >= 0) sections[index] = preferenceId("apps");
    return { folded: folded.map((id) => (id === "instruments" ? "apps" : id)), order };
  });
export const nucleusPreference = z.strictObject({
  workspace: fingerprint,
  focus: z.uuid(),
  lens: z.enum(["orbit", "gravity", "constellation"]),
});
// Only the user's short caption, never a title, path or executable icon from app metadata.
export const navigationIcons = [
  "app",
  "git-pull-request",
  "inbox",
  "activity",
  "chart",
  "code",
  "book",
  "calendar",
  "clock",
  "star",
  "layers",
  "grid",
  "search",
  "check",
  "terminal",
  "folder",
] as const;
export const nativePlaces = [
  "nucleus",
  "agents",
  "tasks",
  "direction",
  "time",
  "catchUp",
  "decisions",
  "supervisor",
  "codebase",
  "changes",
  "ideas",
  "canvas",
  "terminals",
  "browsers",
  "apps",
] as const;
const appId = z.string().regex(/^[0-9a-f]{64}$/);
const navKey = z.union([z.enum(nativePlaces), appId]);
export const navigationPreference = z.record(
  fingerprint,
  z.strictObject({
    order: z.array(navKey),
    hidden: z.array(z.enum(nativePlaces)),
    apps: z.record(
      appId,
      z.strictObject({
        task: z.int().positive().optional(),
        label: z
          .string()
          .max(24)
          .regex(/^[^\p{Cc}\p{Bidi_Control}]*$/u)
          .optional(),
        icon: z.enum(navigationIcons).optional(),
      }),
    ),
  }),
);
export const desktopPreferences = z
  .strictObject({
    "apple-pi-chat-background": z.boolean(),
    "apple-pi-chat-wide": z.boolean(),
    "apple-pi-nucleus": nucleusPreference,
    "apple-pi-workspace-report": fingerprint,
    "apple-pi-palette": paletteId,
    "apple-pi-frame-opacity": frameOpacity,
    "apple-pi-spell-language": spellLanguageId,
    "apple-pi-theme": z.enum(["system", "light", "dark"]),
    "apple-pi-notification-sound": z.strictObject({ muted: z.boolean(), sound: soundId }),
    "apple-pi-layout": layoutPreference.strict(),
    "apple-pi-catch-up": z.tuple([z.int().nonnegative(), z.int().nonnegative()]),
    "apple-pi-read": z.record(z.uuid(), z.int().nonnegative()),
    "apple-pi-seen": z.record(z.uuid(), z.int().min(-1)),
    "apple-pi-done": z.record(z.uuid(), z.int().min(-1).nullable()),
    "apple-pi-deferred": deferredNeeds,
    "apple-pi-snooze": z.record(z.uuid(), z.int().nonnegative()),
    "apple-pi-rail-layout": railLayout,
    "apple-pi-agent-folders": z.boolean(),
    "apple-pi-navigation": navigationPreference,
    "apple-pi-rail-order": z.array(z.uuid()),
    "apple-pi-folds": z.record(z.uuid(), z.boolean()),
    "apple-pi:codebase-composer-position": z.strictObject({ x: coordinate, y: coordinate }),
  })
  .partial();
export type DesktopPreferences = z.infer<typeof desktopPreferences>;
export const storedDesktopPreferences = desktopPreferences.extend({
  "apple-pi-rail-layout": storedRailLayout.optional(),
});
