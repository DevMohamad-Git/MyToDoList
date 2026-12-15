import { apiDelete, apiGet, apiPatchOptional, apiPost } from '@/api/client'
import { db } from '@/database/db'
import { createProjectLink, createProjectNote } from '@/database/factories'
import { logActivity } from '@/storage/activityRepo'
import { isServerStorage } from '@/storage/driver'
import type {
  ID,
  ISODateTime,
  ProjectLink,
  ProjectLinkIcon,
  ProjectNote,
  ProjectNoteType,
} from '@/types'
import { nowISO } from '@/utils/date'
import { normalizeSafeHttpUrl } from '@/utils/url'

function requireSafeUrl(raw: string): string {
  const safe = normalizeSafeHttpUrl(raw)
  if (!safe) {
    throw new Error('Invalid or unsafe URL')
  }
  return safe
}

function sortLinks(rows: ProjectLink[]): ProjectLink[] {
  return [...rows].sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt))
}

function sortNotes(rows: ProjectNote[]): ProjectNote[] {
  return [...rows].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const dateCmp = b.noteDate.localeCompare(a.noteDate)
    if (dateCmp !== 0) return dateCmp
    return b.updatedAt.localeCompare(a.updatedAt)
  })
}

export const projectDocsRepo = {
  /* ------------------------------------------------------------------ links -- */

  async listLinksForWorkspace(workspaceId: ID, projectId?: ID): Promise<ProjectLink[]> {
    if (isServerStorage()) {
      const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''
      const rows = await apiGet<ProjectLink[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/project-links${qs}`,
      )
      return sortLinks(rows)
    }
    let rows = await db.projectLinks.where('workspaceId').equals(workspaceId).toArray()
    if (projectId) rows = rows.filter((r) => r.projectId === projectId)
    return sortLinks(rows)
  },

  async listLinks(workspaceId: ID, projectId: ID): Promise<ProjectLink[]> {
    if (isServerStorage()) {
      const rows = await apiGet<ProjectLink[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/links`,
      )
      return sortLinks(rows)
    }
    const rows = await db.projectLinks
      .where('[workspaceId+projectId]')
      .equals([workspaceId, projectId])
      .toArray()
    return sortLinks(rows)
  },

  async createLink(
    workspaceId: ID,
    projectId: ID,
    input: {
      id?: ID
      title?: string
      url: string
      icon?: ProjectLinkIcon
      order?: number
    },
  ): Promise<ProjectLink> {
    const safeUrl = requireSafeUrl(input.url)
    const hostname = new URL(safeUrl).hostname
    const title = (input.title ?? '').trim() || hostname
    const record = createProjectLink(workspaceId, projectId, {
      ...input,
      title,
      url: safeUrl,
      icon: input.icon ?? 'globe',
    })

    if (isServerStorage()) {
      return apiPost<ProjectLink>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/links`,
        record,
      )
    }

    await db.projectLinks.add(record)
    await logActivity(
      workspaceId,
      'project_link_added',
      'project',
      projectId,
      `افزودن لینک «${record.title}»`,
      { linkId: record.id, title: record.title, icon: record.icon },
    )
    return record
  },

  async updateLink(
    id: ID,
    patch: Partial<Omit<ProjectLink, 'id' | 'workspaceId' | 'projectId' | 'createdAt'>>,
  ): Promise<ProjectLink | undefined> {
    const normalizedPatch = { ...patch }
    if (normalizedPatch.url !== undefined) {
      normalizedPatch.url = requireSafeUrl(normalizedPatch.url)
    }
    if (normalizedPatch.title !== undefined) {
      normalizedPatch.title = normalizedPatch.title.trim()
    }

    if (isServerStorage()) {
      return apiPatchOptional<ProjectLink>(`/api/project-links/${encodeURIComponent(id)}`, normalizedPatch)
    }

    const before = await db.projectLinks.get(id)
    if (!before) return undefined
    const next: ProjectLink = {
      ...before,
      ...normalizedPatch,
      title: normalizedPatch.title || before.title,
      updatedAt: nowISO(),
    }
    await db.projectLinks.put(next)
    await logActivity(
      next.workspaceId,
      'project_updated',
      'project',
      next.projectId,
      `به‌روزرسانی لینک «${next.title}»`,
      { linkId: id },
    )
    return next
  },

  async removeLink(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/project-links/${encodeURIComponent(id)}`)
      return
    }
    const before = await db.projectLinks.get(id)
    if (!before) return
    await db.projectLinks.delete(id)
    await logActivity(
      before.workspaceId,
      'project_updated',
      'project',
      before.projectId,
      `حذف لینک «${before.title}»`,
      { linkId: id },
    )
  },

  /* ------------------------------------------------------------------ notes -- */

  async listNotesForWorkspace(
    workspaceId: ID,
    filters?: { projectId?: ID; noteType?: ProjectNoteType },
  ): Promise<ProjectNote[]> {
    if (isServerStorage()) {
      const qs = new URLSearchParams()
      if (filters?.projectId) qs.set('projectId', filters.projectId)
      if (filters?.noteType) qs.set('noteType', filters.noteType)
      const qStr = qs.toString() ? `?${qs.toString()}` : ''
      const rows = await apiGet<ProjectNote[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/project-notes${qStr}`,
      )
      return sortNotes(rows)
    }
    let rows = await db.projectNotes.where('workspaceId').equals(workspaceId).toArray()
    if (filters?.projectId) rows = rows.filter((r) => r.projectId === filters.projectId)
    if (filters?.noteType) rows = rows.filter((r) => r.noteType === filters.noteType)
    return sortNotes(rows)
  },

  async listNotes(workspaceId: ID, projectId: ID): Promise<ProjectNote[]> {
    if (isServerStorage()) {
      const rows = await apiGet<ProjectNote[]>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/notes`,
      )
      return sortNotes(rows)
    }
    const rows = await db.projectNotes
      .where('[workspaceId+projectId]')
      .equals([workspaceId, projectId])
      .toArray()
    return sortNotes(rows)
  },

  async createNote(
    workspaceId: ID,
    projectId: ID,
    input: {
      id?: ID
      title: string
      content?: string
      noteType?: ProjectNoteType
      noteDate?: ISODateTime
      pinned?: boolean
    },
  ): Promise<ProjectNote> {
    const title = input.title.trim()
    if (!title) {
      throw new Error('Note title is required')
    }
    const record = createProjectNote(workspaceId, projectId, {
      ...input,
      title,
      content: input.content ?? '',
      noteType: input.noteType === 'decision' ? 'decision' : 'normal',
      noteDate: input.noteDate || nowISO(),
      pinned: Boolean(input.pinned),
    })

    if (isServerStorage()) {
      return apiPost<ProjectNote>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/notes`,
        record,
      )
    }

    await db.projectNotes.add(record)
    await logActivity(
      workspaceId,
      'project_note_added',
      'project',
      projectId,
      `ثبت ${record.noteType === 'decision' ? 'تصمیم و توافق' : 'یادداشت'} «${record.title}»`,
      { noteId: record.id, noteType: record.noteType },
    )
    return record
  },

  async updateNote(
    id: ID,
    patch: Partial<Omit<ProjectNote, 'id' | 'workspaceId' | 'projectId' | 'createdAt'>>,
  ): Promise<ProjectNote | undefined> {
    const normalizedPatch = { ...patch }
    if (normalizedPatch.title !== undefined) {
      const trimmed = normalizedPatch.title.trim()
      if (!trimmed) throw new Error('Note title is required')
      normalizedPatch.title = trimmed
    }

    if (isServerStorage()) {
      return apiPatchOptional<ProjectNote>(`/api/project-notes/${encodeURIComponent(id)}`, normalizedPatch)
    }

    const before = await db.projectNotes.get(id)
    if (!before) return undefined
    const next: ProjectNote = {
      ...before,
      ...normalizedPatch,
      updatedAt: nowISO(),
    }
    await db.projectNotes.put(next)
    await logActivity(
      next.workspaceId,
      'project_updated',
      'project',
      next.projectId,
      `به‌روزرسانی یادداشت «${next.title}»`,
      { noteId: id, noteType: next.noteType },
    )
    return next
  },

  async removeNote(id: ID): Promise<void> {
    if (isServerStorage()) {
      await apiDelete(`/api/project-notes/${encodeURIComponent(id)}`)
      return
    }
    const before = await db.projectNotes.get(id)
    if (!before) return
    await db.projectNotes.delete(id)
    await logActivity(
      before.workspaceId,
      'project_updated',
      'project',
      before.projectId,
      `حذف یادداشت «${before.title}»`,
      { noteId: id },
    )
  },
}
