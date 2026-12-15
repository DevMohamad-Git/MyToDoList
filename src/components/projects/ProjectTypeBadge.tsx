import { Briefcase, GraduationCap, User } from '@phosphor-icons/react'
import { Badge } from '@/components/ui'
import { PROJECT_TYPE_CLASS } from '@/config/constants'
import { projectTypeLabel } from '@/i18n'
import type { ProjectType } from '@/types'

export function ProjectTypeIcon({
  type,
  className = 'size-3',
}: {
  type: ProjectType
  className?: string
}) {
  if (type === 'university') return <GraduationCap className={className} />
  if (type === 'client') return <Briefcase className={className} />
  return <User className={className} />
}

export function ProjectTypeBadge({ projectType }: { projectType?: ProjectType }) {
  const safeType: ProjectType =
    projectType === 'university' || projectType === 'client' ? projectType : 'personal'
  return (
    <Badge className={PROJECT_TYPE_CLASS[safeType]}>
      <ProjectTypeIcon type={safeType} className="size-3" />
      <span>{projectTypeLabel(safeType)}</span>
    </Badge>
  )
}
