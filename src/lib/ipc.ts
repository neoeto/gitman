import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  BisectActionResult,
  BisectState,
  BlameLine,
  CommitComparison,
  CommitDetail,
  CompareMode,
  ConflictContent,
  DiffContextResponse,
  DiffContextSource,
  DiscoveredRepo,
  DropCommitsResult,
  EditCommitMessageInfo,
  FileBranchCompareSource,
  FileBranchDiffResult,
  FileHistoryPage,
  GitAuthInput,
  GitEnvInfo,
  GitLogEntry,
  GraphRow,
  HistoryPage,
  HistoryQuery,
  ImportedBackgroundImage,
  ImportRepoItem,
  OperationState,
  LineRangeRequest,
  ParsedDiff,
  Preferences,
  RebaseStep,
  RecentCommitMessage,
  RefItem,
  ReflogEntry,
  RemoteInfo,
  RepoEntry,
  RepoFileEntry,
  RepoGroup,
  RepoOrderUpdate,
  RepoStatus,
  RepoSummary,
  RewordCommitResult,
  SquashCommitsResult,
  StashFileChange,
  StashItem,
  SubmoduleInfo,
  TabEntry,
  TerminalSessionInfo,
  WorkingFileContent,
  WorkspaceConfig,
  WorktreeInfo,
} from "./types";

function makeChannel(onLine?: (line: string) => void): Channel<string> {
  const ch = new Channel<string>();
  if (onLine) {
    ch.onmessage = onLine;
  }
  return ch;
}

