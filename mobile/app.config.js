/* global __dirname */
const { execSync } = require('node:child_process');

/**
 * KILN's version, worked out from git when the app is built: 0.<merges>.<commits since the last
 * merge>. Each merge into main moves the middle number; each commit after it, the last.
 * Store builds (the "production" profile sets KILN_STORE_BUILD) use app.json's version instead, which
 * is what the App Store shows: raise it by hand for each release. So do builds without git.
 */
function git(args) {
  return execSync(`git ${args}`, { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
}

function fromGit() {
  try {
    const merges = Number(git('rev-list --merges --count HEAD'));
    const lastMerge = merges ? git('log --merges -1 --format=%H') : '';
    const since = Number(git(`rev-list --count ${lastMerge ? `${lastMerge}..HEAD` : 'HEAD'}`));
    if (!Number.isInteger(merges) || !Number.isInteger(since)) return null;
    return { version: `0.${merges}.${since}`, commit: git('rev-parse --short HEAD'), branch: git('rev-parse --abbrev-ref HEAD') };
  } catch {
    return null;
  }
}

/** @param {{ config: import('expo/config').ExpoConfig }} context */
module.exports = ({ config }) => {
  const build = fromGit();
  return {
    ...config,
    version: build && process.env.KILN_STORE_BUILD !== '1' ? build.version : config.version,
    extra: { ...config.extra, gitCommit: build ? build.commit : null, gitBranch: build ? build.branch : null },
  };
};
