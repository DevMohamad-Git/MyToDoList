export const EXPECTED_TABLES = Object.freeze([
  'workspaces',
  'projects',
  'projectInstallments',
  'projectExpenses',
  'projectLinks',
  'projectNotes',
  'tasks',
  'attachments',
  'blobs',
  'timeEntries',
  'focusSessions',
  'goals',
  'habits',
  'habitEntries',
  'dailyReviews',
  'weeklyReviews',
  'achievements',
  'activity',
  'meta',
  'folders',
])

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#3b82f6',
  icon TEXT NOT NULL DEFAULT 'briefcase',
  isDemo INTEGER NOT NULL DEFAULT 0,
  settings TEXT NOT NULL DEFAULT '{}',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workspaces_createdAt ON workspaces(createdAt);
CREATE INDEX IF NOT EXISTS idx_workspaces_isDemo ON workspaces(isDemo);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#3b82f6',
  icon TEXT NOT NULL DEFAULT 'folder',
  status TEXT NOT NULL DEFAULT 'active',
  priority TEXT NOT NULL DEFAULT 'medium',
  startDate TEXT,
  deadline TEXT,
  manualProgress REAL,
  tags TEXT NOT NULL DEFAULT '[]',
  milestones TEXT NOT NULL DEFAULT '[]',
  projectType TEXT NOT NULL DEFAULT 'personal',
  hasFinance INTEGER NOT NULL DEFAULT 0,
  contractAmount INTEGER,
  clientName TEXT NOT NULL DEFAULT '',
  clientContact TEXT NOT NULL DEFAULT '',
  "order" INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  completedAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_projects_workspace ON projects(workspaceId);
CREATE INDEX IF NOT EXISTS idx_projects_ws_status ON projects(workspaceId, status);
CREATE INDEX IF NOT EXISTS idx_projects_ws_order ON projects(workspaceId, "order");
CREATE INDEX IF NOT EXISTS idx_projects_deadline ON projects(deadline);

