import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import { DEFAULT_AI_PROVIDERS } from '@/services/ai/providers'
import { callAssistant } from '@/services/ai/aiClient'
import { executeProposal, rollbackGranular } from '@/services/ai/actionExecutor'
import { assistantRepo } from '@/storage/assistantRepo'
import { isServerStorage } from '@/storage/driver'
import {
  createEmptySecretsStatus,
  secretsRepo,
  type SecretsStatusMap,
} from '@/storage/secretsRepo'
import type {
  AIProviderId,
  AIProviderState,
  AssistantConversation,
  AssistantMessage,
  AssistantProposal,
  AssistantSettings,
  SearchProviderId,
  SearchSettings,
} from '@/types/assistant'
import type { ID } from '@/types'
import { nowISO } from '@/utils/date'
import { newId } from '@/utils/id'

export const ASSISTANT_STORAGE_KEY = 'flowos.ai_assistant'

const AI_PROVIDER_IDS: AIProviderId[] = [
  'openrouter',
  'groq',
  'gemini',
  'mistral',
  'cerebras',
  'custom',
]
const SEARCH_PROVIDER_IDS: SearchProviderId[] = ['tavily', 'serper', 'exa', 'jina']

export interface LegacyLocalKeysSnapshot {
  providers: Partial<Record<AIProviderId, string>>
  search: Partial<Record<SearchProviderId, string>>
  count: number
  hasAny: boolean
}

function emptyLegacySnapshot(): LegacyLocalKeysSnapshot {
  return { providers: {}, search: {}, count: 0, hasAny: false }
}

function readRawLocalAssistantJson(): Record<string, unknown> | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(ASSISTANT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function extractSettingsContainer(parsed: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!parsed) return null
  const stateObj = parsed.state
  if (stateObj && typeof stateObj === 'object' && !Array.isArray(stateObj)) {
    const settingsObj = (stateObj as Record<string, unknown>).settings
    if (settingsObj && typeof settingsObj === 'object' && !Array.isArray(settingsObj)) {
      return settingsObj as Record<string, unknown>
    }
  }
  const directSettings = parsed.settings
  if (directSettings && typeof directSettings === 'object' && !Array.isArray(directSettings)) {
    return directSettings as Record<string, unknown>
  }
  return null
}

/**
 * Inspect `localStorage` (`flowos.ai_assistant`) read-only for legacy raw API keys.
 */
export function inspectLegacyLocalKeys(): LegacyLocalKeysSnapshot {
  const parsed = readRawLocalAssistantJson()
  const settingsObj = extractSettingsContainer(parsed)
  if (!settingsObj) return emptyLegacySnapshot()

  const providers: Partial<Record<AIProviderId, string>> = {}
  const rawProviders = settingsObj.providers
  if (rawProviders && typeof rawProviders === 'object' && !Array.isArray(rawProviders)) {
    for (const id of AI_PROVIDER_IDS) {
      const entry = (rawProviders as Record<string, unknown>)[id]
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const key = (entry as Record<string, unknown>).apiKey
        if (typeof key === 'string' && key.trim()) {
          providers[id] = key.trim()
        }
      }
    }
  }

  const search: Partial<Record<SearchProviderId, string>> = {}
  const rawSearch = settingsObj.search
  if (rawSearch && typeof rawSearch === 'object' && !Array.isArray(rawSearch)) {
    const key = (rawSearch as Record<string, unknown>).apiKey
    const prov = (rawSearch as Record<string, unknown>).provider
    const searchProv: SearchProviderId =
      typeof prov === 'string' && SEARCH_PROVIDER_IDS.includes(prov as SearchProviderId)
        ? (prov as SearchProviderId)
        : 'tavily'
    if (typeof key === 'string' && key.trim()) {
      search[searchProv] = key.trim()
    }
  }

  const count = Object.keys(providers).length + Object.keys(search).length
  return {
    providers,
    search,
    count,
    hasAny: count > 0,
  }
}

