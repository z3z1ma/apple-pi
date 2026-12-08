// Optional human-operated sign-in. No browser inspection or API authentication.
import { spawn } from 'node:child_process';
import { mkdir, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const signIn = 'https://slack.com/signin';
const profileName = '.apple-pi-slack-browser';

export interface BrowserLoginHost {
  platform: string;
  home: string;
  uid: number;
  launch: (executable: string, args: readonly string[]) => Promise<void>;
}

/** Prepare a dedicated local browser directory and launch a visible ordinary browser.
 * Never read profile files, connect to browser debugging ports or handle credentials.
 * Host injection is for offline tests; CLI supplies the normal local host.
 */
export async function launchSlackBrowser(host: BrowserLoginHost): Promise<void> {
  if (host.platform !== 'darwin') throw new Error('browser_login_requires_macos');
  if (!isAbsolute(host.home) || !Number.isSafeInteger(host.uid) || host.uid < 0) {
    throw new Error('browser_login_invalid_home');
  }
  const profile = join(host.home, profileName);
  try {
    await mkdir(profile, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw new Error('browser_login_profile_unavailable');
  }
  const stat = await lstat(profile).catch(() => { throw new Error('browser_login_profile_unavailable'); });
  if (!stat.isDirectory() || stat.uid !== host.uid || (stat.mode & 0o777) !== 0o700) {
    throw new Error('browser_login_profile_not_private');
  }
  try {
    await host.launch(chrome, [`--user-data-dir=${profile}`, '--new-window', signIn]);
  } catch {
    throw new Error('browser_login_launch_failed');
  }
}

async function launch(executable: string, args: readonly string[]): Promise<void> {
  // Pass only the environment necessary for an ordinary local GUI process,
  // rather than propagating API secrets that may be in the caller's environment.
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['HOME', 'USER', 'LOGNAME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE']) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: 'ignore', shell: false, env });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

if (import.meta.main) {
  if (process.argv.length !== 2) {
    console.error('Usage: node examples/activity/slack-browser-login.ts');
    process.exitCode = 1;
  } else {
    try {
      await launchSlackBrowser({ platform: process.platform, home: homedir(), uid: process.getuid?.() ?? -1, launch });
      console.log('Browser launch requested. Continue manually in Chrome; this does not authorize the Slack API client.');
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'browser_login_failed');
      process.exitCode = 1;
    }
  }
}
