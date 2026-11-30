## file

Successful sign-in invalidates pre-sign-in assigned/recent results and permits fresh reads.
Why: signed-out failures no longer describe the current credential state.

A page panel without `catalog` is Confluence. SharePoint opens must set `catalog: "sharepoint"` or the reader calls `confluencePage` with a SharePoint URI.
Why: the same panel type serves both catalogs, and the old Confluence opens omit the field.

## symbol:atlassian.askSignIn

Opens Settings through the `open-tab` intent and counts the request; `atlassian-settings.tsx` answers a count it has not seen, even when it mounts only after the request (Settings was not the open tab), and puts the cursor in the sign-in form.
Why: the side panel mounts Settings only when its tab opens, so a ref initialised on mount saw the request as already answered and never focused the form.
Coupled: apps/agent-workplace/web/overlay/places/atlassian-settings.tsx, apps/agent-workplace/web/view-state.ts, apps/agent-workplace/web/overlay/interface/interface.tsx