function stripApiKeysFromPersistedEnvelope(rawJson: string): string {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>
    const settingsObj = extractSettingsContainer(parsed)
    if (!settingsObj) return rawJson

    const rawProviders = settingsObj.providers
    if (rawProviders && typeof rawProviders === 'object' && !Array.isArray(rawProviders)) {
      for (const entry of Object.values(rawProviders as Record<string, unknown>)) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          ;(entry as Record<string, unknown>).apiKey = ''
        }
      }
    }

    const rawSearch = settingsObj.search
    if (rawSearch && typeof rawSearch === 'object' && !Array.isArray(rawSearch)) {
      ;(rawSearch as Record<string, unknown>).apiKey = ''
    }

    return JSON.stringify(parsed)
  } catch {
    return rawJson
  }
}

/**
 * Merge any untouched legacy API keys from existing `localStorage` back into the
 * persisted payload in server mode so routine settings updates never silently
 * delete old `localStorage` keys before explicit user confirmation.
 */
function preserveExistingLegacyKeysOnWrite(newRawJson: string): string {
  const sanitizedNew = stripApiKeysFromPersistedEnvelope(newRawJson)
  const legacy = inspectLegacyLocalKeys()
  if (!legacy.hasAny) return sanitizedNew

  try {
    const parsed = JSON.parse(sanitizedNew) as Record<string, unknown>
    const settingsObj = extractSettingsContainer(parsed)
    if (!settingsObj) return sanitizedNew

    const rawProviders = settingsObj.providers
    if (rawProviders && typeof rawProviders === 'object' && !Array.isArray(rawProviders)) {
      for (const [id, legacyKey] of Object.entries(legacy.providers)) {
        const entry = (rawProviders as Record<string, unknown>)[id]
        if (entry && typeof entry === 'object' && !Array.isArray(entry) && legacyKey) {
          ;(entry as Record<string, unknown>).apiKey = legacyKey
        }
      }
    }

    const rawSearch = settingsObj.search
    if (rawSearch && typeof rawSearch === 'object' && !Array.isArray(rawSearch)) {
      const legacySearchEntries = Object.entries(legacy.search)
      if (legacySearchEntries.length > 0) {
        const [, legacySearchKey] = legacySearchEntries[0]
        if (legacySearchKey) {
          ;(rawSearch as Record<string, unknown>).apiKey = legacySearchKey
        }
      }
    }

    return JSON.stringify(parsed)
  } catch {
    return sanitizedNew
  }
}

const assistantPersistStorage: StateStorage = {
  getItem: (name) => {
    if (typeof localStorage === 'undefined') return null
    try {
      const raw = localStorage.getItem(name)
      if (!raw) return null
      return isServerStorage() ? stripApiKeysFromPersistedEnvelope(raw) : raw
    } catch {
      return null
    }
  },
  setItem: (name, value) => {
    if (typeof localStorage === 'undefined') return
    try {
      const payload = isServerStorage() ? preserveExistingLegacyKeysOnWrite(value) : value
      localStorage.setItem(name, payload)
    } catch {
      // Ignore storage quota / access errors
    }
  },
  removeItem: (name) => {
    if (typeof localStorage === 'undefined') return
    try {
      localStorage.removeItem(name)
    } catch {
      // Ignore
    }
  },
}

export interface AssistantStoreState {
  // Persisted settings (non-secret preferences in localStorage; keys live in server secrets.json)
  settings: AssistantSettings

  // Server vault status (masked: { hasKey, last4 } only — never raw keys)
  serverSecrets: SecretsStatusMap
  secretsLoaded: boolean
  legacyLocalKeys: LegacyLocalKeysSnapshot

  // In-memory conversation state
  conversations: AssistantConversation[]
  activeConversationId: string | null
  isGenerating: boolean
  activeError: string | null

