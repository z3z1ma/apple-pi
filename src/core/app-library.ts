// Editorial copy and the exact files we ship. Settings and setup belong to the apps.
export const catalog = {
  "activity-factory": {
    name: "Activity Factory",
    kind: "Inbox · Agents · Service",
    purpose:
      "Give incoming activity a first reader. Triage reviews each change and hands the ones worth discussing to a coordinator.",
    details:
      "Start with sample activity. Connect a source and authorize background work separately. Agents can share private activity with a model provider and incur costs while the page is closed.",
    file: "Activity.html",
    support: ["setup.mjs", "ledger.mjs", "roles.mjs", "sources.mjs"],
    example: "Activity inbox and a handoff to the coordinator",
    stop: "Stop both Triage and Coordinator in the agent list. Move activity-factory out of the Triage agent’s services folder. Check Commands for running work before moving shared/activity-factory/.active aside.",
  },
  "second-opinion": {
    name: "Second opinion",
    kind: "Review · Two agents",
    purpose:
      "Give two independent readers the same brief. Compare their reasoning against the lines they cite before you decide.",
    details:
      "Review the brief before starting two paid agents. Their conversations and workspace history remain after removal. Stop either agent in the agent list.",
    file: "Second opinion.html",
    support: ["setup.mjs"],
    example: "Two assessments of the same brief",
  },
  "github-reviews": {
    name: "GitHub Reviews",
    kind: "Review · Optional service",
    purpose:
      "Find pull requests that need another look. Read diffs and discussion together, then ask an agent for a second pass.",
    details:
      "Try sample PRs or connect gh on this host. Details can share private code and discussion. Agents you ask to review post findings by default. You can choose comments yourself or ask for a read-only review.",
    file: "Reviews.html",
    support: ["desk.mjs", "setup.mjs"],
    example: "Review queue with a changed pull request selected",
    stop: "Move shared/services/github-reviews outside services. Check Commands for polling to end before moving shared/github-reviews/.active aside. Review agents run independently.",
  },
  "data-diff": {
    name: "Data diff",
    kind: "Workspace · JSON",
    purpose:
      "Compare workspace revisions or two local snapshots. Match records by key and draft a question with both revisions attached.",
    details:
      "Read saved workspace state on demand. Pasted JSON and local files stay in the page. Only you send drafts.",
    file: "Data diff.html",
    support: [],
    example: "Changes between two versions of a service rollout",
  },
} as const;
