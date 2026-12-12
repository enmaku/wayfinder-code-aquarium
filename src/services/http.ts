import type { Http, HttpResponse } from '../domain/github'

/**
 * `fetch` adapter for the GitHub client. Never throws on a non-2xx status (the client
 * classifies those), lower-cases header names, and never puts request headers (which carry
 * the token) into an error: transport failures are rethrown with a generic message.
 */
export function createFetchHttp(fetchImpl: typeof fetch = (...args) => fetch(...args)): Http {
  return async (url, headers): Promise<HttpResponse> => {
    let res: Response
    try {
      res = await fetchImpl(url, { headers })
    } catch {
      throw new Error('Network error: could not reach GitHub.')
    }
    const responseHeaders: Record<string, string> = {}
    res.headers.forEach((value, key) => {
      responseHeaders[key.toLowerCase()] = value
    })
    let json: unknown = null
    try {
      json = await res.json()
    } catch {
      // Empty or non-JSON body (e.g. a 204 or an HTML error page): the status carries the meaning.
    }
    return { status: res.status, headers: responseHeaders, json }
  }
}