  // Actions - Settings & Providers
  setActiveProvider: (id: AIProviderId) => void
  setProviderKey: (id: AIProviderId, key: string) => void
  setProviderModel: (id: AIProviderId, model: string, isCustom?: boolean) => void
  setProviderCustomBaseUrl: (id: AIProviderId, url: string) => void
  setAvailableModels: (id: AIProviderId, models: string[]) => void
  setProviderStatus: (id: AIProviderId, status: AIProviderState['lastStatus'], error?: string) => void
  setSearchSettings: (patch: Partial<SearchSettings>) => void
  setDirectCreationMode: (enabled: boolean) => void
  setAutoSwitchOnQuota: (enabled: boolean) => void
  setCustomInstructions: (instructions: string) => void

  // Actions - Server Secrets Vault & Legacy Migration
  refreshLegacyLocalKeys: () => LegacyLocalKeysSnapshot
  loadSecretStatus: (options?: { autoMigrate?: boolean }) => Promise<void>
  syncSecretsOnStartup: () => Promise<void>
  saveProviderKey: (id: AIProviderId, key: string) => Promise<void>
  deleteProviderKey: (id: AIProviderId) => Promise<void>
  saveSearchKey: (provider: SearchProviderId, key: string) => Promise<void>
  deleteSearchKey: (provider: SearchProviderId) => Promise<void>
  migrateLegacyKeysToServer: () => Promise<boolean>
  clearLegacyLocalKeys: () => void

  // Actions - Conversations & Messages
  loadConversations: (workspaceId: ID) => Promise<void>
  createConversation: (workspaceId: ID, title?: string, webSearchDefault?: boolean) => Promise<string>
  selectConversation: (id: string) => void
  deleteConversation: (workspaceId: ID, id: string) => Promise<void>
  clearConversations: (workspaceId: ID) => Promise<void>
  toggleConversationWebSearch: (id: string) => void

  sendMessage: (workspaceId: ID, text: string) => Promise<void>
  submitAnswers: (workspaceId: ID, messageId: string, answers: Record<string, string>) => Promise<void>
  applyProposalAction: (
    workspaceId: ID,
    messageId: string,
    proposalOverride?: AssistantProposal,
  ) => Promise<{ success: boolean; message: string; createdProjectId?: ID }>
  rollbackProposalAction: (workspaceId: ID, messageId: string) => Promise<boolean>
  cancelProposalAction: (workspaceId: ID, messageId: string) => Promise<void>
  stopGenerating: () => void
}

let activeAbortController: AbortController | null = null

