export type GlassMode = "liquid" | "frosted" | "solid";
export type ThemeMode = "system" | "light" | "dark";
export type LangCode = "zh-CN" | "en-US";
export type DiffMode = "unified" | "split";
export type BackgroundKind = "default" | "preset" | "solid" | "image";
export type MainView = "changes" | "history" | "files" | "worktrees" | "reflog" | "conflict";
export type RepoSortMode = "manual" | "nameAsc" | "nameDesc" | "recent" | "status";
export type RepoGroupColor = "sky" | "emerald" | "violet" | "amber" | "rose" | "slate";

export interface RepoGroup {
  id: string;
  name: string;
  collapsed: boolean;
  color?: RepoGroupColor | null;
}

export interface RepoEntry {
  id: string;
  name: string;
  path: string;
  commonDir: string;
  groupId: string | null;
  favorite: boolean;
  lastOpenedAt: number;
}

export interface TabEntry {
  id: string;
  path: string;
  label: string;
  isWorktree: boolean;
}

export interface Preferences {
  theme: ThemeMode;
  glassMode: GlassMode;
  lang: LangCode;
  diffMode: DiffMode;
  fontSize: number;
  ignoreWhitespace: boolean;
  wordDiff: boolean;
  fetchPrune: boolean;
  customGitPath: string | null;
  backgroundKind: BackgroundKind;
  backgroundValue: string | null;
  backgroundOpacity: number;
  backgroundBlur: number;
  repoSort: RepoSortMode;
}

export interface RepoOrderUpdate {
  path: string;
  groupId: string | null;
}

export interface DiscoveredRepo {
  name: string;
  path: string;
  relPath: string;
  parentFolder: string;
  alreadyAdded: boolean;
  isWorktree: boolean;
}

export interface ImportRepoItem {
  path: string;
  groupId: string | null;
}

export interface RepoSummary {
  path: string;
  exists: boolean;
  validRepo: boolean;
  branch: string | null;
  detached: boolean;
  headShort: string | null;
  dirtyCount: number;
  conflictCount: number;
  ahead: number;
  behind: number;
}

export interface ImportedBackgroundImage {
  fileName: string;
  dataUrl: string;
}

export interface WorkspaceConfig {
  version: number;
  groups: RepoGroup[];
  repos: RepoEntry[];
  tabs: TabEntry[];
  activeTabId: string | null;
  preferences: Preferences;
}

export interface GitEnvInfo {
  gitPath: string;
  version: string;
  versionOk: boolean;
  pathEnv: string;
}

export interface TerminalSessionInfo {
  id: string;
  cwd: string;
  shell: string;
}

export interface TerminalExitEvent {
  sessionId: string;
  exitCode: number | null;
}

