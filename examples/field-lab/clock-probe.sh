#!/bin/sh
# What UTC offset does Node use? Input: {"zone":"America/Asuncion","utc":"2025-07-01T12:00:00Z"}.
exec node -e '
  const input = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  const { zone, utc } = input ?? {};
  if (typeof zone !== "string" || zone.length > 80 || typeof utc !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(utc) || Object.keys(input).length !== 2 ||
      new Date(utc).toISOString() !== utc.replace("Z", ".000Z")) throw Error("Expected zone and UTC to the second");
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    .formatToParts(new Date(utc));
  const offset = parts.find(p => p.type === "timeZoneName").value;
  console.log(JSON.stringify({offset, node: process.version, tzdb: process.versions.tz}));
'
