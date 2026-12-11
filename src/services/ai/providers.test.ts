// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getProviderBaseUrl } from './providers'
import { executeWebSearch } from './webSearch'

describe('AI proxy routing in browser', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('always routes built-in AI providers through /api-proxy/*', () => {
    expect(getProviderBaseUrl('openrouter')).toBe('/api-proxy/openrouter')
    expect(getProviderBaseUrl('groq')).toBe('/api-proxy/groq')
    expect(getProviderBaseUrl('gemini')).toBe('/api-proxy/gemini/v1beta')
    expect(getProviderBaseUrl('mistral')).toBe('/api-proxy/mistral/v1')
    expect(getProviderBaseUrl('cerebras')).toBe('/api-proxy/cerebras/v1')
    expect(getProviderBaseUrl('custom', 'http://localhost:11434/v1')).toBe('http://localhost:11434/v1')
  })

  it('always routes web search providers through /api-proxy/*', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      new Response(JSON.stringify({ results: [], organic: [], data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await executeWebSearch('flowos test', { provider: 'tavily', apiKey: 'tvly-key', enabledDefault: true })
    await executeWebSearch('flowos test', { provider: 'serper', apiKey: 'serper-key', enabledDefault: true })
    await executeWebSearch('flowos test', { provider: 'exa', apiKey: 'exa-key', enabledDefault: true })
    await executeWebSearch('flowos test', { provider: 'jina', apiKey: 'jina-key', enabledDefault: true })

    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(fetchMock.mock.calls[0][0]).toBe('/api-proxy/tavily/search')
    expect(fetchMock.mock.calls[1][0]).toBe('/api-proxy/serper/search')
    expect(fetchMock.mock.calls[2][0]).toBe('/api-proxy/exa/search')
    expect(fetchMock.mock.calls[3][0]).toBe('/api-proxy/jina/flowos%20test')
  })
})
