import { Fragment, type ReactNode } from 'react'
import { cn } from '@/utils/cn'
import { normalizeSafeHttpUrl } from '@/utils/url'

export interface MarkdownPreviewProps {
  content: string
  className?: string
  emptyText?: string
}

/**
 * Parse inline markdown tokens (`**bold**`, `` `code` ``, `[label](url)`) into safe React nodes.
 * Never uses `dangerouslySetInnerHTML`, and only renders `<a>` for validated `http`/`https` URLs.
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const tokenRe = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\([^)]+\))/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let tokenIdx = 0

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const token = match[0]
    const key = `${keyPrefix}-${tokenIdx++}`

    if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      const inner = token.slice(2, -2)
      nodes.push(
        <strong key={key} className="font-semibold text-foreground">
          {inner}
        </strong>,
      )
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const inner = token.slice(1, -1)
      nodes.push(
        <code
          key={key}
          dir="ltr"
          className="rounded bg-muted/80 px-1.5 py-0.5 font-mono text-[0.85em] text-foreground"
        >
          {inner}
        </code>,
      )
    } else if (token.startsWith('[')) {
      const closeBracket = token.indexOf(']')
      const label = token.slice(1, closeBracket)
      const rawUrl = token.slice(closeBracket + 2, -1)
      const safeUrl = normalizeSafeHttpUrl(rawUrl)
      if (safeUrl) {
        nodes.push(
          <a
            key={key}
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
          >
            {label}
          </a>,
        )
      } else {
        nodes.push(
          <span key={key} className="text-muted-foreground">
            {label}
          </span>,
        )
      }
    }

    lastIndex = tokenRe.lastIndex
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }

  return nodes
}

export function MarkdownPreview({ content, className, emptyText }: MarkdownPreviewProps) {
  const normalized = content.replace(/\r\n/g, '\n').trim()
  if (!normalized) {
    return emptyText ? (
      <p className={cn('text-sm text-muted-foreground italic', className)}>{emptyText}</p>
    ) : null
  }

  const lines = normalized.split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let blockKey = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push(
        <pre
          key={`b-${blockKey++}`}
          dir="ltr"
          className="overflow-x-auto rounded-lg border border-border/70 bg-muted/60 p-3 text-start font-mono text-xs leading-relaxed text-foreground"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      )
      continue
    }

    // Headings (# .. ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      const level = headingMatch[1].length
      const text = headingMatch[2]
      const k = `b-${blockKey++}`
      const headingClasses =
        level === 1
          ? 'text-lg font-bold text-foreground mt-3 first:mt-0'
          : level === 2
            ? 'text-base font-bold text-foreground mt-3 first:mt-0'
            : level === 3
              ? 'text-sm font-semibold text-foreground mt-2.5 first:mt-0'
              : 'text-sm font-medium text-foreground mt-2 first:mt-0'
      const Tag = (`h${level}` as 'h1' | 'h2' | 'h3' | 'h4')
      blocks.push(
        <Tag key={k} className={headingClasses}>
          {renderInline(text, k)}
        </Tag>,
      )
      i += 1
      continue
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`b-${blockKey++}`} className="my-2 border-border/70" />)
      i += 1
      continue
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i += 1
      }
      const k = `b-${blockKey++}`
      blocks.push(
        <blockquote
          key={k}
          className="border-s-2 border-primary/50 bg-muted/30 py-1.5 ps-3 pe-2 text-sm text-muted-foreground"
        >
          {quoteLines.map((ql, idx) => (
            <Fragment key={`${k}-q-${idx}`}>
              {idx > 0 ? <br /> : null}
              {renderInline(ql, `${k}-q-${idx}`)}
            </Fragment>
          ))}
        </blockquote>,
      )
      continue
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''))
        i += 1
      }
      const k = `b-${blockKey++}`
      blocks.push(
        <ul key={k} className="list-disc space-y-1 ps-5 text-sm text-foreground">
          {items.map((item, idx) => (
            <li key={`${k}-li-${idx}`} className="leading-relaxed">
              {renderInline(item, `${k}-li-${idx}`)}
            </li>
          ))}
        </ul>,
      )
      continue
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''))
        i += 1
      }
      const k = `b-${blockKey++}`
      blocks.push(
        <ol key={k} className="list-decimal space-y-1 ps-5 text-sm text-foreground">
          {items.map((item, idx) => (
            <li key={`${k}-ol-${idx}`} className="leading-relaxed">
              {renderInline(item, `${k}-ol-${idx}`)}
            </li>
          ))}
        </ol>,
      )
      continue
    }

    // Paragraph (collect consecutive non-special lines)
    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i].trim()
      if (
        !cur ||
        cur.startsWith('```') ||
        /^(#{1,4})\s+/.test(cur) ||
        /^(-{3,}|\*{3,})$/.test(cur) ||
        cur.startsWith('>') ||
        /^[-*]\s+/.test(cur) ||
        /^\d+[.)]\s+/.test(cur)
      ) {
        break
      }
      paraLines.push(cur)
      i += 1
    }
    const k = `b-${blockKey++}`
    blocks.push(
      <p key={k} className="text-sm leading-relaxed text-foreground">
        {paraLines.map((pl, idx) => (
          <Fragment key={`${k}-p-${idx}`}>
            {idx > 0 ? <br /> : null}
            {renderInline(pl, `${k}-p-${idx}`)}
          </Fragment>
        ))}
      </p>,
    )
  }

  return (
    <div dir="auto" className={cn('space-y-2.5 text-start', className)}>
      {blocks}
    </div>
  )
}