CREATE TABLE IF NOT EXISTS projectInstallments (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  title TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  dueDate TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  receivedAt TEXT,
  milestoneId TEXT,
  note TEXT NOT NULL DEFAULT '',
  "order" INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_inst_workspace ON projectInstallments(workspaceId);
CREATE INDEX IF NOT EXISTS idx_proj_inst_project ON projectInstallments(projectId);
CREATE INDEX IF NOT EXISTS idx_proj_inst_ws_status_due ON projectInstallments(workspaceId, status, dueDate);

CREATE TABLE IF NOT EXISTS projectExpenses (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  amount INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'commute_misc',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_exp_workspace ON projectExpenses(workspaceId);
CREATE INDEX IF NOT EXISTS idx_proj_exp_project ON projectExpenses(projectId);
CREATE INDEX IF NOT EXISTS idx_proj_exp_proj_date ON projectExpenses(projectId, date);

CREATE TABLE IF NOT EXISTS projectLinks (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'globe',
  "order" INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_links_workspace ON projectLinks(workspaceId);
CREATE INDEX IF NOT EXISTS idx_proj_links_project ON projectLinks(projectId);

CREATE TABLE IF NOT EXISTS projectNotes (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  noteType TEXT NOT NULL DEFAULT 'normal',
  noteDate TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_notes_workspace ON projectNotes(workspaceId);
CREATE INDEX IF NOT EXISTS idx_proj_notes_project ON projectNotes(projectId);
CREATE INDEX IF NOT EXISTS idx_proj_notes_proj_type ON projectNotes(projectId, noteType);

CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  priority TEXT NOT NULL DEFAULT 'medium',
  deadline TEXT,
  milestones TEXT NOT NULL DEFAULT '[]',
  linkedProjectIds TEXT NOT NULL DEFAULT '[]',
  linkedHabitIds TEXT NOT NULL DEFAULT '[]',
  targetType TEXT DEFAULT 'standard',
  targetAmount REAL,
  currentAmount REAL,
  unit TEXT DEFAULT '',
  financialTransactions TEXT NOT NULL DEFAULT '[]',
  manualProgress REAL,
  notes TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#10b981',
  "order" INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  achievedAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_goals_workspace ON goals(workspaceId);
CREATE INDEX IF NOT EXISTS idx_goals_ws_status ON goals(workspaceId, status);
CREATE INDEX IF NOT EXISTS idx_goals_ws_order ON goals(workspaceId, "order");
CREATE INDEX IF NOT EXISTS idx_goals_deadline ON goals(deadline);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  projectId TEXT REFERENCES projects(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  milestoneId TEXT,
  parentTaskId TEXT REFERENCES tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  goalId TEXT REFERENCES goals(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'inbox',
  priority TEXT NOT NULL DEFAULT 'medium',
  tags TEXT NOT NULL DEFAULT '[]',
  startDate TEXT,
  dueDate TEXT,
  estimatedDuration REAL,
  actualDuration REAL NOT NULL DEFAULT 0,
  manualProgress REAL,
  scoreWeight REAL NOT NULL DEFAULT 1,
  recurrence TEXT,
  dependencies TEXT NOT NULL DEFAULT '[]',
  links TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  "order" INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  recurrenceSourceId TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  completedAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_tasks_workspace ON tasks(workspaceId);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_status ON tasks(workspaceId, status);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_archived_status ON tasks(workspaceId, archived, status);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_project ON tasks(workspaceId, projectId);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_milestone ON tasks(workspaceId, milestoneId);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_parent ON tasks(workspaceId, parentTaskId);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_dueDate ON tasks(workspaceId, dueDate);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_startDate ON tasks(workspaceId, startDate);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_goal ON tasks(workspaceId, goalId);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_createdAt ON tasks(workspaceId, createdAt);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_completedAt ON tasks(workspaceId, completedAt);
CREATE INDEX IF NOT EXISTS idx_tasks_ws_order ON tasks(workspaceId, "order");
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parentTaskId);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(projectId);
CREATE INDEX IF NOT EXISTS idx_tasks_milestone ON tasks(milestoneId);
CREATE INDEX IF NOT EXISTS idx_tasks_goal ON tasks(goalId);
CREATE INDEX IF NOT EXISTS idx_tasks_recurrenceSource ON tasks(recurrenceSourceId);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  taskId TEXT REFERENCES tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  projectId TEXT REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  filename TEXT NOT NULL,
  mimeType TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL DEFAULT 0,
  storage TEXT NOT NULL DEFAULT 'filesystem',
  blobKey TEXT,
  filePath TEXT,
  clientVisible INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attachments_workspace ON attachments(workspaceId);
CREATE INDEX IF NOT EXISTS idx_attachments_task ON attachments(taskId);
CREATE INDEX IF NOT EXISTS idx_attachments_project ON attachments(projectId);
CREATE INDEX IF NOT EXISTS idx_attachments_createdAt ON attachments(createdAt);

CREATE TABLE IF NOT EXISTS blobs (
  key TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  attachmentId TEXT,
  filePath TEXT NOT NULL,
  mimeType TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_blobs_workspace ON blobs(workspaceId);
CREATE INDEX IF NOT EXISTS idx_blobs_attachment ON blobs(attachmentId);

CREATE TABLE IF NOT EXISTS timeEntries (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  taskId TEXT REFERENCES tasks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  projectId TEXT REFERENCES projects(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  startTime TEXT NOT NULL,
  endTime TEXT NOT NULL,
  duration REAL NOT NULL DEFAULT 0,
  sessionType TEXT NOT NULL DEFAULT 'focus',
  note TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_timeEntries_workspace ON timeEntries(workspaceId);
CREATE INDEX IF NOT EXISTS idx_timeEntries_ws_day ON timeEntries(workspaceId, day);
CREATE INDEX IF NOT EXISTS idx_timeEntries_ws_task ON timeEntries(workspaceId, taskId);
CREATE INDEX IF NOT EXISTS idx_timeEntries_ws_project ON timeEntries(workspaceId, projectId);
CREATE INDEX IF NOT EXISTS idx_timeEntries_task ON timeEntries(taskId);
CREATE INDEX IF NOT EXISTS idx_timeEntries_project ON timeEntries(projectId);
CREATE INDEX IF NOT EXISTS idx_timeEntries_startTime ON timeEntries(startTime);

CREATE TABLE IF NOT EXISTS focusSessions (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  taskId TEXT REFERENCES tasks(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  projectId TEXT REFERENCES projects(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  startTime TEXT NOT NULL,
  endTime TEXT NOT NULL,
  duration REAL NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'pomodoro',
  pomodoroCycle INTEGER,
  plannedDuration REAL NOT NULL DEFAULT 25,
  completed INTEGER NOT NULL DEFAULT 0,
  interruptions INTEGER NOT NULL DEFAULT 0,
  reflection TEXT,
  day TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_focusSessions_workspace ON focusSessions(workspaceId);
CREATE INDEX IF NOT EXISTS idx_focusSessions_ws_day ON focusSessions(workspaceId, day);
CREATE INDEX IF NOT EXISTS idx_focusSessions_ws_task ON focusSessions(workspaceId, taskId);
CREATE INDEX IF NOT EXISTS idx_focusSessions_ws_project ON focusSessions(workspaceId, projectId);
CREATE INDEX IF NOT EXISTS idx_focusSessions_ws_start ON focusSessions(workspaceId, startTime);
CREATE INDEX IF NOT EXISTS idx_focusSessions_task ON focusSessions(taskId);
CREATE INDEX IF NOT EXISTS idx_focusSessions_project ON focusSessions(projectId);

CREATE TABLE IF NOT EXISTS habits (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL DEFAULT 'daily',
  target INTEGER NOT NULL DEFAULT 1,
  unit TEXT DEFAULT '',
  weekDays TEXT NOT NULL DEFAULT '[]',
  color TEXT NOT NULL DEFAULT '#8b5cf6',
  icon TEXT NOT NULL DEFAULT 'check',
  archived INTEGER NOT NULL DEFAULT 0,
  "order" INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_habits_workspace ON habits(workspaceId);
CREATE INDEX IF NOT EXISTS idx_habits_ws_order ON habits(workspaceId, "order");
CREATE INDEX IF NOT EXISTS idx_habits_createdAt ON habits(createdAt);

CREATE TABLE IF NOT EXISTS habitEntries (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  habitId TEXT NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_habitEntries_workspace ON habitEntries(workspaceId);
CREATE INDEX IF NOT EXISTS idx_habitEntries_ws_day ON habitEntries(workspaceId, day);
CREATE UNIQUE INDEX IF NOT EXISTS idx_habitEntries_habit_day ON habitEntries(habitId, day);
CREATE INDEX IF NOT EXISTS idx_habitEntries_habit ON habitEntries(habitId);

CREATE TABLE IF NOT EXISTS dailyReviews (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  completedTaskIds TEXT NOT NULL DEFAULT '[]',
  incompleteTaskIds TEXT NOT NULL DEFAULT '[]',
  selfRating INTEGER,
  wentWell TEXT NOT NULL DEFAULT '',
  blockers TEXT NOT NULL DEFAULT '',
  improve TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dailyReviews_workspace ON dailyReviews(workspaceId);
CREATE UNIQUE INDEX IF NOT EXISTS idx_dailyReviews_ws_day ON dailyReviews(workspaceId, day);

CREATE TABLE IF NOT EXISTS weeklyReviews (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  weekStart TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  completionRate REAL NOT NULL DEFAULT 0,
  focusMinutes REAL NOT NULL DEFAULT 0,
  bestDay TEXT,
  weakestDay TEXT,
  highlights TEXT NOT NULL DEFAULT '',
  challenges TEXT NOT NULL DEFAULT '',
  nextWeekFocus TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  aiAnalysis TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_weeklyReviews_workspace ON weeklyReviews(workspaceId);
CREATE UNIQUE INDEX IF NOT EXISTS idx_weeklyReviews_ws_week ON weeklyReviews(workspaceId, weekStart);

CREATE TABLE IF NOT EXISTS achievements (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  achievementKey TEXT NOT NULL,
  earnedAt TEXT NOT NULL,
  value REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_achievements_workspace ON achievements(workspaceId);
CREATE UNIQUE INDEX IF NOT EXISTS idx_achievements_ws_key ON achievements(workspaceId, achievementKey);

CREATE TABLE IF NOT EXISTS activity (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  entityKind TEXT NOT NULL,
  entityId TEXT NOT NULL,
  summary TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}',
  createdAt TEXT NOT NULL,
  day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_workspace ON activity(workspaceId);
CREATE INDEX IF NOT EXISTS idx_activity_ws_day ON activity(workspaceId, day);
CREATE INDEX IF NOT EXISTS idx_activity_ws_entity ON activity(workspaceId, entityId);
CREATE INDEX IF NOT EXISTS idx_activity_ws_created ON activity(workspaceId, createdAt);
CREATE INDEX IF NOT EXISTS idx_activity_type ON activity(type);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS folders (
  workspaceId TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  linkedAt TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT ''
);
`