export const useAssistantStore = create<AssistantStoreState>()(
  persist(
    (set, get) => ({
      settings: {
        activeProviderId: 'openrouter',
        providers: { ...DEFAULT_AI_PROVIDERS },
        search: {
          provider: 'tavily',
          apiKey: '',
          enabledDefault: false,
        },
        directCreationMode: false,
        autoSwitchOnQuota: true,
        customInstructions: '',
      },

      serverSecrets: createEmptySecretsStatus(),
      secretsLoaded: false,
      legacyLocalKeys: inspectLegacyLocalKeys(),

      conversations: [],
      activeConversationId: null,
      isGenerating: false,
      activeError: null,

      /* ------------------------------------------------ settings mutations -- */

      setActiveProvider: (id) => {
        set((state) => ({
          settings: { ...state.settings, activeProviderId: id },
        }))
      },

      setProviderKey: (id, key) => {
        // In server mode, raw keys are never kept in persisted client state; use saveProviderKey.
        const storedValue = isServerStorage() ? '' : key.trim()
        set((state) => {
          const currentProv = state.settings.providers[id] || DEFAULT_AI_PROVIDERS[id]
          return {
            settings: {
              ...state.settings,
              providers: {
                ...state.settings.providers,
                [id]: { ...currentProv, apiKey: storedValue, lastStatus: 'idle', lastError: undefined },
              },
            },
          }
        })
      },

      setProviderModel: (id, model, isCustom = false) => {
        set((state) => {
          const currentProv = state.settings.providers[id] || DEFAULT_AI_PROVIDERS[id]
          return {
            settings: {
              ...state.settings,
              providers: {
                ...state.settings.providers,
                [id]: { ...currentProv, selectedModel: model.trim(), isCustomModel: isCustom },
              },
            },
          }
        })
      },

      setProviderCustomBaseUrl: (id, url) => {
        set((state) => {
          const currentProv = state.settings.providers[id] || DEFAULT_AI_PROVIDERS[id]
          return {
            settings: {
              ...state.settings,
              providers: {
                ...state.settings.providers,
                [id]: { ...currentProv, customBaseUrl: url.trim() },
              },
            },
          }
        })
      },

      setAvailableModels: (id, models) => {
        set((state) => {
          const currentProv = state.settings.providers[id] || DEFAULT_AI_PROVIDERS[id]
          return {
            settings: {
              ...state.settings,
              providers: {
                ...state.settings.providers,
                [id]: { ...currentProv, availableModels: models },
              },
            },
          }
        })
      },

      setProviderStatus: (id, status, error) => {
        set((state) => {
          const currentProv = state.settings.providers[id] || DEFAULT_AI_PROVIDERS[id]
          return {
            settings: {
              ...state.settings,
              providers: {
                ...state.settings.providers,
                [id]: { ...currentProv, lastStatus: status, lastError: error },
              },
            },
          }
        })
      },

      setSearchSettings: (patch) => {
        const sanitizedPatch =
          isServerStorage() && 'apiKey' in patch ? { ...patch, apiKey: '' } : patch
        set((state) => ({
          settings: {
            ...state.settings,
            search: { ...state.settings.search, ...sanitizedPatch },
          },
        }))
      },

      setDirectCreationMode: (enabled) => {
        set((state) => ({
          settings: { ...state.settings, directCreationMode: enabled },
        }))
      },

      setAutoSwitchOnQuota: (enabled) => {
        set((state) => ({
          settings: { ...state.settings, autoSwitchOnQuota: enabled },
        }))
      },

      setCustomInstructions: (instructions) => {
        set((state) => ({
          settings: { ...state.settings, customInstructions: instructions },
        }))
      },

      /* --------------------------------------- server secrets & migration -- */

      refreshLegacyLocalKeys: () => {
        const snapshot = inspectLegacyLocalKeys()
        set({ legacyLocalKeys: snapshot })
        return snapshot
      },

      loadSecretStatus: async (options = {}) => {
        const legacy = inspectLegacyLocalKeys()
        set({ legacyLocalKeys: legacy })

        if (!isServerStorage()) {
          set({ serverSecrets: createEmptySecretsStatus(), secretsLoaded: true })
          return
        }

        const status = await secretsRepo.getStatus()
        let nextStatus: SecretsStatusMap = {
          providers: status.providers,
          search: status.search,
        }

        // Non-destructive auto-migration: copy legacy keys not yet in secrets.json
        // without touching or clearing localStorage.
        if (options.autoMigrate !== false && legacy.hasAny) {
          const missingProviders: Partial<Record<AIProviderId, string>> = {}
          for (const [id, key] of Object.entries(legacy.providers) as [AIProviderId, string][]) {
            if (key && !nextStatus.providers[id]?.hasKey) {
              missingProviders[id] = key
            }
          }

          const missingSearch: Partial<Record<SearchProviderId, string>> = {}
          for (const [id, key] of Object.entries(legacy.search) as [SearchProviderId, string][]) {
            if (key && !nextStatus.search[id]?.hasKey) {
              missingSearch[id] = key
            }
          }

          if (Object.keys(missingProviders).length > 0 || Object.keys(missingSearch).length > 0) {
            const saved = await secretsRepo.saveSecrets({
              providers: missingProviders,
              search: missingSearch,
            })
            nextStatus = {
              providers: saved.providers,
              search: saved.search,
            }
          }
        }

        set({ serverSecrets: nextStatus, secretsLoaded: true })
      },

      syncSecretsOnStartup: async () => {
        if (!isServerStorage()) return
        try {
          await get().loadSecretStatus({ autoMigrate: true })
        } catch {
          // Startup sync must never block app rendering
        }
      },

      saveProviderKey: async (id, key) => {
        const trimmed = key.trim()
        if (!trimmed) return

        if (!isServerStorage()) {
          get().setProviderKey(id, trimmed)
          return
        }

        const res = await secretsRepo.saveSecrets({ providers: { [id]: trimmed } })
        set((state) => {
          const currentProv = state.settings.providers[id] || DEFAULT_AI_PROVIDERS[id]
          return {
            serverSecrets: {
              providers: res.providers,
              search: res.search,
            },
            secretsLoaded: true,
            settings: {
              ...state.settings,
              providers: {
                ...state.settings.providers,
                [id]: { ...currentProv, apiKey: '', lastStatus: 'idle', lastError: undefined },
              },
            },
          }
        })
      },

      deleteProviderKey: async (id) => {
        if (!isServerStorage()) {
          get().setProviderKey(id, '')
          return
        }

        const res = await secretsRepo.deleteSecret(id)
        set((state) => {
          const currentProv = state.settings.providers[id] || DEFAULT_AI_PROVIDERS[id]
          return {
            serverSecrets: {
              providers: res.providers,
              search: res.search,
            },
            secretsLoaded: true,
            settings: {
              ...state.settings,
              providers: {
                ...state.settings.providers,
                [id]: { ...currentProv, apiKey: '', lastStatus: 'idle', lastError: undefined },
              },
            },
          }
        })
      },

      saveSearchKey: async (provider, key) => {
        const trimmed = key.trim()
        if (!trimmed) return

        if (!isServerStorage()) {
          get().setSearchSettings({ provider, apiKey: trimmed })
          return
        }

        const res = await secretsRepo.saveSecrets({ search: { [provider]: trimmed } })
        set((state) => ({
          serverSecrets: {
            providers: res.providers,
            search: res.search,
          },
          secretsLoaded: true,
          settings: {
            ...state.settings,
            search: {
              ...state.settings.search,
              provider,
              apiKey: '',
            },
          },
        }))
      },

      deleteSearchKey: async (provider) => {
        if (!isServerStorage()) {
          get().setSearchSettings({ provider, apiKey: '' })
          return
        }

        const res = await secretsRepo.deleteSecret(provider)
        set((state) => ({
          serverSecrets: {
            providers: res.providers,
            search: res.search,
          },
          secretsLoaded: true,
          settings: {
            ...state.settings,
            search: {
              ...state.settings.search,
              apiKey: '',
            },
          },
        }))
      },

      migrateLegacyKeysToServer: async () => {
        const legacy = inspectLegacyLocalKeys()
        set({ legacyLocalKeys: legacy })
        if (!legacy.hasAny || !isServerStorage()) return false

        const status = await secretsRepo.getStatus()
        const providersToSave: Partial<Record<AIProviderId, string>> = {}
        const searchToSave: Partial<Record<SearchProviderId, string>> = {}

        for (const [id, key] of Object.entries(legacy.providers) as [AIProviderId, string][]) {
          if (key && !status.providers[id]?.hasKey) {
            providersToSave[id] = key
          }
        }
        for (const [id, key] of Object.entries(legacy.search) as [SearchProviderId, string][]) {
          if (key && !status.search[id]?.hasKey) {
            searchToSave[id] = key
          }
        }

        if (Object.keys(providersToSave).length > 0 || Object.keys(searchToSave).length > 0) {
          const saved = await secretsRepo.saveSecrets({
            providers: providersToSave,
            search: searchToSave,
          })
          set({
            serverSecrets: {
              providers: saved.providers,
              search: saved.search,
            },
            secretsLoaded: true,
          })
        } else {
          set({
            serverSecrets: {
              providers: status.providers,
              search: status.search,
            },
            secretsLoaded: true,
          })
        }

        return true
      },

      clearLegacyLocalKeys: () => {
        if (typeof localStorage !== 'undefined') {
          try {
            const raw = localStorage.getItem(ASSISTANT_STORAGE_KEY)
            if (raw) {
              localStorage.setItem(ASSISTANT_STORAGE_KEY, stripApiKeysFromPersistedEnvelope(raw))
            }
          } catch {
            // Ignore storage errors
          }
        }
        set({ legacyLocalKeys: emptyLegacySnapshot() })
      },

      /* ------------------------------------------- conversations lifecycle -- */

      loadConversations: async (workspaceId) => {
        const list = await assistantRepo.loadConversations(workspaceId)
        set({
          conversations: list,
          activeConversationId: list[0]?.id ?? null,
        })
      },

      createConversation: async (workspaceId, title, webSearchDefault) => {
        const id = newId()
        const now = nowISO()
        const newConv: AssistantConversation = {
          id,
          workspaceId,
          title: title || 'گفتگوی جدید',
          createdAt: now,
          updatedAt: now,
          webSearchEnabled: webSearchDefault ?? get().settings.search.enabledDefault,
          messages: [],
        }

        await assistantRepo.saveConversation(newConv)

        set((state) => ({
          conversations: [newConv, ...state.conversations],
          activeConversationId: id,
          activeError: null,
        }))

        return id
      },

      selectConversation: (id) => {
        set({ activeConversationId: id, activeError: null })
      },

      deleteConversation: async (workspaceId, id) => {
        await assistantRepo.deleteConversation(workspaceId, id)
        set((state) => {
          const filtered = state.conversations.filter((c) => c.id !== id)
          const nextActive = state.activeConversationId === id ? filtered[0]?.id ?? null : state.activeConversationId
          return {
            conversations: filtered,
            activeConversationId: nextActive,
          }
        })
      },

      clearConversations: async (workspaceId) => {
        await assistantRepo.clearAllConversations(workspaceId)
        set({ conversations: [], activeConversationId: null })
      },

      toggleConversationWebSearch: (id) => {
        const conv = get().conversations.find((c) => c.id === id)
        if (!conv) return
        const updated = { ...conv, webSearchEnabled: !conv.webSearchEnabled }
        void assistantRepo.saveConversation(updated)
        set((state) => ({
          conversations: state.conversations.map((c) => (c.id === id ? updated : c)),
        }))
      },

      /* --------------------------------------------- messaging & execution -- */

      sendMessage: async (workspaceId, text) => {
        if (!text.trim() || get().isGenerating) return

        if (isServerStorage() && !get().secretsLoaded) {
          await get().loadSecretStatus({ autoMigrate: true }).catch(() => {})
        }

        let convId = get().activeConversationId
        let conv = get().conversations.find((c) => c.id === convId)

        if (!convId || !conv) {
          convId = await get().createConversation(workspaceId, text.slice(0, 30))
          conv = get().conversations.find((c) => c.id === convId)!
        }

        const userMsg: AssistantMessage = {
          id: newId(),
          role: 'user',
          content: text.trim(),
          createdAt: nowISO(),
        }

        const updatedMessages = [...conv.messages, userMsg]
        const updatedConv: AssistantConversation = {
          ...conv,
          title: conv.messages.length === 0 ? text.slice(0, 35) : conv.title,
          updatedAt: nowISO(),
          messages: updatedMessages,
        }

        await assistantRepo.saveConversation(updatedConv)
        set((state) => ({
          conversations: state.conversations.map((c) => (c.id === convId ? updatedConv : c)),
          isGenerating: true,
          activeError: null,
        }))

        activeAbortController = new AbortController()

        try {
          const activeProvId = get().settings.activeProviderId
          let provider = get().settings.providers[activeProvId] || DEFAULT_AI_PROVIDERS[activeProvId]
          const searchProvider = get().settings.search.provider

          let result = await callAssistant({
            workspaceId,
            userPrompt: text.trim(),
            conversationHistory: updatedMessages,
            provider,
            searchSettings: get().settings.search,
            webSearchEnabled: conv.webSearchEnabled,
            hasServerKey: Boolean(get().serverSecrets.providers[activeProvId]?.hasKey),
            hasServerSearchKey: Boolean(get().serverSecrets.search[searchProvider]?.hasKey),
            customInstructions: get().settings.customInstructions,
            signal: activeAbortController.signal,
          })

          // Handle quota error auto-switch if enabled
          if (result.isQuotaError && get().settings.autoSwitchOnQuota) {
            get().setProviderStatus(activeProvId, 'quota_exhausted', result.error)
            // Look for another provider with a configured API key (inline or on server)
            const otherProvKey = (Object.keys(get().settings.providers) as AIProviderId[]).find(
              (pId) =>
                pId !== activeProvId &&
                Boolean(
                  get().settings.providers[pId]?.apiKey?.trim() ||
                    get().serverSecrets.providers[pId]?.hasKey,
                ),
            )
            if (otherProvKey) {
              get().setActiveProvider(otherProvKey)
              provider = get().settings.providers[otherProvKey]
              result = await callAssistant({
                workspaceId,
                userPrompt: text.trim(),
                conversationHistory: updatedMessages,
                provider,
                searchSettings: get().settings.search,
                webSearchEnabled: conv.webSearchEnabled,
                hasServerKey: Boolean(get().serverSecrets.providers[otherProvKey]?.hasKey),
                hasServerSearchKey: Boolean(get().serverSecrets.search[searchProvider]?.hasKey),
                customInstructions: get().settings.customInstructions,
                signal: activeAbortController.signal,
              })
            }
          }

          // Direct creation mode handling (if enabled and proposal is a simple create action)
          const finalProposal = result.proposal
          let actionStatus: AssistantMessage['actionStatus'] = finalProposal ? 'pending' : undefined
          let undoLog: AssistantMessage['undoLog'] = undefined

          if (
            finalProposal &&
            get().settings.directCreationMode &&
            finalProposal.type === 'create_project_tasks' &&
            (finalProposal.tasks?.length ?? 0) <= 3
          ) {
            try {
              const execRes = await executeProposal(workspaceId, finalProposal)
              actionStatus = 'executed'
              undoLog = execRes.undoLog
              result.message = `${result.message}\n\n✅ ${execRes.message}`
            } catch {
              // fallback to pending card if direct execution failed
              actionStatus = 'pending'
            }
          }

          const assistantMsg: AssistantMessage = {
            id: newId(),
            role: 'assistant',
            content: result.message,
            createdAt: nowISO(),
            questions: result.questions,
            proposal: finalProposal,
            actionStatus,
            undoLog,
            sources: result.sources,
            error: result.error,
          }

          const finalConv: AssistantConversation = {
            ...updatedConv,
            updatedAt: nowISO(),
            messages: [...updatedMessages, assistantMsg],
          }

          await assistantRepo.saveConversation(finalConv)
          set((state) => ({
            conversations: state.conversations.map((c) => (c.id === convId ? finalConv : c)),
            isGenerating: false,
          }))
        } catch (err) {
          const errorMsg = (err as Error).message || 'خطا در برقراری ارتباط با دستیار.'
          set({ isGenerating: false, activeError: errorMsg })
        } finally {
          activeAbortController = null
        }
      },

      submitAnswers: async (workspaceId, messageId, answers) => {
        const convId = get().activeConversationId
        const conv = get().conversations.find((c) => c.id === convId)
        if (!conv) return

        // Format answers into clear text prompt
        const formattedAnswers = Object.entries(answers)
          .map(([qId, ans]) => `پاسخ به ${qId}: ${ans}`)
          .join('\n')

        // Update the target message with selectedAnswers
        const updatedMsgs = conv.messages.map((m) =>
          m.id === messageId ? { ...m, selectedAnswers: answers } : m,
        )
        const updatedConv = { ...conv, messages: updatedMsgs }
        await assistantRepo.saveConversation(updatedConv)

        set((state) => ({
          conversations: state.conversations.map((c) => (c.id === convId ? updatedConv : c)),
        }))

        // Trigger continuation message
        await get().sendMessage(workspaceId, `پاسخ‌های من به سؤالات شما:\n${formattedAnswers}`)
      },

      applyProposalAction: async (workspaceId, messageId, proposalOverride) => {
        const convId = get().activeConversationId
        const conv = get().conversations.find((c) => c.id === convId)
        if (!conv) return { success: false, message: 'گفتگو یافت نشد.' }

        const targetMsg = conv.messages.find((m) => m.id === messageId)
        const proposalToRun = proposalOverride || targetMsg?.proposal
        if (!proposalToRun) return { success: false, message: 'پیشنهادی برای اجرا وجود ندارد.' }

        try {
          const execRes = await executeProposal(workspaceId, proposalToRun)

          const updatedMsgs = conv.messages.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  actionStatus: 'executed' as const,
                  undoLog: execRes.undoLog,
                  proposal: proposalToRun,
                }
              : m,
          )

          const updatedConv = { ...conv, updatedAt: nowISO(), messages: updatedMsgs }
          await assistantRepo.saveConversation(updatedConv)

          set((state) => ({
            conversations: state.conversations.map((c) => (c.id === convId ? updatedConv : c)),
          }))

          return {
            success: true,
            message: execRes.message,
            createdProjectId: execRes.createdProjectId,
          }
        } catch (err) {
          const msg = (err as Error).message || 'خطا در اجرای پیشنهاد.'
          return { success: false, message: msg }
        }
      },

      rollbackProposalAction: async (_workspaceId, messageId) => {
        const convId = get().activeConversationId
        const conv = get().conversations.find((c) => c.id === convId)
        if (!conv) return false

        const targetMsg = conv.messages.find((m) => m.id === messageId)
        if (!targetMsg?.undoLog) return false

        try {
          await rollbackGranular(targetMsg.undoLog)

          const updatedMsgs = conv.messages.map((m) =>
            m.id === messageId ? { ...m, actionStatus: 'undone' as const } : m,
          )

          const updatedConv = { ...conv, updatedAt: nowISO(), messages: updatedMsgs }
          await assistantRepo.saveConversation(updatedConv)

          set((state) => ({
            conversations: state.conversations.map((c) => (c.id === convId ? updatedConv : c)),
          }))

          return true
        } catch {
          return false
        }
      },

      cancelProposalAction: async (_workspaceId, messageId) => {
        const convId = get().activeConversationId
        const conv = get().conversations.find((c) => c.id === convId)
        if (!conv) return

        const updatedMsgs = conv.messages.map((m) =>
          m.id === messageId ? { ...m, actionStatus: 'cancelled' as const } : m,
        )

        const updatedConv = { ...conv, updatedAt: nowISO(), messages: updatedMsgs }
        await assistantRepo.saveConversation(updatedConv)

        set((state) => ({
          conversations: state.conversations.map((c) => (c.id === convId ? updatedConv : c)),
        }))
      },

      stopGenerating: () => {
        if (activeAbortController) {
          activeAbortController.abort()
          activeAbortController = null
        }
        set({ isGenerating: false })
      },
    }),
    {
      name: ASSISTANT_STORAGE_KEY,
      storage: createJSONStorage(() => assistantPersistStorage),
      partialize: (state) => ({ settings: state.settings }),
    },
  ),
)
