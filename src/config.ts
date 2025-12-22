import { z } from "zod";

export interface Config {
  appId: number;
  privateKey: string;
  apiKey: string;
  allowedRepos?: Set<string>;
  defaultBaseBranch: string;
  writePathAllowlist: string[];
  port: number;
  maxFilesPerCommit: number;
  maxFileSizeBytes: number;
}

const configSchema = z.object({
  GITHUB_APP_ID: z.string().min(1),
  GITHUB_PRIVATE_KEY: z.string().min(1),
  MCP_API_KEY: z.string().min(1),
  ALLOWED_REPOS: z.string().optional(),
  DEFAULT_BASE_BRANCH: z.string().optional().default("main"),
  WRITE_PATH_ALLOWLIST: z.string().optional().default(""),
  PORT: z.string().optional().default("3000"),
  MAX_FILES_PER_COMMIT: z.string().optional().default("20"),
  MAX_FILE_SIZE_BYTES: z.string().optional().default("204800"),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = configSchema.parse(env);

  const allowedRepos = parsed.ALLOWED_REPOS
    ? new Set(
        parsed.ALLOWED_REPOS.split(",")
          .map((value) => value.trim())
          .filter(Boolean)
      )
    : undefined;

  const writePathAllowlist = parsed.WRITE_PATH_ALLOWLIST
    ? parsed.WRITE_PATH_ALLOWLIST.split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    : [];

  return {
    appId: Number(parsed.GITHUB_APP_ID),
    privateKey: parsed.GITHUB_PRIVATE_KEY,
    apiKey: parsed.MCP_API_KEY,
    allowedRepos,
    defaultBaseBranch: parsed.DEFAULT_BASE_BRANCH,
    writePathAllowlist,
    port: Number(parsed.PORT),
    maxFilesPerCommit: Number(parsed.MAX_FILES_PER_COMMIT),
    maxFileSizeBytes: Number(parsed.MAX_FILE_SIZE_BYTES),
  };
}
