import {
  BarChart3,
  CalendarDays,
  CheckSquare,
  ClipboardCheck,
  FolderKanban,
  LayoutDashboard,
  Repeat,
  Settings,
  Sparkles,
  Target,
  Timer,
  Trophy,
} from 'lucide-react'
import type { TranslationKey } from '@/i18n'

export interface NavItem {
  key: string
  to: string
  label: TranslationKey
  icon: typeof LayoutDashboard
  end?: boolean
  keywords?: string[]
}

export const PRIMARY_NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', to: '/', label: 'navDashboard', icon: LayoutDashboard, end: true, keywords: ['home', 'overview', 'داشبورد', 'خانه'] },
  { key: 'tasks', to: '/tasks', label: 'navTasks', icon: CheckSquare, keywords: ['todo', 'list', 'کارها', 'تسک'] },
  { key: 'planner', to: '/planner', label: 'navPlanner', icon: CalendarDays, keywords: ['calendar', 'schedule', 'برنامه', 'تقویم'] },
  { key: 'projects', to: '/projects', label: 'navProjects', icon: FolderKanban, keywords: ['kanban', 'پروژه'] },
  { key: 'focus', to: '/focus', label: 'navFocus', icon: Timer, keywords: ['pomodoro', 'timer', 'تمرکز', 'پومودورو'] },
]

export const MORE_NAV_ITEMS: NavItem[] = [
  { key: 'habits', to: '/habits', label: 'navHabits', icon: Repeat, keywords: ['routine', 'عادت'] },
  { key: 'goals', to: '/goals', label: 'navGoals', icon: Target, keywords: ['okrs', 'هدف', 'اهداف'] },
  { key: 'reviews', to: '/reviews', label: 'navReviews', icon: ClipboardCheck, keywords: ['daily', 'weekly', 'مرور'] },
  { key: 'analytics', to: '/analytics', label: 'navAnalytics', icon: BarChart3, keywords: ['stats', 'charts', 'تحلیل', 'آنالیتیکس', 'آمار'] },
  { key: 'achievements', to: '/achievements', label: 'navAchievements', icon: Trophy, keywords: ['badges', 'دستاورد'] },
]

export const UTILITY_NAV_ITEMS: NavItem[] = [
  { key: 'assistant', to: '/assistant', label: 'navAssistant', icon: Sparkles, keywords: ['ai', 'chat', 'دستیار', 'هوشمند'] },
  { key: 'settings', to: '/settings', label: 'navSettings', icon: Settings, keywords: ['preferences', 'config', 'تنظیمات'] },
]

export const ALL_NAV_ITEMS: NavItem[] = [
  ...PRIMARY_NAV_ITEMS,
  ...MORE_NAV_ITEMS,
  ...UTILITY_NAV_ITEMS,
]
