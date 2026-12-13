import { apiGet, apiPut, apiRequestJson } from '@/api/client'
import { isServerStorage } from '@/storage/driver'
import type { AIProviderId, SearchProviderId } from '@/types/assistant'

export interface SecretStatus {
  hasKey: boolean
  last4: string | null
}

export interface SecretsStatusMap {
  providers: Record<AIProviderId, SecretStatus>
  search: Record<SearchProviderId, SecretStatus>
}

export interface SecretsStatusResponse extends SecretsStatusMap {
  ok: boolean
}

export interface SaveSecretsPayload {
  providers?: Partial<Record<AIProviderId, string>>
  search?: Partial<Record<SearchProviderId, string>>
}

export function createEmptySecretsStatus(): SecretsStatusMap {
  return {
    providers: {
      openrouter: { hasKey: false, last4: null },
      groq: { hasKey: false, last4: null },
      gemini: { hasKey: false, last4: null },
      mistral: { hasKey: false, last4: null },
      cerebras: { hasKey: false, last4: null },
      custom: { hasKey: false, last4: null },
    },
    search: {
      tavily: { hasKey: false, last4: null },
      serper: { hasKey: false, last4: null },
      exa: { hasKey: false, last4: null },
      jina: { hasKey: false, last4: null },
    },
  }
}

/**
 * Repository for managing AI & web-search API secrets stored in `<DATA_DIR>/secrets.json`
 * on the local server. Never receives or caches raw keys from the server.
 */
export const secretsRepo = {
  async getStatus(): Promise<SecretsStatusResponse> {
    if (!isServerStorage()) {
      return { ok: true, ...createEmptySecretsStatus() }
    }
    return apiGet<SecretsStatusResponse>('/api/secrets/status', {
      suppressConnectionError: true,
    })
  },

  async saveSecrets(payload: SaveSecretsPayload): Promise<SecretsStatusResponse> {
    return apiPut<SecretsStatusResponse>('/api/secrets', payload)
  },

  async deleteSecret(providerId: AIProviderId | SearchProviderId): Promise<SecretsStatusResponse & { deleted: boolean }> {
    const { data } = await apiRequestJson<SecretsStatusResponse & { deleted: boolean }>(
      `/api/secrets/${encodeURIComponent(providerId)}`,
      { method: 'DELETE' },
    )
    return data
  },
}
