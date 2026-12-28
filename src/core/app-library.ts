export const githubLogin = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;

export const catalog = {
  "github-reviews": {
    file: "Reviews.html",
    name: "GitHub Reviews",
    details:
      "Requires Node.js 26+ on the host, including for demo mode. The page runs host commands to manage a shared queue. It never posts reviews to GitHub.",
    purpose:
      "See which pull requests need another look. Find new commits since your review and snooze requests until tomorrow.",
    example: "Review queue with a changed pull request selected",
  },
  "data-diff": {
    file: "Data diff.html",
    name: "Data diff",
    details:
      "Starts with a sample rollout. Paste, open or drop JSON to replace it. The bundled page doesn’t store your data, use the network or run host commands.",
    purpose:
      "Compare two JSON snapshots. Match records by key and see exactly which fields changed, appeared or disappeared.",
    example: "Changes between two versions of a service rollout",
  },
} as const;
