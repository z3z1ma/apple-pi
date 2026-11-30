import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { readSource } from "../src/activity-poller.js";
import { readAdo } from "../src/ado-activity.js";

const NOW = Date.parse("2026-11-25T12:00:00Z");

test("Azure DevOps stays unread until Settings has an organization", async () => {
	const directory = mkdtempSync(join(tmpdir(), "ado-activity-"));
	try {
		await expect(readAdo(undefined, undefined, NOW, new AbortController().signal)).rejects.toThrow(/not configured/);
		await expect(readSource(directory)("ado", undefined, NOW, new AbortController().signal)).rejects.toThrow(
			/not configured/,
		);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
