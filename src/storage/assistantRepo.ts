import { metaRepo } from '@/storage/metaRepo'
import type { AssistantConversation } from '@/types/assistant'
import type { ID } from '@/types'

const CONV_PREFIX = 'assistant_conv_'

/**
 * Storage repository for Assistant chat history in IndexedDB (db.meta) or local server meta.
 * Fulfills Requirement #5: Chat history in storage meta, auto-prunes after 30 days,
 * and remains completely excluded from workspace export bundles and snapshots.
 */
export const assistantRepo = {
  /**
   * Load all conversations for a workspace and auto-prune conversations older than 30 days.
   */
  async loadConversations(workspaceId: ID): Promise<AssistantConversation[]> {
    const prefix = `${CONV_PREFIX}${workspaceId}_`
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()

    const rows = await metaRepo.listByPrefix(prefix)
    const conversations: AssistantConversation[] = []
    const expiredKeys: string[] = []

    for (const row of rows) {
      const conv = row.value as AssistantConversation
      if (conv && conv.id) {
        if (conv.updatedAt < thirtyDaysAgo) {
          expiredKeys.push(row.key)
        } else {
          conversations.push(conv)
        }
      }
    }

    // Clean up expired conversations
    if (expiredKeys.length > 0) {
      await metaRepo.bulkDelete(expiredKeys).catch(() => {})
    }

    return conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  },

  /**
   * Save or update a single conversation.
   */
  async saveConversation(conv: AssistantConversation): Promise<void> {
    const key = `${CONV_PREFIX}${conv.workspaceId}_${conv.id}`
    await metaRepo.set(key, conv)
  },

  /**
   * Delete a specific conversation.
   */
  async deleteConversation(workspaceId: ID, convId: string): Promise<void> {
    const key = `${CONV_PREFIX}${workspaceId}_${convId}`
    await metaRepo.remove(key)
  },

  /**
   * Clear all conversations for a workspace.
   */
  async clearAllConversations(workspaceId: ID): Promise<void> {
    const prefix = `${CONV_PREFIX}${workspaceId}_`
    const rows = await metaRepo.listByPrefix(prefix)
    const keysToDelete = rows.map((r) => r.key)
    if (keysToDelete.length > 0) {
      await metaRepo.bulkDelete(keysToDelete)
    }
  },
}
