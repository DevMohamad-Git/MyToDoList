# FlowOS Workspace Export / Import Format (`flow-os.workspace`)

این سند ساختار استاندارد فایل JSON خروجی/ورودی FlowOS را توضیح می‌دهد تا بتوانید از ابزارها یا اسکریپت‌های بیرونی یک فایل معتبر بسازید و آن را در FlowOS (به‌صورت فضای کاری جدید یا افزودن به فضای کاری فعلی) Import کنید.

---

## ۱. حداقل ساختار معتبر (Minimal Valid Example)

تنها فیلدهای اجباری در سطح ریشه `format`، `version` و `workspace` هستند. بقیه آرایه‌ها اختیاری‌اند و اگر نباشند خالی در نظر گرفته می‌شوند.

```json
{
  "format": "flow-os.workspace",
  "version": 1,
  "workspace": {
    "name": "External Workspace"
  },
  "projects": [
    {
      "id": "proj-1",
      "name": "Website Redesign",
      "status": "active",
      "priority": "high",
      "color": "#6366f1",
      "tags": ["design", "web"]
    }
  ],
  "tasks": [
    {
      "id": "task-1",
      "title": "Design landing page",
      "status": "planned",
      "priority": "high",
      "projectId": "proj-1",
      "dueDate": "2026-12-20T18:00:00.000Z",
      "estimatedDuration": 60,
      "tags": ["ui"]
    },
    {
      "id": "task-2",
      "title": "Prepare copy",
      "status": "inbox",
      "priority": "medium",
      "parentTaskId": "task-1"
    }
  ],
  "habits": [
    {
      "id": "habit-1",
      "title": "Daily Reading",
      "frequency": "daily",
      "target": 1,
      "unit": "pages"
    }
  ],
  "goals": [
    {
      "id": "goal-1",
      "title": "Ship v2.0",
      "status": "active",
      "priority": "high",
      "linkedProjectIds": ["proj-1"],
      "linkedHabitIds": ["habit-1"]
    }
  ]
}
```

---

## ۲. فیلدهای سطح ریشه (Top-Level Fields)

| فیلد | نوع | اجباری؟ | توضیح |
| --- | --- | --- | --- |
| `format` | `string` | بله | باید دقیقاً `"flow-os.workspace"` باشد. |
| `version` | `number` | بله | نسخه فرمت؛ در حال حاضر `1` (مقادیر بالاتر رد می‌شوند). |
| `workspace` | `object` | بله | اطلاعات فضای کاری (`name` توصیه می‌شود؛ فیلدهای `description`, `color`, `icon`, `settings` اختیاری‌اند). |
| `projects` | `Project[]` | خیر | لیست پروژه‌ها. |
| `tasks` | `Task[]` | خیر | لیست کارها و زیرکارها. |
| `goals` | `Goal[]` | خیر | لیست اهداف. |
| `habits` | `Habit[]` | خیر | لیست عادت‌ها. |
| `habitEntries` | `HabitEntry[]` | خیر | لاگ‌های انجام عادت (ارجاع به `habitId` و `day` با فرمت `YYYY-MM-DD`). |
| `timeEntries` | `TimeEntry[]` | خیر | ثبت زمان کارها (`duration` به دقیقه، `day` با فرمت `YYYY-MM-DD`). |
| `focusSessions` | `FocusSession[]` | خیر | جلسات تمرکز/پومودورو (`duration` به دقیقه). |
| `dailyReviews` | `DailyReview[]` | خیر | مرورهای روزانه (`day` با فرمت `YYYY-MM-DD`). |
| `weeklyReviews` | `WeeklyReview[]` | خیر | مرورهای هفتگی (`weekStart` با فرمت `YYYY-MM-DD`). |
| `achievements` | `EarnedAchievement[]` | خیر | دستاوردهای ثبت‌شده. |
| `activity` | `ActivityRecord[]` | خیر | گزارش تاریخچه فعالیت‌ها. |
| `attachments` | `Attachment[]` | خیر | متادیتای پیوست‌ها (در صورت نبود `data` به‌عنوان متادیتا وارد می‌شود). |
| `scratchpads` | `Record<string, string>` | خیر | یادداشت‌های سریع روزانه با کلید `YYYY-MM-DD`. |

> **نکته امنیتی:** کلیدهای API دستیار هوشمند هرگز در خروجی Export/Backup قرار نمی‌گیرند و فیلدهای قدیمی `ai` در صورت وجود نادیده گرفته می‌شوند.

---

## ۳. مقادیر مجاز (Enums) و ارجاعات

- **Task `status`**: `"inbox"` | `"planned"` | `"in_progress"` | `"blocked"` | `"completed"` | `"cancelled"` (پیش‌فرض: `"inbox"`)
- **Priority (`priority`)**: `"critical"` | `"high"` | `"medium"` | `"low"` (پیش‌فرض: `"medium"`)
- **Project `status`**: `"planning"` | `"active"` | `"on_hold"` | `"completed"` | `"archived"` (پیش‌فرض: `"active"`)
- **Goal `status`**: `"active"` | `"achieved"` | `"paused"` | `"abandoned"` (پیش‌فرض: `"active"`)
- **Habit `frequency`**: `"daily"` | `"weekly"` | `"custom"` (پیش‌فرض: `"daily"`)
- **Focus `mode`**: `"pomodoro"` | `"stopwatch"` | `"countdown"`
- **TimeEntry `sessionType`**: `"focus"` | `"short_break"` | `"long_break"` | `"manual"`
- **تاریخ‌ها و زمان‌ها**:
  - `ISODateTime`: رشته ISO-8601 مانند `"2026-12-20T09:30:00.000Z"`
  - `DayKey`: تاریخ محلی با فرمت `"YYYY-MM-DD"`
  - تمام مدت‌زمان‌ها (`estimatedDuration`, `actualDuration`, `duration`) بر حسب **دقیقه** هستند.

---

## ۴. رفتار شناسه‌ها (IDs) در هنگام Import

- می‌توانید برای ارجاعات داخلی فایل (مثل `projectId` در کارها، `parentTaskId` برای زیرکارها، `habitId` در `habitEntries`، یا `linkedProjectIds` در اهداف) از هر رشته یکتای دلخواه در همان فایل استفاده کنید (مثل `"p1"`, `"t1"`).
- FlowOS هنگام Import (چه در حالت **فضای کاری جدید** و چه در حالت **افزودن به فضای کاری فعلی**) تمام شناسه‌ها را به شناسه‌های جدید یکتا نگاشت (Remap) می‌کند تا **هیچ رکورد موجودی بازنویسی نشود** و در عین حال ارتباط بین پروژه‌ها، کارها، اهداف و عادت‌های فایل ورودی حفظ شود.
