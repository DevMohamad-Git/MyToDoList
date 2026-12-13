import { resolveProxyEndpoint } from './providers'
import type { SearchSettings, WebSearchSource } from '@/types/assistant'

export async function executeWebSearch(
  query: string,
  settings: SearchSettings,
  hasServerKey = false,
): Promise<WebSearchSource[]> {
  const trimmedKey = settings.apiKey?.trim() || ''
  if (!trimmedKey && !hasServerKey) {
    return []
  }

  const useProxy = typeof window !== 'undefined'

  switch (settings.provider) {
    case 'tavily': {
      const endpoint = useProxy
        ? resolveProxyEndpoint('/api-proxy/tavily/search')
        : 'https://api.tavily.com/search'
      const bodyPayload: Record<string, unknown> = {
        query,
        search_depth: 'basic',
        max_results: 5,
      }
      if (trimmedKey) {
        bodyPayload.api_key = trimmedKey
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      })

      if (!res.ok) {
        throw new Error(`خطای سرویس Tavily (${res.status}): ${res.statusText}`)
      }

      const data = await res.json()
      if (Array.isArray(data.results)) {
        return data.results
          .map((r: { title?: string; url?: string; content?: string }) => ({
            title: r.title || 'منبع وب',
            url: r.url || '',
            snippet: r.content || '',
          }))
          .filter((s: WebSearchSource) => Boolean(s.url && s.url.startsWith('http')))
      }
      return []
    }

    case 'serper': {
      const endpoint = useProxy
        ? resolveProxyEndpoint('/api-proxy/serper/search')
        : 'https://google.serper.dev/search'
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      }
      if (trimmedKey) {
        headers['X-API-KEY'] = trimmedKey
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          q: query,
          num: 5,
        }),
      })

      if (!res.ok) {
        throw new Error(`خطای سرویس Serper (${res.status}): ${res.statusText}`)
      }

      const data = await res.json()
      if (Array.isArray(data.organic)) {
        return data.organic
          .map((r: { title?: string; link?: string; snippet?: string }) => ({
            title: r.title || 'منبع وب',
            url: r.link || '',
            snippet: r.snippet || '',
          }))
          .filter((s: WebSearchSource) => Boolean(s.url && s.url.startsWith('http')))
      }
      return []
    }

    case 'exa': {
      const endpoint = useProxy
        ? resolveProxyEndpoint('/api-proxy/exa/search')
        : 'https://api.exa.ai/search'
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      }
      if (trimmedKey) {
        headers['x-api-key'] = trimmedKey
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query,
          numResults: 5,
        }),
      })

      if (!res.ok) {
        throw new Error(`خطای سرویس Exa (${res.status}): ${res.statusText}`)
      }

      const data = await res.json()
      if (Array.isArray(data.results)) {
        return data.results
          .map((r: { title?: string; url?: string; text?: string }) => ({
            title: r.title || 'منبع وب',
            url: r.url || '',
            snippet: r.text || '',
          }))
          .filter((s: WebSearchSource) => Boolean(s.url && s.url.startsWith('http')))
      }
      return []
    }

    case 'jina': {
      const endpoint = useProxy
        ? resolveProxyEndpoint(`/api-proxy/jina/${encodeURIComponent(query)}`)
        : `https://s.jina.ai/${encodeURIComponent(query)}`
      const headers: Record<string, string> = {
        Accept: 'application/json',
      }
      if (trimmedKey) {
        headers.Authorization = `Bearer ${trimmedKey}`
      }

      const res = await fetch(endpoint, {
        headers,
      })

      if (!res.ok) {
        throw new Error(`خطای سرویس Jina (${res.status}): ${res.statusText}`)
      }

      const data = await res.json()
      if (Array.isArray(data.data)) {
        return data.data
          .map((r: { title?: string; url?: string; description?: string }) => ({
            title: r.title || 'منبع وب',
            url: r.url || '',
            snippet: r.description || '',
          }))
          .filter((s: WebSearchSource) => Boolean(s.url && s.url.startsWith('http')))
      }
      return []
    }

    default:
      return []
  }
}