export interface StatusEntry {
  path: string;
  origPath?: string;
  indexStatus: string;
  worktreeStatus: string;
  conflictCode?: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface RepoStatus {
  branch: string | null;
  headOid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  detached: boolean;
  staged: StatusEntry[];
  unstaged: StatusEntry[];
  untracked: StatusEntry[];
  conflicted: StatusEntry[];
}

export interface WorktreeInfo {
  path: string;
  headOid: string;
  branch: string | null;
  detached: boolean;
  bare: boolean;
  locked: boolean;
  lockReason: string | null;
  prunable: boolean;
  pruneReason: string | null;
  isMain: boolean;
  exists: boolean;
  dirtyCount: number;
  conflictCount: number;
}

export interface RefItem {
  fullName: string;
  name: string;
  kind: "local" | "remote" | "tag";
  oid: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  isHead: boolean;
  checkedOutIn: string | null;
  commitTime: number;
  summary: string;
}

export interface RemoteInfo {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export interface StashItem {
  index: number;
  refName: string;
  oid: string;
  message: string;
  authorTime: number;
}

export interface StashFileChange {
  status: string;
  path: string;
  origPath: string | null;
  isUntracked: boolean;
}

export interface RecentCommitMessage {
  shortOid: string;
  summary: string;
  body: string;
  fullMessage: string;
}

export interface ReflogEntry {
  selector: string;
  oid: string;
  shortOid: string;
  action: string;
  message: string;
  authorName: string;
  time: number;
}

export interface DiffLine {
  kind: "context" | "add" | "del" | "meta";
  oldNo: number | null;
  newNo: number | null;
  content: string;
  noNewline: boolean;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

export interface ParsedDiff {
  filePath: string;
  isBinary: boolean;
  truncated: boolean;
  additions: number;
  deletions: number;
  fileHeader: string[];
  hunks: DiffHunk[];
  rawDiff: string;
}

export type DiffContextSource =
  | { kind: "workingTree"; filePath: string }
  | { kind: "stagedIndex"; filePath: string }
  | { kind: "commit"; oid: string; filePath: string }
  | { kind: "compare"; targetOid: string; filePath: string }
  | { kind: "stash"; refName: string; filePath: string; isUntracked: boolean };

export interface LineRangeRequest {
  startLine: number;
  endLine: number;
}

export interface DiffContextLine {
  lineNo: number;
  content: string;
}

export interface DiffContextResponse {
  totalLines: number;
  truncated: boolean;
  lines: DiffContextLine[];
}

export interface RefBadge {
  name: string;
  kind: "head" | "local" | "remote" | "tag" | "stash" | "worktree";
}

export interface GraphEdge {
  fromLane: number;
  toLane: number;
  colorIdx: number;
  kind: "pass" | "to_parent" | "merge_in" | "branch_out";
}

export interface GraphRow {
  oid: string;
  shortOid: string;
  parents: string[];
  lane: number;
  colorIdx: number;
  edges: GraphEdge[];
  refs: RefBadge[];
  maxLanes: number;
  authorName: string;
  authorEmail: string;
  authorTime: number;
  summary: string;
  isMerge: boolean;
}

export type HistorySearchMode = "message" | "pickaxe" | "diff";

export interface HistoryQuery {
  limit: number;
  skip: number;
  scope?: string | null;
  search?: string | null;
  searchMode?: HistorySearchMode | null;
  author?: string | null;
  filePath?: string | null;
}

export interface HistoryPage {
  rows: GraphRow[];
  hasMore: boolean;
}

export interface CommitFileChange {
  status: string;
  path: string;
  origPath: string | null;
}

export interface CommitDetail {
  oid: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorTime: number;
  committerName: string;
  committerTime: number;
  summary: string;
  body: string;
  files: CommitFileChange[];
}

export type CompareMode = "two-dot" | "three-dot";

export interface CommitSummary {
  oid: string;
  shortOid: string;
  authorName: string;
  authorTime: number;
  summary: string;
}

export interface CompareFileChange {
  status: string;
  path: string;
  origPath: string | null;
  additions: number;
  deletions: number;
  isBinary: boolean;
}

export interface CommitComparison {
  base: CommitSummary;
  target: CommitSummary;
  mode: CompareMode;
  behindCount: number;
  aheadCount: number;
  behindCommits: CommitSummary[];
  aheadCommits: CommitSummary[];
  totalAdditions: number;
  totalDeletions: number;
  files: CompareFileChange[];
}

export interface BlameLine {
  lineNo: number;
  oid: string;
  shortOid: string;
  author: string;
  authorTime: number;
  summary: string;
  content: string;
}

export interface FileHistoryEntry {
  oid: string;
  shortOid: string;
  authorName: string;
  authorEmail: string;
  authorTime: number;
  summary: string;
  body: string;
  filePath: string;
  origPath: string | null;
  status: string;
}

export interface FileHistoryPage {
  entries: FileHistoryEntry[];
  hasMore: boolean;
}

export interface OperationState {
  kind: "none" | "merge" | "rebase" | "cherry-pick" | "revert" | "bisect";
  message: string | null;
  step: number | null;
  totalSteps: number | null;
  headName: string | null;
}

export interface ConflictContent {
  path: string;
  conflictCode: string;
  hasBase: boolean;
  hasOurs: boolean;
  hasTheirs: boolean;
  base: string;
  ours: string;
  theirs: string;
  working: string;
  isBinary: boolean;
  oursLabel: string;
  theirsLabel: string;
  baseLabel: string;
}

export interface RebaseStep {
  action: "pick" | "reword" | "edit" | "squash" | "fixup" | "drop";
  oid: string;
  shortOid: string;
  summary: string;
  fullMessage?: string | null;
  newMessage?: string | null;
}

export interface EditCommitMessageInfo {
  oid: string;
  shortOid: string;
  summary: string;
  body: string;
  fullMessage: string;
  authorName: string;
  authorTime: number;
  isHead: boolean;
  canEdit: boolean;
  reason: string | null;
  descendantCount: number;
  pushedRemotes: string[];
}

export interface RewordCommitResult {
  oldOid: string;
  newOid: string;
  newHeadOid: string;
  rewrittenCount: number;
}

export interface SquashCommitsResult {
  newOid: string;
  newHeadOid: string;
  squashedCount: number;
  rewrittenCount: number;
}

export interface DropCommitsResult {
  droppedCount: number;
  hadConflict: boolean;
  message: string;
}

export interface BisectState {
  active: boolean;
  startBranch: string | null;
  currentOid: string | null;
  currentShortOid: string | null;
  currentSummary: string | null;
  badOid: string | null;
  goodOids: string[];
  skipOids: string[];
  remainingCommits: number | null;
  remainingSteps: number | null;
  culpritOid: string | null;
  culpritSummary: string | null;
}

export interface BisectActionResult {
  output: string;
  state: BisectState;
}

export interface GitAuthInput {
  username?: string | null;
  password?: string | null;
  saveCredentials?: boolean;
  sshKeyPath?: string | null;
  sshPassphrase?: string | null;
  acceptNewHostKey?: boolean;
}

export interface AppErrorPayload {
  kind: string;
  message: string;
  branch?: string;
  worktree_path?: string;
  auth_kind?: "https" | "ssh" | "ssh_host_key";
}

export interface RepoChangedEvent {
  path: string;
  refsChanged: boolean;
  statusChanged: boolean;
  worktreesChanged: boolean;
}

export interface GitLogEntry {
  id: number;
  timestamp: number;
  cwd: string | null;
  command: string;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  isWrite: boolean;
}

export interface SubmoduleInfo {
  name: string;
  path: string;
  fullPath: string;
  url: string | null;
  branch: string | null;
  oid: string;
  shortOid: string;
  describe: string | null;
  state: "clean" | "uninitialized" | "modified" | "conflict";
  initialized: boolean;
}

export interface RepoFileEntry {
  path: string;
  size: number;
  tracked: boolean;
}

export interface WorkingFileContent {
  path: string;
  content: string;
  size: number;
  lineCount: number;
  isBinary: boolean;
  truncated: boolean;
}

export type FileBranchCompareSource = "workingTree" | "head";

export type FileBranchDiffStatus =
  | "modified"
  | "identical"
  | "only_in_current"
  | "only_in_branch"
  | "missing_both";

export interface FileBranchDiffResult {
  filePath: string;
  branchRev: string;
  branchOid: string;
  branchShortOid: string;
  source: FileBranchCompareSource;
  reversed: boolean;
  existsInBranch: boolean;
  existsInCurrent: boolean;
  status: FileBranchDiffStatus;
  diff: ParsedDiff;
}
