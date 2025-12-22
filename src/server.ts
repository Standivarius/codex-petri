import Fastify from "fastify";
import cors from "@fastify/cors";
import pino from "pino";
import { loadConfig } from "./config.js";
import { GitHubMcpClient } from "./github.js";
import {
  apiKeyHook,
  assertRepoAllowed,
  enforceFilePolicies,
  ensureDirectoryPath,
  ensureFilePath,
} from "./security.js";
import { toolDefinitions, toolSchemas } from "./tools.js";

const config = loadConfig();
const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });
const github = new GitHubMcpClient(config);

interface McpRequest {
  id?: string | number | null;
  method: string;
  params?: any;
}

const respond = (reply: any, payload: unknown, request?: any) => {
  const acceptHeader = (request?.headers?.accept as string | undefined)?.toLowerCase() ?? "";
  const wantsJson = acceptHeader.includes("application/json");
  if (wantsJson) {
    reply.header("Content-Type", "application/json");
    reply.send(payload);
    return;
  }
  reply.header("Content-Type", "application/x-ndjson");
  reply.raw.write(`${JSON.stringify(payload)}\n`);
  reply.raw.end();
};

async function handleListTools(request: any, reply: any) {
  const response = {
    jsonrpc: "2.0",
    id: request.body?.id ?? null,
    result: {
      tools: toolDefinitions,
    },
  };

  respond(reply, response, request);
}

async function handleCallTool(request: any, reply: any) {
  const body = request.body as McpRequest;
  const toolName = body.params?.name as keyof typeof toolSchemas;
  const args = body.params?.arguments ?? {};
  const requestId = body.id ?? request.id ?? Date.now();

  let repoContext =
    typeof args?.owner === "string" && typeof args?.repo === "string" ? `${args.owner}/${args.repo}` : "";

  if (!toolName || !(toolName in toolSchemas)) {
    respond(
      reply,
      {
        jsonrpc: "2.0",
        id: body.id ?? null,
        error: { code: -32601, message: "Unknown tool requested" },
      },
      request
    );
    return;
  }

  const schema = toolSchemas[toolName];
  let parsed: any;

  try {
    parsed = schema.parse(args);
    repoContext = parsed ? `${parsed.owner}/${parsed.repo}` : repoContext;
  } catch (error: any) {
    logger.warn(
      {
        requestId,
        tool: toolName,
        repo: repoContext,
        error: error?.message,
      },
      "Validation failed"
    );
    respond(
      reply,
      {
        jsonrpc: "2.0",
        id: body.id ?? null,
        error: { code: -32602, message: `Invalid parameters: ${error.message}` },
      },
      request
    );
    return;
  }

  try {
    let result: unknown;

    const logPayload: Record<string, unknown> = {
      requestId,
      tool: toolName,
      repo: repoContext,
      owner: parsed?.owner,
      repo_name: parsed?.repo,
    };

    switch (toolName) {
      case "github_read_file": {
        assertRepoAllowed(parsed.owner, parsed.repo, config.allowedRepos);
        const path = ensureFilePath(parsed.path);
        result = await github.readFile({
          owner: parsed.owner,
          repo: parsed.repo,
          path,
          ref: parsed.ref,
        });
        logPayload.ref = parsed.ref;
        logPayload.path = path;
        break;
      }

      case "github_list_dir": {
        assertRepoAllowed(parsed.owner, parsed.repo, config.allowedRepos);
        const path = ensureDirectoryPath(parsed.path);
        const entries = await github.listDirectory({
          owner: parsed.owner,
          repo: parsed.repo,
          path,
          ref: parsed.ref,
        });
        result = { entries };
        logPayload.ref = parsed.ref;
        logPayload.path = path;
        break;
      }

      case "github_commit_files": {
        assertRepoAllowed(parsed.owner, parsed.repo, config.allowedRepos);

        const files = parsed.files.map((file: any) => ({
          path: ensureFilePath(file.path),
          content_utf8: file.content_utf8 ?? "",
        }));

        enforceFilePolicies(
          files,
          parsed.allow_workflows,
          config.writePathAllowlist,
          config.maxFileSizeBytes,
          config.maxFilesPerCommit
        );

        const commitResult = await github.commitFiles({
          owner: parsed.owner,
          repo: parsed.repo,
          base_branch: parsed.base_branch ?? config.defaultBaseBranch,
          new_branch: parsed.new_branch,
          message: parsed.message,
          files,
          allow_existing_branch: parsed.allow_existing_branch,
        });

        result = commitResult;
        logPayload.branch = parsed.new_branch;
        logPayload.commit_url = commitResult.commit_url;
        break;
      }

      case "github_create_pr": {
        assertRepoAllowed(parsed.owner, parsed.repo, config.allowedRepos);

        const pr = await github.createPullRequest({
          owner: parsed.owner,
          repo: parsed.repo,
          base_branch: parsed.base_branch ?? config.defaultBaseBranch,
          head_branch: parsed.head_branch,
          title: parsed.title,
          body: parsed.body,
          draft: parsed.draft,
        });

        result = pr;
        logPayload.branch = parsed.head_branch;
        logPayload.pr_url = pr.pr_url;
        break;
      }

      case "github_get_repo_info": {
        assertRepoAllowed(parsed.owner, parsed.repo, config.allowedRepos);
        result = await github.getRepoInfo(parsed.owner, parsed.repo);
        break;
      }

      default:
        throw new Error(`Tool ${toolName} not implemented`);
    }

    logger.info(logPayload, "Tool executed");

    respond(
      reply,
      {
        jsonrpc: "2.0",
        id: body.id ?? null,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        },
      },
      request
    );
  } catch (error: any) {
    logger.error(
      {
        requestId,
        tool: toolName,
        repo: repoContext,
        owner: parsed?.owner,
        repo_name: parsed?.repo,
        error: error?.message,
      },
      "Tool error"
    );

    respond(
      reply,
      {
        jsonrpc: "2.0",
        id: body.id ?? null,
        error: { code: -32000, message: error?.message ?? "Unknown error" },
      },
      request
    );
  }
}

async function main() {
  const fastify = Fastify({ logger: true });
  await fastify.register(cors, { origin: false });

  fastify.addHook("onRequest", apiKeyHook(config));

  fastify.get("/health", async () => ({ status: "ok" }));

  fastify.post("/mcp", async (request, reply) => {
    const body = request.body as McpRequest;

    if (!body?.method) {
      respond(
        reply,
        {
          jsonrpc: "2.0",
          id: body?.id ?? null,
          error: { code: -32600, message: "Invalid request" },
        },
        request
      );
      return;
    }

    if (body.method === "tools/list" || body.method === "list_tools") {
      return handleListTools(request, reply);
    }

    if (body.method === "tools/call" || body.method === "call_tool") {
      return handleCallTool(request, reply);
    }

    respond(
      reply,
      {
        jsonrpc: "2.0",
        id: body.id ?? null,
        error: { code: -32601, message: `Method ${body.method} not supported` },
      },
      request
    );
  });

  await fastify.listen({ port: config.port, host: "0.0.0.0" });
  logger.info(`GitHub MCP listening on http://0.0.0.0:${config.port}`);
}

main().catch((error) => {
  logger.error(error, "Failed to start server");
  process.exit(1);
});
