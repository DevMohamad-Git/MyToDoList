const MAX_JSON_BYTES = 4 * 1024 * 1024
const MAX_UPLOAD_BYTES = 64 * 1024 * 1024
const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

export function isLocalhostRequest(req) {
  const remote = req?.socket?.remoteAddress
  if (remote && !LOOPBACK_ADDRS.has(remote)) {
    return false
  }
  const hostHeader = String(req?.headers?.host || '').toLowerCase()
  if (hostHeader) {
    const hostname = hostHeader.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1')
    if (hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '::1') {
      return false
    }
  }
  return true
}

export function sendJson(res, statusCode, payload) {
  if (res.headersSent) return
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

export function readBodyBuffer(req, maxBytes = MAX_JSON_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0

    req.on('data', (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        const err = new Error('Payload too large')
        err.statusCode = 413
        reject(err)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export async function readJsonBody(req, maxBytes = MAX_JSON_BYTES) {
  const buf = await readBodyBuffer(req, maxBytes)
  if (buf.length === 0) return {}
  try {
    const parsed = JSON.parse(buf.toString('utf8'))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('Request body must be a JSON object')
      err.statusCode = 400
      throw err
    }
    return parsed
  } catch (err) {
    if (err && err.statusCode) throw err
    const parseErr = new Error('Invalid JSON body')
    parseErr.statusCode = 400
    throw parseErr
  }
}

export function extractMultipartBoundary(contentType) {
  if (!contentType || !contentType.toLowerCase().includes('multipart/form-data')) return null
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
  return match ? match[1] || match[2] : null
}

/**
 * Parse a `multipart/form-data` buffer cleanly preserving exact binary bytes for the uploaded file.
 */
export function parseMultipartForm(buffer, boundary) {
  const delimiter = Buffer.from(`--${boundary}`)
  const fields = {}
  let file = null

  let pos = buffer.indexOf(delimiter)
  if (pos === -1) return { fields, file }

  while (pos !== -1) {
    pos += delimiter.length
    // Check closing boundary `--`
    if (buffer[pos] === 45 && buffer[pos + 1] === 45) break
    // Skip CRLF after boundary
    if (buffer[pos] === 13 && buffer[pos + 1] === 10) pos += 2

    const headerEnd = buffer.indexOf(Buffer.from('\r\n\r\n'), pos)
    if (headerEnd === -1) break

    const headerStr = buffer.slice(pos, headerEnd).toString('utf8')
    const dataStart = headerEnd + 4

    const nextBoundary = buffer.indexOf(delimiter, dataStart)
    if (nextBoundary === -1) break

    // Part body ends right before `\r\n--boundary`
    let dataEnd = nextBoundary
    if (dataEnd >= 2 && buffer[dataEnd - 2] === 13 && buffer[dataEnd - 1] === 10) {
      dataEnd -= 2
    }

    const partData = buffer.slice(dataStart, dataEnd)
    const dispMatch = headerStr.match(/content-disposition:[^\r\n]*;\s*name="([^"]+)"/i)
    const filenameMatch = headerStr.match(/filename="([^"]*)"/i)
    const typeMatch = headerStr.match(/content-type:\s*([^\r\n;]+)/i)

    const fieldName = dispMatch ? dispMatch[1] : ''
    if (filenameMatch) {
      file = {
        fieldName,
        filename: filenameMatch[1] || 'attachment.bin',
        mimeType: (typeMatch ? typeMatch[1].trim() : '') || 'application/octet-stream',
        buffer: partData,
      }
    } else if (fieldName) {
      fields[fieldName] = partData.toString('utf8')
    }

    pos = nextBoundary
  }

  return { fields, file }
}

export async function readAttachmentUpload(req, url) {
  const contentType = String(req.headers['content-type'] || '')
  const boundary = extractMultipartBoundary(contentType)

  if (boundary) {
    const raw = await readBodyBuffer(req, MAX_UPLOAD_BYTES)
    const parsed = parseMultipartForm(raw, boundary)
    if (!parsed.file) {
      const err = new Error('Missing file part in multipart/form-data upload')
      err.statusCode = 400
      throw err
    }
    return {
      filename: parsed.file.filename,
      mimeType: parsed.file.mimeType,
      buffer: parsed.file.buffer,
      taskId: parsed.fields.taskId || url.searchParams.get('taskId') || null,
      projectId: parsed.fields.projectId || url.searchParams.get('projectId') || null,
      clientVisible:
        parsed.fields.clientVisible === 'true' ||
        parsed.fields.clientVisible === '1' ||
        url.searchParams.get('clientVisible') === 'true' ||
        url.searchParams.get('clientVisible') === '1',
      id: parsed.fields.id || url.searchParams.get('id') || undefined,
    }
  }

  if (contentType.toLowerCase().includes('application/json')) {
    const body = await readJsonBody(req)
    if (!body.filename || typeof body.dataBase64 !== 'string') {
      const err = new Error('JSON attachment upload requires filename and dataBase64')
      err.statusCode = 400
      throw err
    }
    const buffer = Buffer.from(body.dataBase64, 'base64')
    if (buffer.length > MAX_UPLOAD_BYTES) {
      const err = new Error('Attachment exceeds maximum upload size')
      err.statusCode = 413
      throw err
    }
    return {
      filename: String(body.filename),
      mimeType: String(body.mimeType || 'application/octet-stream'),
      buffer,
      taskId: body.taskId ?? null,
      projectId: body.projectId ?? null,
      clientVisible: Boolean(body.clientVisible),
      id: body.id || undefined,
    }
  }

  const buffer = await readBodyBuffer(req, MAX_UPLOAD_BYTES)
  const rawHeaderName = req.headers['x-filename']
  let filename = url.searchParams.get('filename') || ''
  if (!filename && typeof rawHeaderName === 'string') {
    try {
      filename = decodeURIComponent(rawHeaderName)
    } catch {
      filename = rawHeaderName
    }
  }
  return {
    filename: filename || 'attachment.bin',
    mimeType: contentType.split(';')[0].trim() || 'application/octet-stream',
    buffer,
    taskId: url.searchParams.get('taskId') || null,
    projectId: url.searchParams.get('projectId') || null,
    clientVisible:
      url.searchParams.get('clientVisible') === 'true' ||
      url.searchParams.get('clientVisible') === '1' ||
      req.headers['x-client-visible'] === 'true' ||
      req.headers['x-client-visible'] === '1',
    id: url.searchParams.get('id') || undefined,
  }
}
