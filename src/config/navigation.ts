import {
  CalendarDots,
  ChartBar,
  CheckSquare,
  ClipboardText,
  Folders,
  GearSix,
  Repeat,
  Sparkle,
  SquaresFour,
  Target,
  Timer,
  Trophy,
  type Icon,
} from '@phosphor-icons/react'
import type { TranslationKey } from '@/i18n'

export interface NavItem {
  key: string
  to: string
  label: TranslationKey
  icon: Icon
  end?: boolean
  keywords?: string[]
}

export const PRIMARY_NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', to: '/', label: 'navDashboard', icon: SquaresFour, end: true, keywords: ['home', 'overview', 'داشبورد', 'خانه'] },
  { key: 'tasks', to: '/tasks', label: 'navTasks', icon: CheckSquare, keywords: ['todo', 'list', 'کارها', 'تسک'] },
  { key: 'planner', to: '/planner', label: 'navPlanner', icon: CalendarDots, keywords: ['calendar', 'schedule', 'برنامه', 'تقویم'] },
  { key: 'projects', to: '/projects', label: 'navProjects', icon: Folders, keywords: ['kanban', 'پروژه'] },
  { key: 'focus', to: '/focus', label: 'navFocus', icon: Timer, keywords: ['pomodoro', 'timer', 'تمرکز', 'پومودورو'] },
]

export const MORE_NAV_ITEMS: NavItem[] = [
  { key: 'habits', to: '/habits', label: 'navHabits', icon: Repeat, keywords: ['routine', 'عادت'] },
  { key: 'goals', to: '/goals', label: 'navGoals', icon: Target, keywords: ['okrs', 'هدف', 'اهداف'] },
  { key: 'reviews', to: '/reviews', label: 'navReviews', icon: ClipboardText, keywords: ['daily', 'weekly', 'مرور'] },
  { key: 'analytics', to: '/analytics', label: 'navAnalytics', icon: ChartBar, keywords: ['stats', 'charts', 'تحلیل', 'آنالیتیکس', 'آمار'] },
  { key: 'achievements', to: '/achievements', label: 'navAchievements', icon: Trophy, keywords: ['badges', 'دستاورد'] },
]

export const UTILITY_NAV_ITEMS: NavItem[] = [
  { key: 'assistant', to: '/assistant', label: 'navAssistant', icon: Sparkle, keywords: ['ai', 'chat', 'دستیار', 'هوشمند'] },
  { key: 'settings', to: '/settings', label: 'navSettings', icon: GearSix, keywords: ['preferences', 'config', 'تنظیمات'] },
]

export const ALL_NAV_ITEMS: NavItem[] = [
  ...PRIMARY_NAV_ITEMS,
  ...MORE_NAV_ITEMS,
  ...UTILITY_NAV_ITEMS,
]
