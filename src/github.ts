import { Octokit } from "@octokit/rest";
import { createAppAuth } from "@octokit/auth-app";
import type { Config } from "./config.js";
import type { FileInput } from "./security.js";

export interface ReadFileResult {
  path: string;
  ref: string;
  sha: string;
  content_utf8: string;
  size_bytes: number;
}

export interface DirEntry {
  path: string;
  type: "file" | "dir";
  size_bytes?: number;
  sha?: string;
}

export interface CommitResult {
  new_branch: string;
  commit_sha: string;
  commit_url: string;
}

export interface PullRequestResult {
  pr_number: number;
  pr_url: string;
}

export class GitHubMcpClient {
  private appOctokit: Octokit;
  private config: Config;

  constructor(config: Config) {
    this.config = config;
    this.appOctokit = new Octokit({
      authStrategy: createAppAuth,
      auth: {
        appId: config.appId,
        privateKey: config.privateKey,
      },
    });
  }

  private async getInstallationToken(owner: string, repo: string): Promise<string> {
    const { data: installation } = await this.appOctokit.apps.getRepoInstallation({ owner, repo });
    const auth = createAppAuth({ appId: this.config.appId, privateKey: this.config.privateKey });
    const installationAuth = await auth({ type: "installation", installationId: installation.id });

    if (!("token" in installationAuth) || !installationAuth.token) {
      throw new Error("Failed to obtain installation token");
    }
    return installationAuth.token;
  }

  private async getInstallationClient(owner: string, repo: string): Promise<Octokit> {
    const token = await this.getInstallationToken(owner, repo);
    return new Octokit({ auth: token });
  }

  async getRepoInfo(owner: string, repo: string) {
    const client = await this.getInstallationClient(owner, repo);
    const { data } = await client.repos.get({ owner, repo });

    return {
      default_branch: data.default_branch,
      visibility: data.visibility,
      full_name: data.full_name,
      html_url: data.html_url,
    };
  }

  async readFile(params: { owner: string; repo: string; path: string; ref?: string }): Promise<ReadFileResult> {
    const client = await this.getInstallationClient(params.owner, params.repo);
    const { data } = await client.repos.getContent({
      owner: params.owner,
      repo: params.repo,
      path: params.path,
      ref: params.ref,
    });

    if (!("type" in data) || data.type !== "file") {
      throw new Error(`Path ${params.path} is not a file`);
    }

    const content = Buffer.from(data.content, "base64").toString("utf8");
    return {
      path: data.path,
      ref: params.ref ?? data.sha,
      sha: data.sha,
      content_utf8: content,
      size_bytes: data.size,
    };
  }

  async listDirectory(params: { owner: string; repo: string; path?: string; ref?: string }): Promise<DirEntry[]> {
    const client = await this.getInstallationClient(params.owner, params.repo);
    const { data } = await client.repos.getContent({
      owner: params.owner,
      repo: params.repo,
      path: params.path || "",
      ref: params.ref,
    });

    const entries: DirEntry[] = [];
    if (Array.isArray(data)) {
      data.forEach((item) => {
        entries.push({
          path: item.path,
          type: (item as any).type === "dir" ? "dir" : "file",
          size_bytes: item.size,
          sha: item.sha,
        });
      });
    } else if ("type" in data) {
      entries.push({
        path: data.path,
        type: (data as any).type === "dir" ? "dir" : "file",
        size_bytes: "size" in data ? (data as any).size : undefined,
        sha: data.sha,
      });
    }

    return entries;
  }

  private async getCommitSha(client: Octokit, params: { owner: string; repo: string; branch: string }) {
    const ref = await client.git.getRef({ owner: params.owner, repo: params.repo, ref: `heads/${params.branch}` });
    return ref.data.object.sha;
  }

  private async ensureBranch(
    client: Octokit,
    params: { owner: string; repo: string; baseBranch: string; newBranch: string; allowExistingBranch: boolean }
  ) {
    const refPath = `heads/${params.newBranch}`;

    try {
      const ref = await client.git.getRef({ owner: params.owner, repo: params.repo, ref: refPath });
      if (!params.allowExistingBranch) {
        throw new Error(`Branch ${params.newBranch} already exists. Set allow_existing_branch to true to reuse it.`);
      }
      return ref.data.object.sha;
    } catch (error: any) {
      if (error.status !== 404) throw error;
    }

    const baseSha = await this.getCommitSha(client, {
      owner: params.owner,
      repo: params.repo,
      branch: params.baseBranch,
    });

    await client.git.createRef({
      owner: params.owner,
      repo: params.repo,
      ref: `refs/${refPath}`,
      sha: baseSha,
    });

    // Return the known base commit SHA; do not rely on response object shape.
    return baseSha;
  }

  async commitFiles(params: {
    owner: string;
    repo: string;
    base_branch: string;
    new_branch: string;
    message: string;
    files: FileInput[];
    allow_existing_branch: boolean;
  }): Promise<CommitResult> {
    const client = await this.getInstallationClient(params.owner, params.repo);

    const branchSha = await this.ensureBranch(client, {
      owner: params.owner,
      repo: params.repo,
      baseBranch: params.base_branch,
      newBranch: params.new_branch,
      allowExistingBranch: params.allow_existing_branch,
    });

    const baseCommit = await client.git.getCommit({ owner: params.owner, repo: params.repo, commit_sha: branchSha });
    const treeSha = baseCommit.data.tree.sha;

    const blobs = await Promise.all(
      params.files.map(async (file) => {
        // IMPORTANT: write intended UTF-8 content directly
        const blob = await client.git.createBlob({
          owner: params.owner,
          repo: params.repo,
          content: file.content_utf8,
          encoding: "utf-8",
        });
        return { path: file.path, sha: blob.data.sha };
      })
    );

    const { data: tree } = await client.git.createTree({
      owner: params.owner,
      repo: params.repo,
      base_tree: treeSha,
      tree: blobs.map((blob) => ({
        path: blob.path,
        mode: "100644",
        type: "blob",
        sha: blob.sha,
      })),
    });

    const { data: commit } = await client.git.createCommit({
      owner: params.owner,
      repo: params.repo,
      message: params.message,
      tree: tree.sha,
      parents: [branchSha],
    });

    await client.git.updateRef({
      owner: params.owner,
      repo: params.repo,
      ref: `heads/${params.new_branch}`,
      sha: commit.sha,
      force: false,
    });

    const commitUrl = commit.html_url ?? `https://github.com/${params.owner}/${params.repo}/commit/${commit.sha}`;

    return {
      new_branch: params.new_branch,
      commit_sha: commit.sha,
      commit_url: commitUrl,
    };
  }

  async createPullRequest(params: {
    owner: string;
    repo: string;
    base_branch: string;
    head_branch: string;
    title: string;
    body?: string;
    draft?: boolean;
  }): Promise<PullRequestResult> {
    const client = await this.getInstallationClient(params.owner, params.repo);
    const { data } = await client.pulls.create({
      owner: params.owner,
      repo: params.repo,
      title: params.title,
      head: params.head_branch,
      base: params.base_branch,
      body: params.body,
      draft: params.draft,
    });

    return {
      pr_number: data.number,
      pr_url: data.html_url,
    };
  }
}
