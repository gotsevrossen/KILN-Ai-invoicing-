import Constants from 'expo-constants';

/** "0.2.44 (1a2b3c4)", plus the branch when it isn't main. Version rules: app.config.ts. */
export function appVersionText(): string {
  const config = Constants.expoConfig;
  const extra = config?.extra as { gitCommit?: string | null; gitBranch?: string | null } | undefined;
  const branch = extra?.gitBranch && extra.gitBranch !== 'main' ? ` · ${extra.gitBranch}` : '';
  return `${config?.version ?? ''}${extra?.gitCommit ? ` (${extra.gitCommit}${branch})` : ''}`;
}
