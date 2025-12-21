import type { FastifyReply, FastifyRequest } from "fastify";
import { posix as path } from "path";
import type { Config } from "./config.js";

const DEFAULT_BLOCKED_SEGMENTS = [".env", ".git", "secrets", "id_rsa", "id_dsa", ".ssh", ".github"];
const BLOCKED_KEY_EXTENSIONS = [".pem", ".key", ".p12", ".pfx", ".crt", ".cer"];

const WORKFLOW_DIRECTORY = ".github/workflows";

export function apiKeyHook(config: Config) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const headerKey = request.headers["x-api-key"];
    const providedKey = Array.isArray(headerKey) ? headerKey[0] : headerKey;

    if (!providedKey || providedKey !== config.apiKey) {
      reply.code(401).send({ error: "Unauthorized" });
      return reply;
    }
  };
}

export function assertRepoAllowed(owner: string, repo: string, allowedRepos?: Set<string>) {
  if (!allowedRepos || allowedRepos.size === 0) return;

  const composite = `${owner}/${repo}`;
  if (!allowedRepos.has(composite)) {
    throw new Error(`Repository ${composite} is not in ALLOWED_REPOS and cannot be accessed`);
  }
}

const normalizePath = (input: string): string => {
  const normalized = path.normalize(input).replace(/^\.\//, "");
  if (normalized.startsWith("../") || path.isAbsolute(normalized)) {
    throw new Error(`Path ${input} is not allowed (attempted directory traversal or absolute path)`);
  }
  return normalized;
};

const isWorkflowPath = (filePath: string): boolean =>
  filePath.startsWith(`${WORKFLOW_DIRECTORY}/`) || filePath === WORKFLOW_DIRECTORY;

const hasBlockedExtension = (filePath: string): boolean => {
  const lower = filePath.toLowerCase();
  return BLOCKED_KEY_EXTENSIONS.some((ext) => lower.endsWith(ext));
};

const isInAllowlist = (filePath: string, allowlist: string[]): boolean => {
  if (!allowlist || allowlist.length === 0) return true;
  return allowlist.some((prefix) => filePath.startsWith(prefix));
};

const isPathBlocked = (filePath: string): boolean => {
  // Workflow paths are handled by workflow gating, not general blocked segments.
  if (isWorkflowPath(filePath)) return false;

  const segments = filePath.split("/");
  return segments.some((segment) => {
    // Don't blanket-block ".github" here; workflow gating covers workflows.
    if (segment === ".github") return false;
    return DEFAULT_BLOCKED_SEGMENTS.includes(segment);
  });
};

export interface FileInput {
  path: string;
  content_utf8: string;
}

export function enforceFilePolicies(
  files: FileInput[],
  allowWorkflows: boolean,
  allowlist: string[],
  maxFileSizeBytes: number,
  maxFiles: number
) {
  if (files.length > maxFiles) {
    throw new Error(`Too many files in a single commit. Max allowed is ${maxFiles}.`);
  }

  files.forEach((file) => {
    const normalizedPath = normalizePath(file.path);
    const size = Buffer.byteLength(file.content_utf8, "utf8");

    if (size > maxFileSizeBytes) {
      throw new Error(`File ${file.path} is too large (${size} bytes). Limit is ${maxFileSizeBytes} bytes.`);
    }

    // Block key/cert files anywhere, regardless of allowlist.
    if (hasBlockedExtension(normalizedPath)) {
      throw new Error(`Writes to ${file.path} are blocked because key or certificate extensions are not allowed.`);
    }

    const allowlisted = isInAllowlist(normalizedPath, allowlist);

    // Workflows require allow_workflows=true AND explicit allowlisting.
    if (isWorkflowPath(normalizedPath)) {
      const workflowAllowlisted = allowlist.length > 0 ? allowlisted : false;
      if (!allowWorkflows || !workflowAllowlisted) {
        throw new Error(
          `Writes to ${WORKFLOW_DIRECTORY} are blocked unless allow_workflows is true and the path is explicitly allowlisted.`
        );
      }
      return;
    }

    if (isPathBlocked(normalizedPath)) {
      throw new Error(`Writes to ${file.path} are blocked for safety.`);
    }

    if (!allowlisted) {
      throw new Error(`Path ${file.path} is not in WRITE_PATH_ALLOWLIST and cannot be modified.`);
    }
  });
}

export function ensureDirectoryPath(pathInput?: string): string {
  if (!pathInput) return "";
  return normalizePath(pathInput);
}

export function ensureFilePath(pathInput: string): string {
  return normalizePath(pathInput);
}
