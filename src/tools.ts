import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

export const githubReadFileSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  ref: z.string().optional(),
  path: z.string().min(1),
});

export const githubListDirSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  ref: z.string().optional(),
  path: z.string().optional().default(""),
});

export const commitFileSchema = z.object({
  path: z.string().min(1),
  content_utf8: z.string().default(""),
});

export const githubCommitFilesSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  base_branch: z.string().optional(),
  new_branch: z.string().min(1),
  message: z.string().min(1),
  files: z.array(commitFileSchema).min(1),
  allow_workflows: z.boolean().optional().default(false),
  allow_existing_branch: z.boolean().optional().default(false),
});

export const githubCreatePrSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  base_branch: z.string().optional(),
  head_branch: z.string().min(1),
  title: z.string().min(1),
  body: z.string().optional(),
  draft: z.boolean().optional().default(false),
});

export const githubGetRepoInfoSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
});

export type ToolSchemas = {
  github_read_file: typeof githubReadFileSchema;
  github_list_dir: typeof githubListDirSchema;
  github_commit_files: typeof githubCommitFilesSchema;
  github_create_pr: typeof githubCreatePrSchema;
  github_get_repo_info: typeof githubGetRepoInfoSchema;
};

export const toolSchemas: ToolSchemas = {
  github_read_file: githubReadFileSchema,
  github_list_dir: githubListDirSchema,
  github_commit_files: githubCommitFilesSchema,
  github_create_pr: githubCreatePrSchema,
  github_get_repo_info: githubGetRepoInfoSchema,
};

export interface ToolDefinition {
  name: keyof ToolSchemas;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const toolDefinitions: ToolDefinition[] = [
  {
    name: "github_read_file",
    description: "Read a UTF-8 file from a GitHub repository at a specific ref or branch.",
    inputSchema: zodToJsonSchema(githubReadFileSchema as any, { name: "github_read_file" })as any,
  },
  {
    name: "github_list_dir",
    description: "List files and directories at a path in a GitHub repository.",
    inputSchema: zodToJsonSchema(githubListDirSchema as any, { name: "github_list_dir" })as any,
  },
  {
    name: "github_commit_files",
    description: "Commit multiple files atomically to a new branch created from base_branch.",
    inputSchema: zodToJsonSchema(githubCommitFilesSchema as any, { name: "github_commit_files" }),
  },
  {
    name: "github_create_pr",
    description: "Create a pull request between a base branch and a head branch.",
    inputSchema: zodToJsonSchema(githubCreatePrSchema as any, { name: "github_create_pr" }) as any,
  },
  {
    name: "github_get_repo_info",
    description: "Fetch repository metadata including default branch and visibility.",
    inputSchema: zodToJsonSchema(githubGetRepoInfoSchema as any, { name: "github_get_repo_info" }) as any,
  },
];
