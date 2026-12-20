// Compatibility entry point for existing operator scripts, including positional join.
import { roster } from "../src/network-roster.ts";
import { NetworkProblem } from "../src/network-files.ts";

try {
  console.log(JSON.stringify(roster(process.argv[2], process.argv.slice(3))));
} catch (error) {
  console.error(
    error instanceof NetworkProblem
      ? error.message
      : "Operation failed. Check configuration, permissions and unused output path.",
  );
  process.exitCode = 1;
}