export const ipc = {
  // Workspace
  getWorkspaceConfig: () => invoke<WorkspaceConfig>("get_workspace_config"),
  getGitEnv: () => invoke<GitEnvInfo | null>("get_git_env"),
  setCustomGitPath: (customPath: string | null) =>
    invoke<GitEnvInfo>("set_custom_git_path", { customPath }),
  updatePreferences: (preferences: Preferences) =>
    invoke<Preferences>("update_preferences", { preferences }),
  openRepository: (path: string, groupId?: string | null) =>
    invoke<RepoEntry>("open_repository", { path, groupId: groupId ?? null }),
  watchRepo: (path: string) => invoke<void>("watch_repo", { path }),
  removeRepository: (path: string) => invoke<void>("remove_repository", { path }),
  saveTabs: (tabs: TabEntry[], activeTabId: string | null) =>
    invoke<void>("save_tabs", { tabs, activeTabId }),
  saveGroups: (groups: RepoGroup[]) => invoke<void>("save_groups", { groups }),
  updateRepoMeta: (path: string, groupId: string | null, favorite?: boolean) =>
    invoke<void>("update_repo_meta", { path, groupId, favorite: favorite ?? null }),
  setRepoFavorite: (path: string, favorite: boolean) =>
    invoke<void>("set_repo_favorite", { path, favorite }),
  moveRepoToGroup: (path: string, groupId: string | null) =>
    invoke<void>("move_repo_to_group", { path, groupId }),
  reorderRepositories: (items: RepoOrderUpdate[]) =>
    invoke<RepoEntry[]>("reorder_repositories", { items }),
  relocateRepository: (oldPath: string, newPath: string) =>
    invoke<RepoEntry>("relocate_repository", { oldPath, newPath }),
  scanGitRepositories: (rootPath: string, maxDepth = 3) =>
    invoke<DiscoveredRepo[]>("scan_git_repositories", { rootPath, maxDepth }),
  importRepositories: (items: ImportRepoItem[], newGroups?: RepoGroup[] | null) =>
    invoke<WorkspaceConfig>("import_repositories", {
      items,
      newGroups: newGroups ?? null,
    }),
  getReposSummary: (paths?: string[] | null) =>
    invoke<RepoSummary[]>("get_repos_summary", { paths: paths ?? null }),
  initRepository: (path: string) => invoke<string>("init_repository", { path }),
  cloneRepository: (
    jobId: string,
    url: string,
    targetDir: string,
    options?: {
      branch?: string | null;
      depth?: number | null;
      recurseSubmodules?: boolean;
      auth?: GitAuthInput | null;
    },
    onLine?: (line: string) => void
  ) =>
    invoke<string>("clone_repository", {
      jobId,
      url,
      targetDir,
      branch: options?.branch ?? null,
      depth: options?.depth ?? null,
      recurseSubmodules: options?.recurseSubmodules ?? false,
      auth: options?.auth ?? null,
      onProgress: makeChannel(onLine),
    }),
  cancelJob: (jobId: string) => invoke<void>("cancel_job", { jobId }),
  importBackgroundImage: (path: string) =>
    invoke<ImportedBackgroundImage>("import_background_image", { path }),
  loadBackgroundImage: (fileName?: string | null) =>
    invoke<ImportedBackgroundImage | null>("load_background_image", {
      fileName: fileName ?? null,
    }),
  getGitCommandLogs: () => invoke<GitLogEntry[]>("get_git_command_logs"),
  clearGitCommandLogs: () => invoke<void>("clear_git_command_logs"),

  // Terminal (PTY)
  terminalCreate: (
    sessionId: string,
    cwd: string | null,
    cols: number,
    rows: number,
    onOutput: (chunk: Uint8Array) => void
  ) => {
    const ch = new Channel<ArrayBuffer | Uint8Array | number[]>();
    ch.onmessage = (raw) => {
      if (raw instanceof ArrayBuffer) {
        onOutput(new Uint8Array(raw));
      } else if (raw instanceof Uint8Array) {
        onOutput(raw);
      } else if (Array.isArray(raw)) {
        onOutput(new Uint8Array(raw));
      }
    };
    return invoke<TerminalSessionInfo>("terminal_create", {
      sessionId,
      cwd,
      cols,
      rows,
      onOutput: ch,
    });
  },
  terminalWrite: (sessionId: string, data: string) =>
    invoke<void>("terminal_write", { sessionId, data }),
  terminalResize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("terminal_resize", { sessionId, cols, rows }),
  terminalClose: (sessionId: string) =>
    invoke<void>("terminal_close", { sessionId }),

  // Status & staging
  getStatus: (repoPath: string) => invoke<RepoStatus>("get_status", { repoPath }),
  stageFiles: (repoPath: string, paths: string[]) =>
    invoke<void>("stage_files", { repoPath, paths }),
  stageAll: (repoPath: string) => invoke<void>("stage_all", { repoPath }),
  unstageFiles: (repoPath: string, paths: string[]) =>
    invoke<void>("unstage_files", { repoPath, paths }),
  unstageAll: (repoPath: string) => invoke<void>("unstage_all", { repoPath }),
  discardFiles: (
    repoPath: string,
    trackedPaths: string[],
    untrackedPaths: string[]
  ) => invoke<void>("discard_files", { repoPath, trackedPaths, untrackedPaths }),
  getFileDiff: (
    repoPath: string,
    filePath: string,
    staged: boolean,
    untracked: boolean,
    ignoreWhitespace: boolean,
    contextLines = 3
  ) =>
    invoke<ParsedDiff>("get_file_diff", {
      repoPath,
      filePath,
      staged,
      untracked,
      ignoreWhitespace,
      contextLines,
    }),
  getCommitFileDiff: (
    repoPath: string,
    oid: string,
    filePath: string,
    ignoreWhitespace: boolean,
    contextLines = 3
  ) =>
    invoke<ParsedDiff>("get_commit_file_diff", {
      repoPath,
      oid,
      filePath,
      ignoreWhitespace,
      contextLines,
    }),
  getDiffContextLines: (
    repoPath: string,
    source: DiffContextSource,
    ranges: LineRangeRequest[]
  ) =>
    invoke<DiffContextResponse>("get_diff_context_lines", {
      repoPath,
      source,
      ranges,
    }),
  applyHunkOrLines: (
    repoPath: string,
    filePath: string,
    staged: boolean,
    hunkIndex: number,
    selectedLineIndices: number[],
    action: "stage" | "unstage" | "discard"
  ) =>
    invoke<void>("apply_hunk_or_lines", {
      repoPath,
      filePath,
      staged,
      hunkIndex,
      selectedLineIndices,
      action,
    }),
  commitChanges: (
    repoPath: string,
    message: string,
    amend: boolean,
    signOff: boolean,
    noVerify: boolean
  ) =>
    invoke<string>("commit_changes", {
      repoPath,
      message,
      amend,
      signOff,
      noVerify,
    }),
  getLastCommitMessage: (repoPath: string) =>
    invoke<string>("get_last_commit_message", { repoPath }),
  getRecentCommitMessages: (repoPath: string, limit = 15) =>
    invoke<RecentCommitMessage[]>("get_recent_commit_messages", { repoPath, limit }),
  getCommitTemplate: (repoPath: string) =>
    invoke<string | null>("get_commit_template", { repoPath }),
  addToGitignore: (repoPath: string, pattern: string) =>
    invoke<boolean>("add_to_gitignore", { repoPath, pattern }),
  revealInFileManager: (repoPath: string, relativePath?: string | null) =>
    invoke<void>("reveal_in_file_manager", {
      repoPath,
      relativePath: relativePath ?? null,
    }),

  // History & blame
  getHistoryPage: (repoPath: string, query: HistoryQuery) =>
    invoke<HistoryPage>("get_history_page", { repoPath, query }),
  getCommitInfo: (repoPath: string, oid: string) =>
    invoke<CommitDetail>("get_commit_info", { repoPath, oid }),
  compareCommits: (
    repoPath: string,
    baseRev: string,
    targetRev: string,
    mode: CompareMode = "two-dot"
  ) =>
    invoke<CommitComparison>("compare_commits", {
      repoPath,
      baseRev,
      targetRev,
      mode,
    }),
  getCompareFileDiff: (
    repoPath: string,
    baseOid: string,
    targetOid: string,
    filePath: string,
    origPath: string | null,
    mode: CompareMode,
    ignoreWhitespace: boolean,
    contextLines = 3
  ) =>
    invoke<ParsedDiff>("get_compare_file_diff", {
      repoPath,
      baseOid,
      targetOid,
      filePath,
      origPath,
      mode,
      ignoreWhitespace,
      contextLines,
    }),
  getFileBranchDiff: (
    repoPath: string,
    filePath: string,
    branchRev: string,
    source: FileBranchCompareSource,
    reversed: boolean,
    ignoreWhitespace: boolean,
    contextLines = 3
  ) =>
    invoke<FileBranchDiffResult>("get_file_branch_diff", {
      repoPath,
      filePath,
      branchRev,
      source,
      reversed,
      ignoreWhitespace,
      contextLines,
    }),
  getBlame: (repoPath: string, filePath: string, rev?: string | null) =>
    invoke<BlameLine[]>("get_blame", { repoPath, filePath, rev: rev ?? null }),
  getFileHistory: (repoPath: string, filePath: string, limit = 100, skip = 0) =>
    invoke<FileHistoryPage>("get_file_history", { repoPath, filePath, limit, skip }),
  readFileContent: (repoPath: string, filePath: string, rev?: string | null) =>
    invoke<string>("read_file_content", { repoPath, filePath, rev: rev ?? null }),
  listRepoFiles: (repoPath: string) =>
    invoke<RepoFileEntry[]>("list_repo_files", { repoPath }),
  readWorkingFile: (repoPath: string, filePath: string) =>
    invoke<WorkingFileContent>("read_working_file", { repoPath, filePath }),
  writeWorkingFile: (repoPath: string, filePath: string, content: string) =>
    invoke<WorkingFileContent>("write_working_file", { repoPath, filePath, content }),

  // Refs, remotes, stash
  listRefs: (repoPath: string) => invoke<RefItem[]>("list_refs", { repoPath }),
  listRemotes: (repoPath: string) => invoke<RemoteInfo[]>("list_remotes", { repoPath }),
  addRemote: (repoPath: string, name: string, url: string, pushUrl?: string | null) =>
    invoke<void>("add_remote", { repoPath, name, url, pushUrl: pushUrl ?? null }),
  setRemoteUrl: (repoPath: string, name: string, url: string, pushUrl?: string | null) =>
    invoke<void>("set_remote_url", { repoPath, name, url, pushUrl: pushUrl ?? null }),
  renameRemote: (repoPath: string, oldName: string, newName: string) =>
    invoke<void>("rename_remote", { repoPath, oldName, newName }),
  removeRemote: (repoPath: string, name: string) =>
    invoke<void>("remove_remote", { repoPath, name }),
  createBranch: (
    repoPath: string,
    name: string,
    startPoint?: string | null,
    checkout = true
  ) =>
    invoke<void>("create_branch", {
      repoPath,
      name,
      startPoint: startPoint ?? null,
      checkout,
    }),
  checkoutBranch: (repoPath: string, target: string, isRemote: boolean) =>
    invoke<void>("checkout_branch", { repoPath, target, isRemote }),
  renameBranch: (repoPath: string, oldName: string, newName: string) =>
    invoke<void>("rename_branch", { repoPath, oldName, newName }),
  deleteBranch: (repoPath: string, name: string, force: boolean, isRemote: boolean) =>
    invoke<void>("delete_branch", { repoPath, name, force, isRemote }),
  mergeBranch: (repoPath: string, source: string, noFf: boolean, ffOnly: boolean) =>
    invoke<string>("merge_branch", { repoPath, source, noFf, ffOnly }),
  createTag: (
    repoPath: string,
    name: string,
    target?: string | null,
    message?: string | null
  ) =>
    invoke<void>("create_tag", {
      repoPath,
      name,
      target: target ?? null,
      message: message ?? null,
    }),
  deleteTag: (repoPath: string, name: string) =>
    invoke<void>("delete_tag", { repoPath, name }),
  pushTag: (repoPath: string, remote: string, name: string) =>
    invoke<void>("push_tag", { repoPath, remote, name }),
  fetchRemote: (
    jobId: string,
    repoPath: string,
    remote: string | null,
    prune: boolean,
    onLine?: (line: string) => void,
    auth?: GitAuthInput | null
  ) =>
    invoke<void>("fetch_remote", {
      jobId,
      repoPath,
      remote,
      prune,
      auth: auth ?? null,
      onProgress: makeChannel(onLine),
    }),
  pullBranch: (
    jobId: string,
    repoPath: string,
    strategy: "ff-only" | "merge" | "rebase",
    onLine?: (line: string) => void,
    auth?: GitAuthInput | null
  ) =>
    invoke<void>("pull_branch", {
      jobId,
      repoPath,
      strategy,
      auth: auth ?? null,
      onProgress: makeChannel(onLine),
    }),
  pushBranch: (
    jobId: string,
    repoPath: string,
    remote: string | null,
    branch: string | null,
    forceWithLease: boolean,
    setUpstream: boolean,
    tags: boolean,
    onLine?: (line: string) => void,
    auth?: GitAuthInput | null
  ) =>
    invoke<void>("push_branch", {
      jobId,
      repoPath,
      remote,
      branch,
      forceWithLease,
      setUpstream,
      tags,
      auth: auth ?? null,
      onProgress: makeChannel(onLine),
    }),
  listStashes: (repoPath: string) => invoke<StashItem[]>("list_stashes", { repoPath }),
  saveStash: (
    repoPath: string,
    message: string | null,
    includeUntracked: boolean,
    keepIndex: boolean,
    paths?: string[] | null
  ) =>
    invoke<void>("save_stash", {
      repoPath,
      message,
      includeUntracked,
      keepIndex,
      paths: paths ?? null,
    }),
  applyStash: (repoPath: string, refName: string, pop: boolean) =>
    invoke<void>("apply_stash", { repoPath, refName, pop }),
  dropStash: (repoPath: string, refName: string) =>
    invoke<void>("drop_stash", { repoPath, refName }),
  stashToBranch: (repoPath: string, branchName: string, refName: string) =>
    invoke<void>("stash_to_branch", { repoPath, branchName, refName }),
  showStashDiff: (repoPath: string, refName: string) =>
    invoke<ParsedDiff>("show_stash_diff", { repoPath, refName }),
  getStashFiles: (repoPath: string, refName: string) =>
    invoke<StashFileChange[]>("get_stash_files", { repoPath, refName }),
  getStashFileDiff: (
    repoPath: string,
    refName: string,
    filePath: string,
    isUntracked: boolean,
    ignoreWhitespace: boolean,
    contextLines = 3
  ) =>
    invoke<ParsedDiff>("get_stash_file_diff", {
      repoPath,
      refName,
      filePath,
      isUntracked,
      ignoreWhitespace,
      contextLines,
    }),

  // Worktrees
  listWorktrees: (repoPath: string) =>
    invoke<WorktreeInfo[]>("list_worktrees", { repoPath }),
  addWorktree: (
    repoPath: string,
    targetPath: string,
    branch: string | null,
    newBranch: string | null,
    startPoint: string | null,
    detach: boolean
  ) =>
    invoke<void>("add_worktree", {
      repoPath,
      targetPath,
      branch,
      newBranch,
      startPoint,
      detach,
    }),
  removeWorktree: (repoPath: string, targetPath: string, force: boolean) =>
    invoke<void>("remove_worktree", { repoPath, targetPath, force }),
  lockWorktree: (repoPath: string, targetPath: string, reason: string | null) =>
    invoke<void>("lock_worktree", { repoPath, targetPath, reason }),
  unlockWorktree: (repoPath: string, targetPath: string) =>
    invoke<void>("unlock_worktree", { repoPath, targetPath }),
  moveWorktree: (repoPath: string, oldPath: string, newPath: string) =>
    invoke<void>("move_worktree", { repoPath, oldPath, newPath }),
  pruneWorktrees: (repoPath: string) => invoke<string>("prune_worktrees", { repoPath }),
  repairWorktrees: (repoPath: string, paths: string[]) =>
    invoke<string>("repair_worktrees", { repoPath, paths }),

  // Submodules
  listSubmodules: (repoPath: string) =>
    invoke<SubmoduleInfo[]>("list_submodules", { repoPath }),
  updateSubmodules: (
    jobId: string,
    repoPath: string,
    path: string | null,
    init: boolean,
    recursive: boolean,
    remote: boolean,
    onLine?: (line: string) => void
  ) =>
    invoke<void>("update_submodules", {
      jobId,
      repoPath,
      path,
      init,
      recursive,
      remote,
      onProgress: makeChannel(onLine),
    }),
  syncSubmodules: (repoPath: string, path: string | null, recursive: boolean) =>
    invoke<string>("sync_submodules", { repoPath, path, recursive }),
  deinitSubmodule: (repoPath: string, path: string, force: boolean) =>
    invoke<string>("deinit_submodule", { repoPath, path, force }),
  addSubmodule: (
    jobId: string,
    repoPath: string,
    url: string,
    path: string | null,
    branch: string | null,
    onLine?: (line: string) => void
  ) =>
    invoke<void>("add_submodule", {
      jobId,
      repoPath,
      url,
      path,
      branch,
      onProgress: makeChannel(onLine),
    }),

  // Conflicts & operations
  getOperationState: (repoPath: string) =>
    invoke<OperationState>("get_operation_state", { repoPath }),
  getConflictContent: (repoPath: string, filePath: string) =>
    invoke<ConflictContent>("get_conflict_content", { repoPath, filePath }),
  resolveConflict: (
    repoPath: string,
    filePath: string,
    content: string | null,
    deleteFile: boolean
  ) => invoke<void>("resolve_conflict", { repoPath, filePath, content, deleteFile }),
  runOperationAction: (
    repoPath: string,
    kind: string,
    action: "continue" | "skip" | "abort"
  ) => invoke<string>("run_operation_action", { repoPath, kind, action }),
  openExternalMergetool: (repoPath: string, filePath: string) =>
    invoke<void>("open_external_mergetool", { repoPath, filePath }),

  // Rebase, cherry-pick, revert, reset, reflog
  getRebaseCommits: (repoPath: string, ontoRef: string) =>
    invoke<RebaseStep[]>("get_rebase_commits", { repoPath, ontoRef }),
  executeInteractiveRebase: (
    repoPath: string,
    ontoRef: string,
    steps: RebaseStep[]
  ) => invoke<string>("execute_interactive_rebase", { repoPath, ontoRef, steps }),
  rebaseOnto: (repoPath: string, upstream: string) =>
    invoke<string>("rebase_onto", { repoPath, upstream }),
  cherryPick: (
    repoPath: string,
    oids: string[],
    noCommit: boolean,
    recordOrigin: boolean
  ) => invoke<string>("cherry_pick", { repoPath, oids, noCommit, recordOrigin }),
  revertCommit: (repoPath: string, oid: string, noCommit: boolean) =>
    invoke<string>("revert_commit", { repoPath, oid, noCommit }),
  resetTo: (repoPath: string, target: string, mode: "soft" | "mixed" | "hard") =>
    invoke<void>("reset_to", { repoPath, target, mode }),
  getReflog: (repoPath: string, targetRef: string | null, limit = 200) =>
    invoke<ReflogEntry[]>("get_reflog", { repoPath, targetRef, limit }),
  inspectEditCommitMessage: (repoPath: string, oid: string) =>
    invoke<EditCommitMessageInfo>("inspect_edit_commit_message", { repoPath, oid }),
  rewordCommit: (repoPath: string, oid: string, message: string) =>
    invoke<RewordCommitResult>("reword_commit", { repoPath, oid, message }),
  squashCommits: (repoPath: string, oids: string[], message: string) =>
    invoke<SquashCommitsResult>("squash_commits", { repoPath, oids, message }),
  dropCommits: (repoPath: string, oids: string[]) =>
    invoke<DropCommitsResult>("drop_commits", { repoPath, oids }),
  exportPatch: (repoPath: string, oids: string[], outputPath: string) =>
    invoke<number>("export_patch", { repoPath, oids, outputPath }),
  applyPatch: (repoPath: string, patchPath: string, asCommits: boolean) =>
    invoke<string>("apply_patch", { repoPath, patchPath, asCommits }),
  getBisectState: (repoPath: string) =>
    invoke<BisectState>("get_bisect_state", { repoPath }),
  bisectAction: (
    repoPath: string,
    action: "start" | "good" | "bad" | "skip" | "reset",
    rev?: string | null
  ) => invoke<BisectActionResult>("bisect_action", { repoPath, action, rev: rev ?? null }),
};
