import { defaultWorkspaceSettings, ENTITY_COLORS } from '@/config/constants'
import {
  PROJECT_TYPES,
  type Goal,
  type Habit,
  type ID,
  type Milestone,
  type Project,
  type ProjectExpense,
  type ProjectInstallment,
  type ProjectLink,
  type ProjectNote,
  type ProjectType,
  type Recurrence,
  type Task,
  type Workspace,
} from '@/types'
import { nowISO } from '@/utils/date'
import { newId } from '@/utils/id'

/**
 * Factories exist so that every write path produces a *complete* record. Partial
 * entities are the main source of drift in a schemaless store: a task created by
 * the quick-add bar and one created by the AI planner must have the same shape,
 * or downstream engines have to defend against `undefined` everywhere.
 */

function pickColor(seed: number): string {
  return ENTITY_COLORS[Math.abs(seed) % ENTITY_COLORS.length]
}

export function createWorkspace(input: Partial<Workspace> = {}): Workspace {
  const ts = nowISO()
  return {
    id: newId(),
    name: 'Personal',
    description: '',
    color: pickColor(0),
    icon: 'layers',
    isDemo: false,
    settings: defaultWorkspaceSettings(),
    createdAt: ts,
    updatedAt: ts,
    ...input,
  }
}

export function createProject(workspaceId: ID, input: Partial<Project> = {}): Project {
  const ts = nowISO()
  const {
    projectType: rawType,
    hasFinance: rawHasFinance,
    contractAmount: rawContractAmount,
    clientName: rawClientName,
    clientContact: rawClientContact,
    ...rest
  } = input
  const projectType: ProjectType =
    rawType && PROJECT_TYPES.includes(rawType) ? rawType : 'personal'
  const hasFinance =
    rawHasFinance !== undefined ? Boolean(rawHasFinance) : projectType === 'client'

  return {
    id: newId(),
    workspaceId,
    name: 'Untitled project',
    description: '',
    color: pickColor(Date.now()),
    icon: 'folder',
    status: 'active',
    priority: 'medium',
    startDate: null,
    deadline: null,
    manualProgress: null,
    tags: [],
    milestones: [],
    order: Date.now(),
    createdAt: ts,
    updatedAt: ts,
    completedAt: null,
    ...rest,
    projectType,
    hasFinance,
    contractAmount:
      rawContractAmount !== undefined && rawContractAmount !== null
        ? Math.max(0, Math.round(Number(rawContractAmount)))
        : null,
    clientName: typeof rawClientName === 'string' ? rawClientName : '',
    clientContact: typeof rawClientContact === 'string' ? rawClientContact : '',
  }
}

export function createProjectInstallment(
  workspaceId: ID,
  projectId: ID,
  input: Partial<ProjectInstallment> = {},
): ProjectInstallment {
  const ts = nowISO()
  return {
    id: newId(),
    workspaceId,
    projectId,
    title: 'Installment',
    amount: 0,
    dueDate: null,
    status: 'pending',
    receivedAt: null,
    milestoneId: null,
    note: '',
    order: Date.now(),
    createdAt: ts,
    updatedAt: ts,
    ...input,
  }
}

export function createProjectExpense(
  workspaceId: ID,
  projectId: ID,
  input: Partial<ProjectExpense> = {},
): ProjectExpense {
  const ts = nowISO()
  return {
    id: newId(),
    workspaceId,
    projectId,
    amount: 0,
    date: ts,
    description: '',
    category: 'commute_misc',
    createdAt: ts,
    updatedAt: ts,
    ...input,
  }
}

export function createProjectLink(
  workspaceId: ID,
  projectId: ID,
  input: Partial<ProjectLink> = {},
): ProjectLink {
  const ts = nowISO()
  return {
    id: newId(),
    workspaceId,
    projectId,
    title: '',
    url: '',
    icon: 'globe',
    order: Date.now(),
    createdAt: ts,
    updatedAt: ts,
    ...input,
  }
}

export function createProjectNote(
  workspaceId: ID,
  projectId: ID,
  input: Partial<ProjectNote> = {},
): ProjectNote {
  const ts = nowISO()
  return {
    id: newId(),
    workspaceId,
    projectId,
    title: '',
    content: '',
    noteType: 'normal',
    noteDate: ts,
    pinned: false,
    createdAt: ts,
    updatedAt: ts,
    ...input,
  }
}

export function createTask(workspaceId: ID, input: Partial<Task> = {}): Task {
  const ts = nowISO()
  return {
    id: newId(),
    workspaceId,
    projectId: null,
    milestoneId: null,
    parentTaskId: null,
    goalId: null,
    title: 'Untitled task',
    description: '',
    status: 'inbox',
    priority: 'medium',
    tags: [],
    startDate: null,
    dueDate: null,
    estimatedDuration: null,
    actualDuration: 0,
    manualProgress: null,
    scoreWeight: 1,
    recurrence: null,
    dependencies: [],
    links: [],
    notes: '',
    order: Date.now(),
    archived: false,
    recurrenceSourceId: null,
    createdAt: ts,
    updatedAt: ts,
    completedAt: null,
    ...input,
  }
}

export function createGoal(workspaceId: ID, input: Partial<Goal> = {}): Goal {
  const ts = nowISO()
  return {
    id: newId(),
    workspaceId,
    title: 'Untitled goal',
    description: '',
    status: 'active',
    priority: 'high',
    deadline: null,
    milestones: [],
    linkedProjectIds: [],
    linkedHabitIds: [],
    targetType: 'standard',
    targetAmount: null,
    currentAmount: 0,
    unit: 'تومان',
    financialTransactions: [],
    manualProgress: null,
    notes: '',
    color: pickColor(Date.now() + 1),
    order: Date.now(),
    createdAt: ts,
    updatedAt: ts,
    achievedAt: null,
    ...input,
  }
}

export function createHabit(workspaceId: ID, input: Partial<Habit> = {}): Habit {
  const ts = nowISO()
  return {
    id: newId(),
    workspaceId,
    title: 'Untitled habit',
    description: '',
    frequency: 'daily',
    target: 1,
    unit: '',
    weekDays: [],
    color: pickColor(Date.now() + 2),
    icon: 'repeat',
    archived: false,
    order: Date.now(),
    createdAt: ts,
    updatedAt: ts,
    ...input,
  }
}

export function createMilestone(input: Partial<Milestone> = {}): Milestone {
  return {
    id: newId(),
    title: 'New milestone',
    description: '',
    completed: false,
    dueDate: null,
    completedAt: null,
    order: Date.now(),
    ...input,
  }
}

export function createRecurrence(input: Partial<Recurrence> = {}): Recurrence {
  return {
    frequency: 'daily',
    interval: 1,
    weekDays: [],
    monthDay: null,
    until: null,
    count: null,
    generated: 0,
    ...input,
  }
}
