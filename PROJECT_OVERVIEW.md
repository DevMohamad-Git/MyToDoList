# گزارش جامع بررسی و شناخت فنی پروژه FlowOS

> **وضعیت ممیزی:** بررسی کاملاً **فقط‌خواندنی** بر اساس سورس‌کد واقعی، پیکربندی‌ها و خروجی ابزارهای تحلیل ایستای پروژه (تاریخ بررسی: ۲۱ آذر ۱۴۰۵ / ۱۱ دسامبر ۲۰۲۶).  
> **توجه:** هیچ فایل سورس، پیکربندی یا داده‌ای تغییر نکرده، نصب نشده و پاک نشده است. تنها این فایل (`PROJECT_OVERVIEW.md`) در ریشه پروژه ایجاد شده است.

---

## ۱. معرفی کلی

**FlowOS** (در بخش‌هایی از کد و دیتابیس با نام قبلی **Momentum OS**) یک سیستم مدیریت بهره‌وری شخصی، کارها، زمان‌بندی روزانه، پروژه‌ها، تمرکز (پومودورو)، عادت‌ها، اهداف، تحلیل عملکرد، مرورهای دوره‌ای، دستاوردها و دستیار هوش مصنوعی است که با معماری **کاملاً محلی (Local-First)** در مرورگر اجرا می‌شود.

- **مخاطب هدف:** کاربران فارسی‌زبان (با پشتیبانی کامل از تقویم جلالی و چیدمان راست‌به‌چپ RTL، به‌همراه قابلیت تغییر زبان به انگلیسی LTR) که می‌خواهند بدون وابستگی به سرور مرکزی و ثبت‌نام ابری، تمام جریان کار شخصی، عادت‌ها، پروژه‌ها، زمان تمرکز و حتی اهداف مالی/عددی خود را یکجا مدیریت کنند.
- **مرحله تکمیل:** اپلیکیشن در وضعیت **نسخه ۱.۰ عملیاتی (Functional v1.0 / Feature-Rich Prototype)** اما با **تعدادی باگ رگرسیون و بخش‌های ناهماهنگ بین لایه‌ها** قرار دارد.
  - هسته اصلی (کارها، پروژه‌ها، برنامه‌ریز روزانه، تایمر تمرکز، عادت‌ها، اهداف، تحلیل‌ها، خروجی/ورودی JSON و دستیار AI با پیش‌نمایش و Undo گرانولار) پیاده‌سازی شده و کار می‌کند.
  - با این حال، در وضعیت فعلی مخزن: دستور `typecheck` (و در نتیجه `npm run build`) **به دلیل ۱ خطای تایپ در `src/components/reviews/ReviewHistory.tsx:331` شکست می‌خورد**، و `npm run lint` نیز **۴ خطای بحرانی قوانین React Hooks** در همان فایل و **۳۰ هشدار** برمی‌گرداند. همچنین برخی تنظیمات ظاهری یا نگهداری داده، صرفاً در UI یا state موقت هستند و به چرخه واقعی برنامه متصل نشده‌اند.

---

## ۲. تکنولوژی‌ها و نسخه‌ها

بر اساس [`package.json`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/package.json) و فایل‌های پیکربندی:

| دسته | تکنولوژی / کتابخانه | نسخه | توضیح و کاربرد در پروژه |
|---|---|---|---|
| **فریم‌ورک UI** | React + React DOM | `^19.0.0` | نسخه ۱۹ با `StrictMode` در [`src/main.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/main.tsx) |
| **زبان** | TypeScript | `^5.7.3` | با `strict: true` و `noUnusedLocals`/`noUnusedParameters` در [`tsconfig.app.json`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/tsconfig.app.json) (اما `noUncheckedIndexedAccess` فعال نیست) |
| **ابزار ساخت** | Vite + `@vitejs/plugin-react` | `^6.1.0` / `^4.3.4` | سرور توسعه روی پورت `5173` با پروکسی dev برای APIهای هوش مصنوعی و جستجوی وب |
| **PWA** | `vite-plugin-pwa` (Workbox) | `^0.21.1` | سرویس‌ورکر `autoUpdate` برای کش آفلاین؛ در محیط dev غیرفعال (`devOptions.enabled: false`) |
| **استایل و UI** | Tailwind CSS + `@tailwindcss/vite` | `^4.0.6` | Tailwind v4 با Design Tokens مبتنی بر CSS Variables در [`src/index.css`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/index.css) |
| **فونت فارسی** | `vazirmatn` | `^33.0.3` | لود محلی (`vazirmatn/Vazirmatn-font-face.css`) در [`src/main.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/main.tsx) |
| **آیکون‌ها** | `lucide-react` | `^0.475.0` | آیکون‌های برداری سراسر برنامه |
| **کلاس‌های کمکی** | `clsx` + `tailwind-merge` | `^2.1.1` / `^3.0.1` | ترکیب‌شده در تابع `cn()` در [`src/utils/cn.ts`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/utils/cn.ts) |
| **مدیریت State** | `zustand` | `^5.0.3` | استورهای سبک با میان‌افزار `persist` روی `localStorage` |
| **دیتابیس محلی** | `dexie` + `dexie-react-hooks` | `^4.0.11` / `^1.1.7` | IndexedDB به‌عنوان منبع اصلی داده + هوک واکنشی `useLiveQuery` |
| **روتینگ** | `react-router-dom` | `^7.1.5` | `BrowserRouter` با ۱۳ مسیر زیر `AppShell` در [`src/App.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/App.tsx) |
| **نمودارها** | `recharts` | `^2.15.1` | نمودار خطی امتیاز، میله‌ای ساعت/روز و دایره‌ای پروژه‌ها در آنالیتیکس و مرور هفتگی |
| **تاریخ و تقویم** | `date-fns` + `date-fns-jalali` | `^4.1.0` / `^4.4.0-0` | محاسبات میلادی داخلی و نمایش/تقویم هجری شمسی در حالت فارسی |
| **درگ‌اند‌دراپ** | **بدون کتابخانه خارجی** | — | پیاده‌سازی دستی با HTML5 Drag & Drop API در [`ProjectKanban.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/components/projects/ProjectKanban.tsx) و [`PlannerPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/PlannerPage.tsx) + Pointer Events دستی برای جابه‌جایی بلوک‌های تایم‌لاین |
| **تست و لینت** | Vitest + Testing Library + `fake-indexeddb` + ESLint | `^3.0.5` / `^9.20.0` | محیط تست `jsdom`؛ در حال حاضر فقط ۵ فایل تست وجود دارد |

---

## ۳. ساختار پروژه و الگوهای معماری

پروژه از **معماری لایه‌ای محلی (Layered Local-First Architecture)** پیروی می‌کند (البته در برخی صفحات مثل [`ProjectDetailPage.tsx:51,114`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/ProjectDetailPage.tsx#L114) یا [`DailyReviewPanel.tsx:19,169`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/components/reviews/DailyReviewPanel.tsx#L169) مستقیماً به `db` دسترسی پیدا شده که قاعده لایه‌ها را نقض کرده است).

### درخت پوشه‌ها و فایل‌های مهم

```text
MyToDoList/
├── FlowOS.bat                 # لانچر دابل‌کلیک ویندوز برای اجرای npm start
├── index.html                 # اسکریپت پیش از رندر برای تم، فونت، زبان و RTL + پیام راهنما روی file://
├── vite.config.ts             # تنظیمات Vite، PWA manifest/workbox و dev proxy برای AI/Search API
├── package.json               # اسکریپت‌ها و وابستگی‌ها
├── public/                    # favicon.svg، icon-192.png، icon-512.png
└── src/
    ├── App.tsx                # روتر اصلی، bootstrap فضای کاری، requestPersistentStorage، ErrorBoundary
    ├── main.tsx               # مقداردهی اولیه ظاهر/زبان، فونت Vazirmatn و رندر React
    ├── index.css              # Design tokens، تم روشن/تاریک، Accentها، reduced-motion و high-perf
    ├── config/
    │   ├── constants.ts       # تنظیمات پیش‌فرض امتیاز/برنامه‌ریزی/پومودورو، کلاس وضعیت‌ها، محدودیت حجم فایل
    │   └── tasksPageConfig.ts # فلگ‌های ۳ فاز صفحه TasksPage (در حال حاضر همه true)
    ├── types/
    │   ├── index.ts           # مدل‌های دامنه (Workspace, Task, Project, Goal, Habit, Review, ...)
    │   └── assistant.ts       # تایپ‌های دستیار هوشمند، Proposalها و GranularUndoLog
    ├── database/
    │   ├── db.ts              # تعریف MomentumDB (Dexie v1 و v2)، ایندکس‌های ترکیبی، برآورد فضا
    │   ├── factories.ts       # توابع سازنده پیش‌فرض برای موجودیت‌ها
    │   └── seed.ts            # ژنراتور داده‌های دمو (در حال حاضر بدون استفاده در اپ / Dead code)
    ├── storage/               # لایه Repository روی IndexedDB و فایل‌سیستم مرورگر
    │   ├── workspaceRepo.ts   # CRUD فضای کاری، deep-merge تنظیمات، حذف/پاکسازی آبشاری
    │   ├── taskRepo.ts        # CRUD کارها، زیرکارها، تکرار خودکار، دابلیکیت، syncActualDuration، آمار کلی
    │   ├── projectRepo.ts     # CRUD پروژه‌ها و مایلستون‌ها
    │   ├── goalRepo.ts        # CRUD اهداف، تراکنش‌های مالی، لینک پروژه و عادت
    │   ├── habitRepo.ts       # CRUD عادت‌ها و لاگ روزانه/یادداشت عادت
    │   ├── timeRepo.ts        # timeRepo و focusRepo (ثبت هم‌زمان FocusSession و TimeEntry)
    │   ├── reviewRepo.ts      # reviewRepo (روزانه/هفتگی) و achievementRepo
    │   ├── attachmentRepo.ts  # ذخیره فایل در IndexedDB (blobs) یا پوشه محلی لینک‌شده
    │   ├── activityRepo.ts    # ثبت لاگ فعالیت‌ها و هرس لاگ‌های قدیمی
    │   ├── assistantRepo.ts   # ذخیره مکالمات دستیار در db.meta با حذف خودکار پس از ۳۰ روز
    │   └── fileSystem.ts      # File System Access API (linkFolder، خواندن/نوشتن فایل، downloadBlob)
    ├── stores/                # استورهای Zustand
    │   ├── workspace.ts       # وضعیت bootstrap، فضای کاری فعال و متدهای آپدیت تنظیمات
    │   ├── appearance.ts      # تم، رنگ تاکیدی، تراکم، reducedMotion، highPerformance، fontSize
    │   ├── navigationModules.ts # نمایش/مخفی‌سازی ماژول‌ها در سایدبار (پیش‌فرض: ۵ ماژول خاموش)
    │   ├── focusStore.ts      # موتور پایدار تایمر (Pomodoro/Countdown/Stopwatch)، صدای محیطی، PiP، Zen
    │   └── assistantStore.ts  # تنظیمات و ارائه‌دهنده‌های AI، مکالمات، اجرای Proposal و Undo گرانولار
    ├── hooks/
    │   ├── useSnapshot.ts     # هوک واکنشی بارگذاری کل داده‌های فضای کاری با useLiveQuery
    │   ├── useProjectsData.ts # بارگذاری و محاسبه آمار/سلامت پرتفوی پروژه‌ها
    │   ├── useGoalsData.ts    # بارگذاری و محاسبه آمار اهداف، پروژه‌ها و عادت‌های متصل
    │   ├── useTaskReminders.ts# هوک پس‌زمینه هشدار شروع کارهای زمان‌بندی‌شده (با Web Worker ticker)
    │   └── useDebounce.ts     # دیبانس ورودی جستجو
    ├── services/              # منطق دامنه خالص (Pure Domain Services)
    │   ├── analytics.ts       # buildAnalyticsIndex، computeDayStats، computeRangeStats، گزارش‌های نمودار
    │   ├── scoring.ts         # موتور ۶ مؤلفه‌ای امتیاز بهره‌وری روزانه
    │   ├── progress.ts        # محاسبه پیشرفت کار/زیرکار، پروژه، سلامت پروژه، هدف و وابستگی‌ها
    │   ├── planner.ts         # ساخت تایم‌لاین روز، تشخیص تداخل، Auto-Schedule و Reschedule عقب‌افتاده‌ها
    │   ├── streaks.ts         # محاسبه زنجیره عادت‌ها و فعالیت روزانه (بدون جریمه امروزِ ناتمام)
    │   ├── recurrence.ts      # موتور تکرار کارها (روزانه، هفتگی، ماهانه، سالانه)
    │   ├── recommendations.ts # موتور پیشنهادهای هوشمند داشبورد
    │   ├── achievements.ts    # کاتالوگ ۲۰ دستاورد، امتیاز XP و سیستم ۹ سطح (Level)
    │   ├── importExport.ts    # خروجی و ورودی JSON با اعتبارسنجی و remapping شناسه‌ها
    │   ├── dbMaintenance.ts   # تشخیص ناهنجاری، Health Score، Vacuum/Optimize و Snapshot محلی
    │   ├── notifications.ts   # Web Notification، Service Worker notification، زنگ Web Audio و Worker ticker
    │   ├── ambientAudio.ts    # تولید صدای سفید، صورتی (باران)، قهوه‌ای و باینورال ۴۰Hz با Web Audio API
    │   ├── pipTimer.ts        # تایمر شناور Always-on-Top با Canvas + captureStream + Picture-in-Picture
    │   └── ai/                # موتور دستیار هوشمند (aiClient, providers, promptTemplates, queryData, actionExecutor, webSearch)
    ├── i18n/                  # دیکشنری دوزبانه (fa.ts پیش‌فرض، en.ts، index.ts)
    ├── utils/                 # date.ts, jalali.ts, math.ts, confetti.ts, exportProject.ts, id.ts, cn.ts
    ├── components/
    │   ├── ui/                # کامپوننت‌های پایه (Button, Card, Modal, Drawer, Field, JalaliDatePicker, Toast, ...)
    │   ├── layout/            # AppShell, WorkspaceSwitcher, ErrorBoundary
    │   ├── tasks/             # TaskRow, TaskEditorModal, QuickAddDialog, TaskInlineAdd, TaskBatchBar, ...
    │   ├── projects/          # ProjectCard, ProjectKanban
    │   ├── habits/            # HabitIcon, HabitDetailModal, HabitNoteModal
    │   ├── reviews/           # DailyReviewPanel, WeeklyReviewPanel, ReviewHistory, ScoreBreakdownModal, ...
    │   └── assistant/         # AssistantSettingsCard, TreePreviewCard, DiffPreviewCard, QuestionCard
    └── pages/                 # ۱۳ صفحه روت‌شده
```

---

## ۴. ذخیره‌سازی داده

FlowOS هیچ بک‌اند یا دیتابیس ابری ندارد و داده‌ها در **۴ لایه ذخیره‌سازی مرورگر** نگهداری می‌شوند:

### الف) پایگاه‌داده IndexedDB (`momentum-os` در [`src/database/db.ts`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/database/db.ts))
نسخه فعلی اسکیما **`v2`** است و **۱۶ جدول** دارد:
1. `workspaces`: فضای کاری (`id`, `name`, `description`, `color`, `icon`, `isDemo`, `settings`, `createdAt`, `updatedAt`).
2. `projects`: پروژه‌ها (`workspaceId`, `status`, `priority`, `startDate`, `deadline`, `manualProgress`, `tags`, `milestones[]`, `order`, `completedAt`).
3. `tasks`: کارها (`workspaceId`, `projectId`, `parentTaskId`, `goalId`, `title`, `description`, `status`, `priority`, `tags[]`, `startDate`, `dueDate`, `estimatedDuration`, `actualDuration`, `manualProgress`, `scoreWeight`, `recurrence`, `dependencies[]`, `links[]`, `notes`, `order`, `archived`, `recurrenceSourceId`, `completedAt`).
4. `attachments`: متادیتای پیوست‌ها (`taskId`, `projectId`, `filename`, `mimeType`, `size`, `storage: 'indexeddb' | 'filesystem'`, `blobKey`, `filePath`).
5. `blobs`: باینری فایل‌های پیوست‌شده در IndexedDB (`key`, `workspaceId`, `blob`).
6. `timeEntries`: لاگ‌های زمانی (`taskId`, `projectId`, `startTime`, `endTime`, `duration`, `sessionType`, `note`, `day`).
7. `focusSessions`: نشست‌های تمرکز (`taskId`, `projectId`, `startTime`, `endTime`, `duration`, `mode`, `pomodoroCycle`, `plannedDuration`, `completed`, `interruptions`, `day`).
8. `goals`: اهداف (`title`, `status`, `priority`, `deadline`, `milestones[]`, `linkedProjectIds[]`, `linkedHabitIds[]`, `targetType: 'standard' | 'financial' | 'metric' | 'habit'`, `targetAmount`, `currentAmount`, `unit`, `financialTransactions[]`, `manualProgress`).
9. `habits`: عادت‌ها (`title`, `frequency: 'daily' | 'weekly' | 'custom'`, `target`, `unit`, `weekDays[]`, `color`, `icon`, `archived`, `order`).
10. `habitEntries`: ثبت روزانه عادت‌ها (`habitId`, `day`, `count`, `note`).
11. `dailyReviews`: مرور روزانه (`day`, `score`, `completedTaskIds[]`, `incompleteTaskIds[]`, `selfRating`, `wentWell`, `blockers`, `improve`, `notes`).
12. `weeklyReviews`: مرور هفتگی (`weekStart`, `score`, `completionRate`, `focusMinutes`, `bestDay`, `weakestDay`, `highlights`, `challenges`, `nextWeekFocus`, `notes`, `aiAnalysis`).
13. `achievements`: دستاوردهای کسب‌شده (`achievementKey`, `earnedAt`, `value`).
14. `activity`: تاریخچه رویدادها (`type`, `entityKind`, `entityId`, `summary`, `meta`, `day`).
15. `meta`: کلید-مقدار عمومی؛ شامل `activeWorkspaceId`، نقاط بازیابی محلی (`snapshot_<workspaceId>_snap_<ts>`) و مکالمات دستیار (`assistant_conv_<workspaceId>_<convId>`).
16. `folders`: هندل پوشه‌های محلی لینک‌شده از طریق File System Access API (`FileSystemDirectoryHandle` برای هر `workspaceId`).

### ب) `localStorage`
- `momentum.appearance`: تنظیمات ظاهر (تم، رنگ تاکیدی، تراکم، کاهش انیمیشن، حالت پرسرعت، سایز فونت).
- `momentum.language`: زبان رابط کاربری (`fa` یا `en`).
- `flowos.navigation_modules`: وضعیت روشن/خاموش بودن ماژول‌های منوی کناری.
- `momentum.focus_session`: وضعیت تایمر تمرکز جاری (`startStamp`, `mode`, `phase`, `cycle`, صدا، صدای محیطی).
- `flowos.ai_assistant`: تنظیمات دستیار هوشمند شامل **کلیدهای API به‌صورت متن ساده (Plaintext)**، مدل انتخابی و کلید جستجوی وب.
- `flowos_scratchpad_<workspaceId>_<dayKey>`: یادداشت سریع روزانه داشبورد.
- `flow_planner_notifications`: وضعیت روشن/خاموش بودن هشدارهای صفحه‌ی برنامه‌ریز.

### پ) `sessionStorage`
- `flow_alerted_<dayKey>`: لیست شناسه‌های کارهایی که امروز اعلان شروع گرفته‌اند (برای جلوگیری از تکرار در همان سشن).
- `flowos_dismissed_assistant_banner`: وضعیت بستن بنر پیشنهادی دستیار در داشبورد.

### ت) File System Access API (`src/storage/fileSystem.ts`)
- فقط در مرورگرهای کرومیومی (`showDirectoryPicker`)؛ امکان ذخیره پیوست‌ها روی پوشه واقعی دیسک کاربر به‌جای IndexedDB. در فایرفاکس و سافاری پشتیبانی نمی‌شود و به IndexedDB برمی‌گردد.

### ارتباطات اصلی مدل داده
- هر موجودیت با `workspaceId` ایزوله می‌شود.
- `Task` می‌تواند متعلق به یک `Project` (`projectId`) و یک `Goal` (`goalId`) باشد، زیرکار یک `Task` دیگر باشد (`parentTaskId`)، وابسته به کارهای دیگر باشد (`dependencies[]`) و با `TimeEntry`/`FocusSession` و `Attachment` مرتبط شود.
- `Goal` می‌تواند به چند `Project` (`linkedProjectIds[]`) و چند `Habit` (`linkedHabitIds[]`) متصل شود و تراکنش مالی (`financialTransactions[]`) داشته باشد.
- `FocusSession` هنگام ذخیره در `focusRepo.save()` هم‌زمان یک رکورد `TimeEntry` نیز می‌سازد تا `actualDuration` کار و زمان پروژه به‌روز بماند.

### پشتیبان‌گیری، خروجی و ورودی
1. **خروجی کامل فضای کاری (Export JSON)** در [`src/services/importExport.ts`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/services/importExport.ts): فرمت `flow-os.workspace` v1 شامل تمام جداول اصلی + گزینه اختیاری پیوست‌ها (Base64) و لاگ فعالیت.
2. **ورودی (Import JSON)**: اعتبارسنجی کامل ساختار، سپس درج تراکنشی با **تولید شناسه‌های جدید (ID remapping)** در حالت پیش‌فرض `new_workspace` (امن، بدون بازنویسی).
3. **نقاط بازیابی محلی (Local Snapshots)** در [`src/services/dbMaintenance.ts`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/services/dbMaintenance.ts): ذخیره نسخه کامل فضای کاری (بدون باینری پیوست‌ها) در جدول `db.meta` با قابلیت مشاهده لیست، بازیابی (`replace`) و حذف.
4. **سایر خروجی‌ها**: گزارش JSON در صفحه آنالیتیکس، کپی/دانلود Markdown در صفحه پروژه و کپی Markdown در مرورهای روزانه/هفتگی.

### ریسک‌های از دست رفتن داده
- **پاک شدن کش/دیتای مرورگر (Clear site data) یا Eviction مرورگر:** با وجود فراخوانی `navigator.storage.persist()` در [`App.tsx:40`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/App.tsx#L40)، هیچ همگام‌سازی ابری یا بکاپ خودکار روی فایل دیسک وجود ندارد؛ همچنین اسنپ‌شات‌های محلی نیز **داخل همان IndexedDB** ذخیره می‌شوند و با پاک شدن دیتای سایت مرورگر، خود بکاپ‌ها هم از بین می‌روند.
- **مواردی که در بکاپ Export/Snapshot گنجانده نمی‌شوند:** یادداشت سریع داشبورد (`flowos_scratchpad_*` در `localStorage`)، تنظیمات ظاهر/زبان/ماژول‌ها، تنظیمات و مکالمات دستیار AI، و باینری پیوست‌ها به‌طور پیش‌فرض (اگر تیک پیوست‌ها روشن نشود، صرفاً متادیتا صادر می‌شود).
- **Undo ناقص هنگام حذف کار در صفحه کارها:** در [`TasksPage.tsx:251-276`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/TasksPage.tsx#L251) و [`taskRepo.ts:532`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/storage/taskRepo.ts#L532)، اگر کاری دارای زیرکار، پیوست یا TimeEntry را حذف کنید و دکمه «واگردانی» را بزنید، فقط خود کار والد بازگردانده می‌شود و زیرکارها و پیوست‌هایش برای همیشه حذف شده‌اند.
- **باز شدن هم‌زمان در چند تب:** هیچ قفل بین‌تبی یا هماهنگ‌سازی `localStorage` بین تب‌ها برای تایمر یا یادداشت‌ها وجود ندارد؛ همچنین `workspaceRepo.remove()` و `clearContent()` رکوردهای `snapshot_*` و `assistant_conv_*` را از `db.meta` پاک نمی‌کنند.

---

## ۵. فهرست کامل صفحه‌ها و قابلیت‌ها

تمامی مسیرهای تعریف‌شده در [`src/App.tsx:55-71`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/App.tsx#L55):

### ۱) داشبورد (`/` — [`src/pages/DashboardPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/DashboardPage.tsx))
- **نمایش‌ها:** ۵ کارت آماری بالا (کارهای باز، کارهای معوق، تکمیل‌شده امروز، زمان تمرکز امروز، و حلقه امتیاز امروز + دلتا نسبت به دیروز)، بنر پیشنهادی دستیار، بنر تایمر فعال (در صورت اجرا)، بخش «مرور سریع» ۳ ستونه (عادت‌های امروز، اهداف فعال، پروژه‌های فعال)، بخش «برنامه امروز» (گروه‌بندی‌شده بر اساس پروژه)، کارت «پیشنهادهای هوشمند» (حداکثر ۴ مورد)، نوار ۷ روز آینده با فیلتر تعاملی روز، و «یادداشت سریع امروز» (Scratchpad).
- **عملیات‌ها:** دسترسی سریع به ساخت کار/پروژه/هدف/عادت/تایمر، تیک زدن کار و عادت، باز کردن ویرایشگر کار، فیلتر کارهای ۷ روز آینده، نوشتن یادداشت سریع.
- **ناقص/ظاهری:**
  - یادداشت سریع (Scratchpad) به `workspace.id` در `useState` مقید است؛ با تغییر فضای کاری از سایدبار بدون رفرش صفحه، متن یادداشت فضای کاری قبلی روی صفحه می‌ماند (`DashboardPage.tsx:110`).
  - بنر پیشنهادی دستیار متن فارسی را مستقیماً در URL query انکود کرده و بستن آن فقط در `sessionStorage` ذخیره می‌شود.

### ۲) کارها (`/tasks` — [`src/pages/TasksPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/TasksPage.tsx))
- **نمایش‌ها:** هدر با نوار جستجوی مرکزی (شورتکات `/`)، ۳ کارت KPI قابل کلیک (در حال نمایش، صندوق ورودی، مسدودشده)، نوار ابزار فیلتر وضعیت (`open`, `today`, `overdue`, `inbox`, `blocked`, `completed`, `all`)، فیلتر پروژه/اولویت/تگ، گروه‌بندی (بدون گروه، پروژه، اولویت، تاریخ سررسید)، مرتب‌سازی (ترتیب، سررسید، اولویت، عنوان، تاریخ ساخت)، کادر افزودن سریع خطی (`TaskInlineAdd`)، لیست مجازی (`VirtualTaskList` برای ۳۰+ مورد)، زیرکارهای تودرتو، منوی راست‌کلیک (`TaskContextMenu`) و نوار عملیات گروهی شناور (`TaskBatchBar`).
- **عملیات‌ها:** افزودن خطی با `#tag` و `!priority`، باز کردن کشوی ویرایش (`TaskEditorModal` در حالت `drawer` با ۵ تب: جزئیات، زمان‌بندی/تکرار، زیرکار/وابستگی/لینک، پیوست فایل، ثبت زمان)، انتخاب گروهی (تکمیل، تغییر اولویت، انتقال پروژه، حذف)، کپی کار، شروع تمرکز روی کار، واگردانی تکمیل و حذف.
- **ناقص/مشکلات:**
  - کاراکترهای خراب UTF-8 (Mojibake) در خط ۴۰۴ (`title="Ù¾Ø§Ú© Ú©Ø±Ø¯Ù†"`) و خط ۸۶۹ (`â€”`, `â€¦`) دیده می‌شود.
  - در خط ۶۶۰ عبارت `selectedIds.size > 0` و شورتکات `N` با `AppShell` تداخل دارد (هر دو مودال QuickAdd باز می‌کنند).
  - باگ در `VirtualTaskList`: عبور تعداد از ۲۹ به ۳۰ باعث عدم اتصال مجدد Scroll Listener می‌شود و با باز شدن زیرکارها، ارتفاع ثابت ۵۶px به‌هم می‌ریزد.

### ۳) برنامه‌ریز روزانه (`/planner` — [`src/pages/PlannerPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/PlannerPage.tsx))
- **نمایش‌ها:** ناوبری روز (قبلی، تقویم جلالی، بعدی، امروز)، نوار ظرفیت بار کاری و نشانگر تداخل زمانی، تایم‌لاین ساعتی روز (با خط قرمز زمان زنده اکنون، بزرگ‌نمایی فشرده/کامل، بافر بین کارها ۰ تا ۱۵ دقیقه)، لیست بک‌لاگ قابل جستجو و فیلتر در کنار تایم‌لاین، باکس هشدار «عقب افتاده از برنامه» با ۳ استراتژی باززمان‌بندی خودکار، و بنر تغییر وظیفه (Transition alert).
- **عملیات‌ها:** زمان‌بندی خودکار (`Auto-Plan` با پیش‌نمایش و اعمال)، جابه‌جایی بلوک‌ها با درگ روی تایم‌لاین (Pointer Events با اسنپ ۱۵ دقیقه‌ای)، کشیدن کار از بک‌لاگ روی تایم‌لاین (HTML5 DnD)، برگرداندن بلوک به بک‌لاگ با درگ یا دکمه Undo، کلیک روی ساعت خالی برای ثبت سریع کار در آن ساعت، و روشن/خاموش کردن هشدار دسکتاپ.
- **ناقص/ظاهری:**
  - تنظیم `defaultCalendarView: 'month' | 'week' | 'day'` در تایپ‌ها وجود دارد، اما صفحه برنامه‌ریز **فقط نمای روزانه** دارد و نمای هفتگی یا ماهانه ندارد.
  - دکمه اعلان‌های این صفحه فقط `flow_planner_notifications` را تغییر می‌دهد، ولی یادآور سراسری `useTaskReminders` در `AppShell` اصلاً آن را چک نمی‌کند!

### ۴) پروژه‌ها (`/projects` — [`src/pages/ProjectsPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/ProjectsPage.tsx))
- **نمایش‌ها:** ۴ کارت KPI (پروژه‌های فعال، روی روال، نیازمند توجه، زمان ثبت‌شده)، فیلتر وضعیت (`active`, `planning`, `on_hold`, `completed`, `all`)، جستجو، مرتب‌سازی ۶ حالته، سوئیچ نمای شبکه‌ای (Grid) و تابلوی کانبان ۴ ستونه (`ProjectKanban`)، نمایش پیشرفت خودکار و برچسب سلامت (`on_track`, `at_risk`, `off_track`) و اهداف متصل.
- **عملیات‌ها:** ساخت پروژه جدید، تغییر وضعیت با درگ‌اند‌دراپ در کانبان، تکمیل/بازگشایی و حذف امن پروژه (جداسازی کارها با `detach`)، ارجاع به دستیار AI.
- **ناقص:** پروژه در زمان ساخت (`CreateProjectModal`) فیلد Priority و انتخاب Goal متصل ندارد (فقط در صفحه جزئیات قابل ویرایش است).

### ۵) جزئیات پروژه (`/projects/:projectId` — [`src/pages/ProjectDetailPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/ProjectDetailPage.tsx))
- **نمایش‌ها:** هدر با رنگ، وضعیت، اولویت، سررسید، بنر اهداف متصل، ۵ کارت آماری (پیشرفت، کارهای باز، کارهای معوق، تخمین باقی‌مانده، زمان ثبت‌شده + دقت تخمین)، لیست کارهای پروژه با جستجو و فیلتر باز/همه، و پنل مایلستون‌ها (با تاریخ سررسید جلالی اختیاری).
- **عملیات‌ها:** کپی یا دانلود گزارش پروژه به Markdown، ویرایش پروژه، افزودن سریع کار با پروژه پیش‌فرض، مدیریت مایلستون‌ها، حذف/تکمیل کارها.

### ۶) تمرکز (`/focus` — [`src/pages/FocusPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/FocusPage.tsx))
- **نمایش‌ها:** ۴ کارت آماری (تمرکز امروز در برابر هدف، استریک تمرکز، نشست‌های امروز، وقفه‌ها)، تایمر دایره‌ای SVG با ۳ حالت (`Pomodoro`, `Countdown`, `Stopwatch`)، انتخاب کار فعال و مدیریت زیرکارهای آن، تولیدکننده صدای محیطی آفلاین (سفید، باران/صورتی، قهوه‌ای، باینورال ۴۰Hz با کنترل ولوم)، باکس ثبت سریع ایده (`Brain Dump` که مستقیم به Inbox می‌رود)، تاریخچه نشست‌های امروز، دکمه پنجره شناور **Picture-in-Picture**، و **حالت تمام‌صفحه Zen Mode** (شورتکات `F`).
- **عملیات‌ها:** شروع/توقف/ذخیره/رد کردن فاز پومودورو، تکمیل کار فعال از همین صفحه، ذخیره نشست در `focusSessions` و `timeEntries`، فعال‌سازی اعلان دسکتاپ.
- **ناقص/ظاهری:**
  - **مودال بازتاب پس از جلسه (`Post-Session Reflection`):** سه دکمه امتیازدهی («عالی/عمیق»، «متعادل»، «پراکنده») در [`FocusPage.tsx:1095-1130`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/FocusPage.tsx#L1095) **هیچ داده‌ای را در دیتابیس ذخیره نمی‌کنند** و صرفاً یک Toast نمایش داده و مودال را می‌بندند!
  - دکمه «صدای زنگ» (`sound` در `focusStore`) با تنظیم `pomodoro.soundEnabled` در صفحه تنظیمات همگام نیست.

### ۷) عادت‌ها (`/habits` — [`src/pages/HabitsPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/HabitsPage.tsx))
- **نمایش‌ها:** بنر پیشرفت امروز با نوار درصد، فیلتر فعال/بایگانی و وضعیت امروز (`all`, `due`, `done`, `pending`)، جستجو و مرتب‌سازی، کارت هر عادت با آیکون سفارشی، نشان استریک، دکمه یادداشت امروز، دکمه ثبت سریع و جدول تعاملی روزانه با ۳ افق زمانی (تا پایان ماه، ۷ روز پیش‌رو، ۱۴ روز گذشته)، به‌همراه مودال یادداشت روزانه (`HabitNoteModal`) و مودال آمار عمیق و هیت‌مپ ۳۵ روزه (`HabitDetailModal`). جشن کنفتی هنگام تکمیل همه عادت‌های روز یا استریک‌های خاص.
- **عملیات‌ها:** ساخت/ویرایش عادت (روزانه، هفتگی، روزهای مشخص هفته، هدف عددی و واحد)، چرخش شمارنده هر روز با کلیک، ثبت یادداشت با دابل‌کلیک یا راست‌کلیک، تغییر ترتیب بالا/پایین، بایگانی و حذف.
- **ناقص:** در حالت پیش‌فرض سایدبار، این ماژول **خاموش** است. همچنین افق پیش‌فرض «تا پایان ماه» اگر در روزهای ابتدای ماه باشیم تا ۳۰ ستون افقی ایجاد می‌کند که نیازمند اسکرول افقی داخل هر کارت است.

### ۸) اهداف (`/goals` — [`src/pages/GoalsPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/GoalsPage.tsx))
- **نمایش‌ها:** ۴ کارت آمار پرتفوی اهداف، فیلتر وضعیت (`active`, `achieved`, `all`)، جستجو، فیلتر اولویت و سلامت (`on_track`/`off_track`)، مرتب‌سازی، و کارت هر هدف شامل نوار پیشرفت، نوع هدف (`standard`, `financial`, `metric`, `habit`)، باکس پیگیری مالی/عددی با نمایش موجودی و تعداد تراکنش‌ها، آمار مایلستون‌ها/کارها/پروژه‌های متصل، تگ عادت‌ها و پروژه‌های متصل، و لیست مایلستون‌ها با تاریخ جلالی.
- **عملیات‌ها:** ساخت/ویرایش هدف (با بازنویسی پیشرفت دستی)، ثبت واریز/برداشت مالی با تاریخچه تراکنش‌ها (`GoalTransactionModal`, `GoalHistoryModal`)، لینک کردن پروژه‌ها، عادت‌ها و ساخت/اتصال مستقیم کارها (`GoalTasksModal`).
- **ناقص/مشکل منطقی جدی:**
  - نوع هدف **`habit`** در UI قابل انتخاب است و عادت‌ها نیز به هدف متصل می‌شوند (`linkedHabitIds`)، اما در تابع [`goalStats()`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/services/progress.ts#L211-L280)، **عادت‌های متصل اصلاً در محاسبه درصد پیشرفت (`progress`) لحاظ نمی‌شوند!** بنابراین یک هدف از نوع عادت اگر مایلستون/پروژه/کار نداشته باشد، همواره روی **۰٪** می‌ماند.
  - امکان حذف یا ویرایش یک تراکنش مالی اشتباه ثبت‌شده در `GoalHistoryModal` دیده نمی‌شود.

### ۹) آنالیتیکس (`/analytics` — [`src/pages/AnalyticsPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/AnalyticsPage.tsx))
- **نمایش‌ها:** انتخابگر بازه زمانی (`7`, `14`, `30`, `90` روزه) و تاریخ مبنا، فیلتر پروژه و تگ، نشانگر ریتم/فشار کاری (`Healthy`/`Heavy`)، حلقه امتیاز میانگین دوره با مقایسه دوره قبل (`DeltaBadge`) و روند، ۴ کارت KPI با مقایسه دوره قبل، کارت «بینش‌های هوشمند» (بهترین ساعت تمرکز، بهترین روز هفته، خطای تخمین زمان، پایداری)، نمودار خطی امتیاز روزانه، نمودار دایره‌ای زمان بر اساس پروژه، نمودار میله‌ای تمرکز بر اساس ساعت، نمودار میله‌ای روزهای پربازده هفته، خطای تخمین هر پروژه و برچسب‌های برتر.
- **عملیات‌ها:** تغییر بازه و فیلترها، خروجی JSON گزارش آماری.
- **ناقص:** هنگام انتخاب فیلتر «تگ» (`selectedTag !== 'all'`)، در `filteredSnapshot` (خطوط ۱۵۳-۱۶۴)، `timeEntries` و `focusSessions` بر اساس تگ کار فیلتر نمی‌شوند (فقط بر اساس `projectId` فیلتر می‌شوند)، در نتیجه نمودار ساعت تمرکز و زمان کل در فیلتر تگ همچنان کل پروژه/فضای کاری را نشان می‌دهد! در حالت پیش‌فرض سایدبار خاموش است.

### ۱۰) مرورها (`/reviews` — [`src/pages/ReviewsPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/ReviewsPage.tsx))
- **نمایش‌ها:** تب مرور روزانه (`DailyReviewPanel`) و مرور هفتگی (`WeeklyReviewPanel`) با ذخیره خودکار (Debounce 2.5s) و ذخیره در خروج، ناوبری با شورتکات `Alt+Left/Right`، ۴ کارت آمار قابل کلیک (`StatInspectModal`)، دکمه تحلیل فرمول امتیاز (`ScoreBreakdownModal`)، کارت تحلیل روان‌شناختی مقایسه امتیاز خودارزیابی با امتیاز واقعی (`MoodInsightCard`)، چک‌لیست کارها و عادت‌های روز (`TaskBreakdownCard`)، کپی خروجی Markdown، و جدول/لیست «تاریخچه مرورها» (`ReviewHistory`) با جستجو، فیلتر و گروه‌بندی ماهانه جلالی.
- **ناقص/باگ‌های بحرانی:**
  - **باگ رندر و بیلد در `ReviewHistory.tsx`:** یک شرط `return null` قبل از ۴ فراخوانی `useMemo` قرار گرفته (۴ خطای `rules-of-hooks`) که در گذار از «صفر مرور» به «اولین مرور» اپ را کرش می‌دهد؛ به‌علاوه فراخوانی نادرست `formatDayLabel(row.when, { short: true })` در خط ۳۳۱ کل `tsc -b` و `npm run build` را متوقف کرده است.
  - دکمه «تولید تحلیل هوشمند» در مرور هفتگی (`handleGenerateLocalAnalysis` در `WeeklyReviewPanel.tsx:282`) **از هوش مصنوعی واقعی استفاده نمی‌کند** و یک متن قالبی محلی می‌سازد.
  - امتیاز در `weeklyScoreResult` (`WeeklyReviewPanel.tsx:107-167`) وزن‌های هاردکد `25/20/20/15/10/10` و مقدار ساختگی `80` برای کارایی زمان دارد و از وزن‌های تنظیم‌شده کاربر تبعیت نمی‌کند.

### ۱۱) دستاوردها (`/achievements` — [`src/pages/AchievementsPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/AchievementsPage.tsx))
- **نمایش‌ها:** بنر سطح و امتیاز XP (۹ سطح کاربری)، ۵ کارت آماری (کل بازشده، برنز، نقره، طلا، پلاتینوم)، بخش ویژه «نزدیک به تکمیل» (۵۰٪ تا ۹۹٪)، فیلتر وضعیت/دسته‌بندی/جستجو/مرتب‌سازی و گرید ۲۰ کارت دستاورد با تاریخ کسب.
- **عملیات‌ها:** ارزیابی خودکار بر اساس اسنپ‌شات و ثبت دستاوردهای جدید در دیتابیس به‌صورت دسته‌ای با Toast. در حالت پیش‌فرض سایدبار خاموش است.

### ۱۲) دستیار هوشمند (`/assistant` — [`src/pages/AssistantPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/AssistantPage.tsx))
- **نمایش‌ها:** هدر با انتخابگر سریع سرویس و مدل AI، دکمه تاریخچه مکالمات (کشوی جانبی)، گفتگوی جدید، بنر هشدار نبود کلید API یا مدل پولی OpenRouter (خطای ۴۰۲)، صفحه خوش‌آمد با ۴ پرامپت آماده، جریان پیام‌ها شامل کارت‌های تعاملی پرسش چندگزینه‌ای (`QuestionCard`)، کارت پیش‌نمایش درختی ساخت پروژه/کارها با قابلیت ویرایش و تیک زدن موردی (`TreePreviewCard`)، کارت پیش‌نمایش تغییرات/حذف/زمان‌بندی/تراکنش مالی (`DiffPreviewCard`)، منابع وب استخراج‌شده، و نوار ارسال پیام با سوئیچ جستجوی وب.
- **عملیات‌ها:** گفتگو با ۶ نوع ارائه‌دهنده (OpenRouter, Groq, Gemini, Mistral, Cerebras, Custom OpenAI-compatible)، جستجوی واقعی وب (Tavily, Serper, Exa, Jina)، ساخت/ویرایش/حذف گروهی/زمان‌بندی/ثبت تراکنش مالی روی داده‌های واقعی FlowOS با تایید کاربر، حالت ساخت مستقیم کارهای کوچک، تغییر خودکار ارائه‌دهنده هنگام اتمام سهمیه، و **واگردانی گرانولار (Granular Undo)** هر عملیات.
- **ناقص/محدودیت‌ها:**
  - کلید API در `localStorage` به‌صورت متن خام ذخیره می‌شود.
  - پروکسی‌های `/api-proxy/*` فقط در `npm run dev` فعال‌اند؛ در نسخه `vite preview` یا PWA بیلدشده درخواست‌ها مستقیم از مرورگر می‌روند و ممکن است به خطای CORS یا تحریم جغرافیایی بخورند.
  - در چیدمان داخلی `AppShell`، کانتینر چت `h-full` به ارتفاع واقعی محدود نشده و با طولانی شدن گفتگو کل صفحه اسکرول می‌خورد.

### ۱۳) تنظیمات (`/settings` — [`src/pages/SettingsPage.tsx`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/SettingsPage.tsx))
*(توضیح خط‌به‌خط در بخش ۶)*

### کامپوننت‌های سراسری خارج از روت‌ها (`AppShell`)
- **`QuickAddDialog`:** پنجره ثبت سریع کار از همه صفحات (دکمه سایدبار یا کلید `N`) با پشتیبانی از `#tag`، `!1..4`، استخراج خودکار URL از یادداشت، زمان تخمینی، ددلاین جلالی، پیوست فایل، و دکمه ارسال به دستیار.
- **`WorkspaceSwitcher`:** جابه‌جایی بین فضاهای کاری و ساخت فضای کاری جدید.

---

## ۶. صفحه تنظیمات به‌صورت جزئی

صفحه تنظیمات (`src/pages/SettingsPage.tsx` به‌همراه `src/components/assistant/AssistantSettingsCard.tsx`) در حال حاضر **۱۰ کارت اصلی** و حدود **۴۵ کنترل مختلف** دارد که بسیار شلوغ است و بخش‌هایی از آن تکراری، ناهماهنگ یا غیرفعال است.

### جدول بررسی کامل گزینه‌های تنظیمات

| بخش / کارت | گزینه / کنترل | محل ذخیره | محل استفاده واقعی در کد | وضعیت عملکرد |
|---|---|---|---|---|
| **۱. هویت فضای کاری** | نام، توضیحات، دکمه ذخیره | IndexedDB (`workspaces`) | `AppShell` (سایدبار)، `DashboardPage`، نام فایل Export | ✅ کار می‌کند |
| **۲. ماژول‌های ناوبری** | ۱۱ سوییچ ماژول + ۲ پیش‌تنظیم (`متمرکز` / `کامل`) | `localStorage` (`flowos.navigation_modules`) | `AppShell` (`visibleNav` در سایدبار) | ⚠️ نیمه‌کاره: فقط آیتم سایدبار را مخفی می‌کند؛ لینک‌های داخلی (مثل داشبورد به آنالیتیکس/عادت/هدف) و مسیرهای مستقیم همچنان باز می‌شوند |
| **۳. دستیار هوشمند** (`AssistantSettingsCard`) | انتخاب ارائه‌دهنده فعال (۶ مورد)، کلید API، Base URL دلخواه، لیست/نام دستی مدل، دریافت لیست مدل‌ها، تست اتصال، موتور جستجوی وب و کلید، جستجوی پیش‌فرض، حالت ساخت مستقیم، سوئیچ خودکار در سهمیه، دستورالعمل اختصاصی، پاک‌سازی تاریخچه | `localStorage` (`flowos.ai_assistant`) + `db.meta` | `AssistantPage`, `assistantStore`, `aiClient`, `providers`, `webSearch` | ✅ کار می‌کند (محدودیت پروکسی در build نهایی + ذخیره کلید به‌صورت Plaintext) |
| **۴. برنامه‌ریزی** | ساعت شروع کار، ساعت پایان کار | IndexedDB (`workspace.settings.planning.workingHours`) | `services/planner.ts` (زمان‌بندی و تایم‌لاین) | ✅ کار می‌کند |
| | شروع هفته (شنبه/یکشنبه/دوشنبه) | `planning.weekStartsOn` | `ReviewsPage.tsx` (شروع هفته)، `date.ts`/`jalali.ts` (در دسترس) | ⚠️ جزئی: در `ReviewsPage` و `achievements.ts` استفاده می‌شود؛ `PlannerPage` روزانه است و `HabitsPage` از آن استفاده نمی‌کند |
| | روزهای کاری هفته | `planning.workingHours.days` | `services/planner.ts` (`isWorkday` در روزهای کاری) | ✅ کار می‌کند |
| | ظرفیت روزانه، هدف تمرکز روزانه، مدت پیش‌فرض کار | `planning.*` | `planner.ts`, `recommendations.ts`, `DashboardPage`, `FocusPage`, `WeeklyReviewPanel` | ⚠️ جزئی: `defaultTaskDuration` فقط در درگ روی تایم‌لاین `PlannerPage` و `planner.ts` استفاده می‌شود؛ در `QuickAddDialog` یا `TaskInlineAdd` استفاده نمی‌شود |
| **۵. امتیازدهی روزانه** | ۴ پیش‌تنظیم + آکاردئون ۶ اسلایدر وزن مؤلفه‌ها + بازنشانی | `scoring.weights` | `services/scoring.ts` (`computeScore` روی تمام صفحات) | ⚠️ بدون اعتبارسنجی: کاربر می‌تواند جمع وزن‌ها را ۰٪ یا ۶۰۰٪ بگذارد (فقط `scoring.ts` در محاسبه نرمال‌سازی می‌کند؛ `normalizeWeights` در UI صدا زده نمی‌شود؛ `WeeklyReviewPanel` هم وزن‌های تنظیمات را نادیده می‌گیرد) |
| **۶. تایمر تمرکز** | مدت کار، استراحت کوتاه، استراحت بلند، چرخه‌ها، شروع خودکار استراحت، شروع خودکار کار بعد | `pomodoro.*` | `stores/focusStore.ts`, `FocusPage`, `DashboardPage`, `AppShell` | ✅ کار می‌کند |
| | سوییچ «صدای زنگ» (`soundEnabled`) | `pomodoro.soundEnabled` | هیچ‌کجا در تایمر استفاده نمی‌شود! | ❌ **غیرفعال / گسسته:** `focusStore.ts` به جای `settings.pomodoro.soundEnabled` از فیلد مستقل `useFocusStore.sound` استفاده می‌کند |
| **۷. ظاهر و عملکرد** | تم (`system`, `light`, `dark`) + ۷ رنگ Accent | `localStorage` (`momentum.appearance`) | `index.html`, `appearance.ts`, `index.css` | ✅ کار می‌کند |
| | تراکم (`compact`, `comfortable`, `spacious`) | `localStorage` (`data-density` روی `<html>`) | `index.css` فقط متغیرهای `--density-row` و `--density-gap` را تعریف کرده ولی **هیچ کامپوننتی آن را نمی‌خواند!** | ❌ **فقط ظاهری (بی‌اثر):** تغییر تراکم هیچ تغییری در فاصله‌ها یا ارتفاع ردیف‌ها ایجاد نمی‌کند |
| | کاهش انیمیشن‌ها (`reducedMotion`) | `localStorage` (`html.reduce-motion`) | `index.css:179-186` | ✅ کار می‌کند |
| | حالت پرسرعت (`highPerformance`) | `localStorage` (`data-perf="high"`) | `index.css:189-194` (حذف blur و shadow) | ✅ کار می‌کند |
| **۸. زبان** | فارسی / English | `localStorage` (`momentum.language`) | `src/i18n`, `index.html`, `utils/date.ts` | ✅ کار می‌کند |
| **۹. سلامت دیتابیس و بهینه‌سازی** | نمره سلامت، نوار تفکیک فضا، اسکن دوباره، دکمه بهینه‌سازی و Vacuum | محاسبه زنده از کل جداول در `dbMaintenance.ts` | `SettingsPage.tsx` | ✅ کار می‌کند (اما گزینه‌های هرس و بایگانی آن از کارت بعدی خوانده می‌شوند!) |
| **۱۰. عملکرد و نگهداری داده** | نگهداری لاگ فعالیت (۳۰/۹۰/همیشه) + دکمه «پاک‌سازی الان» + سوییچ «بایگانی خودکار کارهای تکمیل‌شده» | **فقط `useState` محلی در `SettingsPage.tsx:336-337`!** | فقط هنگام کلیک دستی روی «بهینه‌سازی دیتابیس» یا «پاک‌سازی الان» | ❌ **ناپایدار و گمراه‌کننده:** با خروج از صفحه به پیش‌فرض (`30` و `true`) برمی‌گردد و هیچ اجرای خودکاری در پس‌زمینه ندارد |
| **۱۱. داده و بکاپ** | ۳ کارت آمار (فضای مصرفی، نسخه اسکیما `v2`، آخرین خروجی)، نقاط بازیابی محلی (ایجاد/مشاهده/بازیابی/حذف)، Export JSON، Import JSON، اتصال پوشه محلی، سوییچ پیوست‌ها و تاریخچه فعالیت | IndexedDB + File System API | `importExport.ts`, `dbMaintenance.ts`, `fileSystem.ts` | ✅ کار می‌کند (`lastExportName` با رفرش صفحه صفر می‌شود) |
| **۱۲. ناحیه خطر** | بازنشانی تنظیمات، بازنشانی دستاوردها، پاک‌سازی محتوا، حذف فضای کاری | IndexedDB | `workspaceRepo.ts`, `reviewRepo.ts` | ✅ کار می‌کند (اما اسنپ‌شات‌ها و مکالمات AI در `db.meta` باقی می‌مانند) |

### تنظیمات رهاشده در کد (موجود در مدل/استور ولی حذف‌شده یا پنهان از UI)
1. **`fontSize` (`12px–24px`)**: در `appearance.ts`، `index.html`، `index.css`، `i18n` و تست‌ها پیاده‌سازی شده، اما **کنترل آن در `SettingsPage.tsx` وجود ندارد**.
2. **`planning.defaultCalendarView`**: در تایپ `PlanningSettings` و `DEFAULT_PLANNING` هست، اما نه در تنظیمات نمایش داده می‌شود و نه در `PlannerPage` کاربردی دارد.
3. **`scoring.thresholds`**: آستانه‌های رتبه‌بندی (`90, 80, 70, 60`) در دیتابیس و `scoring.ts` استفاده می‌شوند ولی قابل ویرایش در تنظیمات نیستند.
4. **`AISettings` قدیمی (`constants.ts:75-118`, `types/index.ts:473-483`)**: شامل `redactContent` و `requireConfirmation` و پریست Anthropic/OpenAI/Ollama/LM Studio؛ کاملاً جایگزین شده با `AssistantSettingsCard` ولی از کد حذف نشده است.

### موارد تکراری و قابل ادغام در تنظیمات
- انتخابگر سرویس و مدل AI هم در هدر `AssistantPage` و هم در کارت تنظیمات دستیار هست (خوب است)، اما دسترسی به تنظیمات دستیار در وسط صفحه شلوغ `SettingsPage` دفن شده؛ بهتر است در قالب تب‌بندی یا مودال مستقیم از `AssistantPage` هم قابل ویرایش باشد.
- کارت **«سلامت دیتابیس و بهینه‌سازی»** و کارت **«عملکرد و نگهداری داده»** و کارت **«داده و بکاپ»** از هم جدا شده‌اند در حالی که تنظیمات کارت دهم عملاً پارامترهای دکمه بهینه‌سازی کارت نهم هستند؛ این سه بخش باید در یک تب **«داده و نگهداری»** ادغام شوند.
- بخش **تایمر تمرکز** (تنظیمات پومودورو) و **زنگ هشدار** در تنظیمات با کنترل صدای تایمر در `FocusPage` تکراری/ناهماهنگ هستند.

---

## ۷. طراحی و ظاهر

### سیستم رنگ، تم، فونت و فاصله‌گذاری
- **پالت و توکن‌ها ([`src/index.css`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/index.css)):** تمامی رنگ‌ها بر پایه CSS Custom Properties در `@theme` (Tailwind v4) تعریف شده‌اند (`--color-background`, `--color-card`, `--color-popover`, `--color-muted`, `--color-border`, `--color-elevated`). حالت تاریک (`.dark`) از پس‌زمینه عمیق `hsl(222 30% 6%)` و کارت `hsl(222 26% 9%)` استفاده می‌کند و حالت روشن پس‌زمینه سفید دارد.
- **رنگ تاکیدی (Accent):** ۷ رنگ قابل انتخاب در زمان اجرا (`indigo`, `violet`, `blue`, `teal`, `emerald`, `amber`, `rose`) از طریق صفت `data-accent` روی `<html>`.
- **تایپوگرافی:** فونت `Vazirmatn` برای زبان فارسی/RTL به‌صورت محلی باندل شده است. کلاس‌های `tabular-nums` برای ثبات ارقام در تایمرها و آمار استفاده شده است.
- **کامپوننت‌های مشترک UI ([`src/components/ui`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/components/ui/index.ts)):** مجموعه کاملی از کامپوننت‌های اتمیک شامل `Button` (۶ واریانت)، `SegmentedControl`، `Card`، `StatTile`، `PageHeader`، `Field`/`Input`/`Textarea`/`Select`/`OptionSelect`/`Slider`/`Toggle`/`Checkbox`، `Badge`/`StatusBadge`/`PriorityBadge`، `Modal`/`ConfirmDialog`، `Drawer`، `Menu`/`Tabs`، `ProgressBar`/`ScoreRing`/`IntensityCell`، `EmptyState`/`LoadingState`/`Skeleton`، `Toaster` و تقویم/ساعت بومی `JalaliDatePicker`، `JalaliDateTimePicker` و `JalaliTimePicker`.
- **پشتیبانی RTL و ریسپانسیو:**
  - چیدمان از کلاس‌های منطقی CSS (`start`/`end`, `ps`/`pe`, `ms`/`me`, `border-e`, `rtl:rotate-180`, `rtl:divide-x-reverse`) استفاده می‌کند تا در فارسی و انگلیسی یک درخت کامپوننت مشترک کار کند.
  - در دسکتاپ (`lg` به بالا) سایدبار ثابت ۲۴۰px (`w-60`) در سمت راست (در RTL) قرار دارد و در موبایل/تبلت به کشوی Slide-over تبدیل می‌شود.
- **انیمیشن‌ها و حالت پرسرعت:** افکت‌های `transition`, `animate-pulse`, `animate-ping`, `animate-bounce` و جشن ذره‌ای Canvas در [`src/utils/confetti.ts`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/utils/confetti.ts). پشتیبانی از `prefers-reduced-motion` و سوییچ دستی `reduce-motion` و `data-perf="high"`.

### ناهماهنگی‌های بصری مشاهده‌شده در کد
1. **ناهماهنگی زبان/متون هاردکد:** در بخش‌هایی از صفحات (مثل «نسبت به دیروز» در `DashboardPage:512`، متن‌های فارسی بدون i18n در `GoalsPage:486,500,510,1686`، `AssistantPage`، `AssistantSettingsCard`، `ReviewHistory:170,174,238`، و پیام‌های `SplashScreen`/`StartupError` در `App.tsx` که فقط انگلیسی هستند) اگر کاربر زبان را به انگلیسی تغییر دهد رابط کاربری دوزبانه/مخلوط می‌شود.
2. **نبود دکمه اسکرول/تعدیل روی موبایل در جدول عادت‌ها:** در `HabitsPage.tsx:656` گرید روزها با `minmax(56px, 64px)` تا ۳۱ ستون در ماه تولید می‌کند که با `overflow-x-auto` نیازمند اسکرول افقی طولانی درون کارت است.
3. **چسبندگی ناهماهنگ `AssistantPage`:** کلاس `h-full` داخل `<div className="p-4 sm:p-6">` در `AppShell` ارتفاع ثابت ندارد و پدینگ `AppShell` دور چت حاشیه اضافه ایجاد می‌کند.
4. **تراکم (Density) بدون اثر بصری:** سوییچ Compact/Comfortable/Spacious در تنظیمات کارایی واقعی ندارد.
5. **نبود استایل یکنواخت Selectها:** برخی صفحات از کامپوننت `OptionSelect` یا `Select` استفاده می‌کنند و برخی (مثل `AnalyticsPage:404`, `HabitsPage:436`, `AssistantSettingsCard:314`) مستقیماً تگ `<select>` خام با کلاس‌های متفاوت دارند.

### وضعیت اسکرین‌شات و توصیف بصری صفحه‌ها
> **یادداشت صادقانه:** به دلیل رعایت کامل اصل فقط‌خواندنی، عدم راه‌اندازی سرور و مرورگر روی داده‌های کاربر و مجاز بودن ایجاد صرفاً همین یک فایل (`PROJECT_OVERVIEW.md`)، اسکرین‌شات تصویری گرفته نشد. توصیف ظاهر زیر مستقیماً بر اساس ساختار JSX و کلاس‌های Tailwind هر صفحه استخراج شده است:

- **قالب کلی (`AppShell`):** سایدبار عمودی باریک در سمت راست (در RTL) شامل انتخابگر فضای کاری در بالا، دکمه پهن Accent «کار جدید [N]»، لیست لینک‌های ماژول‌های فعال و لینک «تنظیمات» در پایین. بخش اصلی محتوا در سمت چپ با عرض حداکثر `1600px` و پس‌زمینه تیره/روشن یکدست.
- **داشبورد:** ردیف ۵تایی کارت‌های آماری (اولی‌ها عددی، پنجمی دارای دایره امتیاز رنگی `ScoreRing`)؛ زیر آن کارت عریض ۳ ستونه «مرور سریع» (عادت‌ها | اهداف | پروژه‌ها)؛ سپس کارت برنامه امروز، شبکه ۲ ستونه پیشنهادها، نوار ۷ روزه تقویمی و کادر یادداشت روزانه.
- **کارها:** نوار جستجوی کشیده در وسط هدر، ۳ کارت رنگی KPI (آبی/کهربایی/قرمز)، نوار ابزار تک‌ردیفه فیلترها، لیست ردیفی کارها با چک‌باکس مخفی‌شونده در هاور و بج‌های رنگی پروژه/اولویت/ددلاین و باز شدن کشوی ویرایش از کنار صفحه.
- **برنامه‌ریز:** نمای ۲ ستونه در دسکتاپ؛ سمت راست (در RTL) تایم‌لاین ساعتی عمودی با خط قرمز زمان زنده و بلوک‌های مستطیلی کارها؛ سمت چپ لیست بک‌لاگ قابل کشیدن با نوار جستجو و چیپ‌های اولویت.
- **پروژه‌ها و جزئیات پروژه:** کارت‌های ۳ ستونه با نوار پیشرفت و بج وضعیت در نمای Grid یا ۴ ستون عمودی رنگی در نمای Kanban؛ صفحه جزئیات با ۵ کارت آماری بالا و چیدمان ۲ ستونه «لیست کارها + ستون مایلستون‌ها».
- **تمرکز:** چیدمان ۲ ستونه؛ در ستون اصلی حلقه تایمر SVG بزرگ با گرادیان آبی/سبز و دکمه‌های کنترل بزرگ، زیر آن پنل صدای محیطی و کادر Brain Dump؛ در ستون کناری انتخاب کار و زیرکارها و لیست نشست‌های امروز.
- **عادت‌ها:** بنر گرادیانی پیشرفت روزانه در بالا، نوار فیلتر/جستجو، و زیر آن کارت‌های تمام‌عرض برای هر عادت با ردیف مربع‌های روزانه تقویم و دکمه ثبت.
- **اهداف:** ۴ کارت آماری پرتفوی و شبکه ۲ ستونه کارت‌های هدف با نوار پیشرفت، باکس تراکنش‌های مالی (در اهداف مالی) و لیست مایلستون‌ها.
- **آنالیتیکس:** نوار فیلتر پروژه/تگ، کارت بزرگ امتیاز میانگین + ۴ کارت آماری دلتادار، کارت ۲ ستونه بینش‌های هوشمند، نمودار خطی عریض امتیاز روزانه و شبکه ۲×۲ نمودارهای توزیع و تگ‌های برتر.
- **مرورها:** تب روزانه/هفتگی در بالا، ۴ کارت آمار قابل کلیک، کارت مقایسه حس و واقعیت، کارت شکست کارها/عادت‌ها، فرم تأملات چندفیلدی با ذخیره خودکار و کارت تاریخچه مرورها در پایین.
- **دستاوردها:** بنر بزرگ سطح و نوار XP، ۵ کارت آماری مدال‌ها، باکس «نزدیک به تکمیل» ۳ ستونه و شبکه ۳ ستونه کارت‌های دستاورد.
- **دستیار هوشمند:** هدر فشرده با منوی سرویس/مدل، فضای چت مرکزی با حباب‌های پیام، کارت‌های درختی/تغییرات با دکمه‌های تایید و واگردانی، و کادر تایپ پیام در پایین.
- **تنظیمات:** ستون عمودی واحد شامل ۱۰ کارت عریض روی هم.

---

## ۸. تجربه‌ی کاربری (UX)

### تعداد کلیک و مراحل جریان‌های اصلی
- **افزودن یک کار ساده:** ۱ کلید میانبر (`N`) یا ۱ کلیک روی «کار جدید» ← تایپ عنوان ← `Enter` (۲ تا ۳ تعامل). در صفحه کارها با `TaskInlineAdd` فقط ۱ کلیک + تایپ + `Enter`.
- **برنامه‌ریزی روز:** ورود به برنامه‌ریز (۱ کلیک) ← کلیک روی «برنامه‌ریزی خودکار» (۱ کلیک) ← بررسی پیش‌نمایش و کلیک «اعمال تغییرات» (۱ کلیک) = **۳ کلیک** (یا ۱ درگ‌اند‌دراپ از بک‌لاگ روی ساعت دلخواه).
- **شروع جلسه تمرکز روی یک کار:** از لیست کارها با هاور روی ردیف و کلیک آیکون Play (۱ کلیک برای هدایت به `/focus?task=...`) + ۱ کلیک روی «شروع» = **۲ کلیک** (یا کلید `Space`).
- **ثبت عادت روزانه:** در داشبورد یا صفحه عادت‌ها = **۱ کلیک**.
- **مرور روزانه:** ورود به مرورها (مستلزم فعال بودن ماژول در تنظیمات!) ← انتخاب امتیاز ۱–۵ و نوشتن متن ← ذخیره خودکار پس از ۲.۵ ثانیه.

### نقاط اصطکاک و شلوغی
1. **مخفی بودن ۵ ماژول کاربردی در شروع کار:** در [`src/stores/navigationModules.ts:25-37`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/stores/navigationModules.ts#L25)، عادت‌ها، اهداف، آنالیتیکس، مرورها و دستاوردها به‌طور پیش‌فرض `false` هستند. کاربر تازه‌کار ممکن است اصلاً متوجه وجود این صفحات نشود مگر از لینک‌های داشبورد یا رفتن به تنظیمات.
2. **شلوغی صفحه تنظیمات:** قرار گرفتن ۱۰ کارت سنگین پشت سر هم در یک صفحه اسکرول طولانی (به‌خصوص کارت بسیار بلند دستیار AI و کارت دیتابیس/نگهداری).
3. **دوگانگی کلید میانبر `N` در صفحه کارها:** هم `AppShell.tsx:114` و هم `TasksPage.tsx:132` به کلید `n` گوش می‌دهند و باعث باز شدن دو مودال هم‌زمان می‌شوند.
4. **گسست اطلاعاتی هنگام کار با تاریخ فارسی:** برخی ورودی‌ها (مثل تاریخچه مرورها یا تنظیمات اسنپ‌شات با `toLocaleString()`) در محیط‌هایی تاریخ میلادی یا اعداد انگلیسی نشان می‌دهند و هماهنگی ۱۰۰٪ با تقویم جلالی ندارند.

### عواملی که باعث کاهش اعتماد کاربر به اپلیکیشن می‌شوند
- **اعلان‌های تکراری یا غیرقابل خاموش کردن:** خاموش کردن اعلان در `PlannerPage` جلوی اعلان‌های پس‌زمینه `useTaskReminders` را نمی‌گیرد و روشن بودن هر دو باعث دوبل شدن صدا و پاپ‌آپ می‌شود.
- **کنترل‌های بدون اثر واقعی:** تغییر «تراکم» در تنظیمات یا زدن دکمه‌های کیفیت جلسه در مودال پایان تایمر تمرکز (`FocusPage`) یا تغییر گزینه‌های نگهداری لاگ‌ها در تنظیمات، عملاً هیچ اثری ذخیره یا اعمال نمی‌کنند.
- **نام‌گذاری گمراه‌کننده در مرور هفتگی:** دکمه تحلیل در مرور هفتگی حس استفاده از AI را می‌دهد در حالی که متن ثابت و الگوریتمی است.
- **خطر از دست رفتن بخش‌هایی از داده در بکاپ:** اگر کاربر از Export JSON استفاده کند و بعد کش مرورگر پاک شود، یادداشت‌های داشبورد، تنظیمات ظاهر/ماژول‌ها و گفت‌وگوهای دستیار دیگر وجود نخواهند داشت.

---

## ۹. مشکلات فنی

### نتایج اجرای ابزارهای ایستا و تست (در تاریخ بررسی)
- **`npx tsc -p tsconfig.app.json --noEmit --incremental false`:** ❌ **خروج با کد ۲ (شکست)**
  - `src/components/reviews/ReviewHistory.tsx(331,61): error TS2554: Expected 1 arguments, but got 2.` (در نتیجه `npm run build` و `npm run verify` نیز در وضعیت فعلی شکست می‌خورند).
- **`npm run lint` (`eslint .`):** ❌ **خروج با کد ۱ (۴ خطا و ۳۰ هشدار)**
  - ۴ خطای `react-hooks/rules-of-hooks` در [`ReviewHistory.tsx:65,107,122,133`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/components/reviews/ReviewHistory.tsx#L62-L133) به دلیل `if (...) return null` قبل از هوک‌های `useMemo`.
  - ۲۵ هشدار `react-hooks/exhaustive-deps` در `DailyReviewPanel`, `TaskEditorModal`, `AchievementsPage`, `AnalyticsPage`, `FocusPage`, `GoalsPage`, `HabitsPage`, `PlannerPage`, `ProjectDetailPage`, `ProjectsPage`, `ReviewsPage`, `TasksPage` (بیشتر به خاطر الگوهای `useLiveQuery(...) ?? []` بدون `useMemo`).
  - ۵ هشدار `react-refresh/only-export-components` در `HabitIcon.tsx`, `QuickAddDialog.tsx`, `Toast.tsx`.
- **`npm run test` (`vitest run`):** ✅ **۱۹ تست در ۵ فایل پاس شد**، اما پوشش تست بسیار محدود است:
  - فایل‌های تست‌شده: `promptTemplates.test.ts` (4)، `actionExecutor.test.ts` (3)، `assistantStore.test.ts` (3)، `appearance.test.ts` (5)، `navigationModules.test.ts` (4).
  - **صفر تست** برای ماژول‌های حیاتی منطق برنامه: `scoring.ts`, `recurrence.ts`, `planner.ts`, `progress.ts`, `streaks.ts`, `analytics.ts`, `importExport.ts`, `dbMaintenance.ts`, `date.ts`, `jalali.ts`, ریپازیتوری‌ها و کامپوننت‌های UI.

### باگ‌ها و ریسک‌های تاییدشده در کد
1. **کرش و خطای کامپایل در `ReviewHistory.tsx:62-133,331`:** باگ قطعی هنگام ثبت اولین مرور + شکست بیلد تایپ‌اسکریپت.
2. **تداخل کلید `n` (`AppShell.tsx:114` و `TasksPage.tsx:132`):** باز شدن هم‌زمان دو دیالوگ `QuickAddDialog` وقتی کاربر در `/tasks` کلید `n` را فشار دهد.
3. **باگ تغییر فضای کاری در یادداشت سریع (`DashboardPage.tsx:105-123`):** `useState` هنگام تغییر `workspace.id` مقدار `localStorage` جدید را بارگذاری نمی‌کند و تغییر متن ممکن است زیر کلید فضای کاری جدید با متن قبلی ذخیره شود.
4. **باگ پیشرفت ۰٪ در اهداف عادتی (`services/progress.ts:211-280`):** `goalStats()` به `linkedHabitIds` اشاره نمی‌کند.
5. **باگ لیسنینگ اسکرول در `VirtualTaskList.tsx:29-50`:** افکت با آرایه وابستگی خالی `[]` اجرا می‌شود؛ وقتی تعداد کارها از زیر ۳۰ به ۳۰+ می‌رسد، `containerRef` قبلاً `null` بوده و اسکرول‌لیسنر و `ResizeObserver` هرگز وصل نمی‌شوند و با باز شدن زیرکارها ارتفاع ثابت `56px` خراب می‌شود.
6. **نادیده‌گرفتن فیلتر تگ روی زمان‌ها در آنالیتیکس (`AnalyticsPage.tsx:153-164`):** هنگام فیلتر تگ، `timeEntries` و `focusSessions` فیلتر نمی‌شوند.
7. **تداخل یادآورها (`useTaskReminders.ts` و `PlannerPage.tsx:248-291`):** دو حلقه مجزای یادآور بدون اشتراک‌گذاری کلید تنظیم اعلان (`flow_planner_notifications`).
8. **جا ماندن داده‌ها در حذف/پاکسازی فضای کاری (`workspaceRepo.ts:77-152`):** رکوردهای `snapshot_*` و `assistant_conv_*` در `db.meta` پس از حذف یا پاک‌سازی فضای کاری باقی می‌مانند.
9. **واگردانی ناقص حذف کار (`TasksPage.tsx:251-276`):** `taskRepo.restore(target)` زیرکارها و پیوست‌های حذف‌شده را برنمی‌گرداند.
10. **عدم رهاسازی پیوست‌های بازشده یا مدیریت فایل روی خطا، و نبود تایپ‌سیفتی کامل روی `JSON.parse`ها:** در `index.html:40`، `useTaskReminders.ts:34`.
11. **کاراکترهای Mojibake در `TasksPage.tsx:38,404,869`:** متون فارسی خراب‌شده در کد کامپوننت.

### کدهای مرده، تکراری یا بلااستفاده
- [`src/database/seed.ts`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/database/seed.ts) (`seedDemoWorkspace`, `seedInto`): هیچ‌جا در برنامه فراخوانی نمی‌شود.
- [`src/config/constants.ts:75-118`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/config/constants.ts#L75) و [`src/types/index.ts:458-483`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/types/index.ts#L458) (`DEFAULT_AI_SETTINGS`, `AI_PROVIDER_PRESETS`, `AISettings`, `AIProviderConfig`): بازمانده معماری قدیمی AI پیش از `AssistantSettings`.
- `planning.defaultCalendarView` در تایپ و ثابت‌ها (بلااستفاده).
- `normalizeWeights` در `scoring.ts:281` (در Settings استفاده نشده).
- `useAppearance.fontSize` (منطق و تست دارد اما UI ندارد) و `data-density` (UI دارد اما در CSS/کامپوننت‌ها مصرف نمی‌شود).
- کدهای ردیابی مستقیم `db` داخل UI به جای Repository در `ProjectDetailPage.tsx:114` و `DailyReviewPanel.tsx:169`.

### عملکرد (Performance)
- `useSnapshot()` کل ۸ جدول فضای کاری را هر بار با کوچک‌ترین تغییر در یکی از جداول دوباره از IndexedDB می‌خواند و در حافظه می‌ریزد. در حجم داده‌های بالا (چند هزار تسک و لاگ)، کل رندر داشبورد، عادت‌ها، اهداف، مرورها و آنالیتیکس مجدد محاسبه می‌شود (هرچند `buildAnalyticsIndex` و `memo` در چند صفحه زحمت کشیده‌اند این بار را کاهش دهند).
- در حالت `SettingsPage` هر بار `diagnoseWorkspace` و `listSnapshots` کل جداول و اسنپ‌شات‌های بزرگ در `db.meta` را می‌خوانند.

---

## ۱۰. قابلیت‌های نیمه‌کاره، شروع‌شده و ایده‌های دیده‌شده در کد

1. **نمای ماهانه و هفتگی برنامه‌ریز (`defaultCalendarView: 'month' | 'week' | 'day'`):** در تایپ‌ها و `utils/date.ts` و `jalali.ts` (`monthGridDays`, `jalaliMonthGridDays`, `weekDays`) توابع کامل تقویم ماهانه و هفتگی وجود دارند، اما در UI هیچ صفحه تقویم ماهانه/هفتگی برای `PlannerPage` ساخته نشده است.
2. **تغییر اندازه فونت (`fontSize`):** تمام زیرساختش در `index.html`، `index.css`، `appearance.ts`، `i18n` و تست‌ها آماده است، ولی کنترلش از `SettingsPage` جا افتاده است.
3. **تراکم رابط کاربری (`density`):** متغیرهای `--density-row` و `--density-gap` در `index.css` تعریف شده‌اند اما در کامپوننت‌های ردیف و کارت به کار گرفته نشده‌اند.
4. **مدت نگهداری لاگ و بایگانی خودکار (`activityRetentionDays`, `autoArchiveCompleted`):** به‌عنوان سیاست خودکار در تنظیمات طراحی شده ولی هنوز فقط state موقت روی دکمه بهینه‌سازی است.
5. **ثبت کیفیت جلسه تمرکز (`FocusPage` Post-Session Reflection):** فرم ۳ گزینه‌ای بعد از پایان جلسه ساخته شده ولی به فیلد یا جدولی در دیتابیس وصل نشده است.
6. **محاسبه پیشرفت عادت‌محور در اهداف (`targetType: 'habit'`):** UI انتخاب و لینک کردن عادت به هدف وجود دارد، اما منطق محاسبه درصد پیشرفت عادت‌ها در `progress.ts` نوشته نشده است.
7. **تحلیل AI واقعی برای مرور هفتگی (`WeeklyReview.aiAnalysis`):** فیلد در دیتابیس و کارت نمایش در `WeeklyReviewPanel` هست، ولی به‌جای فراخوانی `aiClient` از متن قالبی لوکال استفاده می‌کند.
8. **ویرایش آستانه‌های امتیازدهی (`scoring.thresholds`):** در مدل داده هست ولی UI ندارد.
9. **بازگشت دمو دیتای نمونه (`seed.ts`):** زیرساخت کامل تولید ۳۰ روز دیتای تستی با PRNG قطعی آماده است، ولی هیچ دکمه‌ای (مثلاً در حالت خالی داشبورد یا تنظیمات) برای ساخت فضای کاری دمو وجود ندارد.

---

## ۱۱. نحوه اجرا و ساخت

بر اساس [`package.json`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/package.json), [`FlowOS.bat`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/FlowOS.bat) و [`README.md`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/README.md):

- **پیش‌نیاز:** Node.js و npm نصب‌شده، اجرا حتماً با سرور HTTP (باز کردن مستقیم `index.html` روی `file://` به‌دلیل محدودیت ES Modules و IndexedDB کار نمی‌کند و پیام راهنما نمایش می‌دهد).
- **راه‌اندازی سریع روی ویندوز:** دابل‌کلیک روی `FlowOS.bat` در ریشه پروژه (دستور `npm start` را اجرا می‌کند و مرورگر را روی `http://localhost:5173` باز می‌کند).
- **دستورهای دستی در ترمینال:**
  - `npm run dev` — اجرای سرور توسعه Vite روی پورت `5173` (`host: true`, قابل دسترس روی `localhost` و `127.0.0.1`).
  - `npm start` — اجرای سرور توسعه و باز کردن خودکار مرورگر.
  - `npm run typecheck` — بررسی تایپ‌ها با `tsc -b` *(در وضعیت فعلی به‌دلیل خطا در `ReviewHistory.tsx:331` شکست می‌خورد)*.
  - `npm run lint` — بررسی کد با ESLint *(در وضعیت فعلی به‌دلیل ۴ خطای Hooks در `ReviewHistory.tsx` شکست می‌خورد)*.
  - `npm run test` — اجرای تست‌های Vitest *(در حال حاضر ۵ فایل و ۱۹ تست با موفقیت پاس می‌شوند)*.
  - `npm run build` — تایپ‌چک و ساخت نسخه نهایی در `dist/` *(در وضعیت فعلی به دلیل همان خطای `tsc -b` متوقف می‌شود)*.
  - `npm run preview` — پیش‌نمایش نسخه ساخته‌شده روی پورت `4173` *(نکته مهم: پروکسی‌های `/api-proxy/*` در `preview` و نسخه PWA استاتیک فعال نیستند)*.
  - `npm run verify` — اجرای متوالی `lint && test && build`.

---

## ۱۲. پیشنهادها و نقشه راه کوتاه

### ۱۰ بهبود اولویت‌دار (ظاهر، سادگی تنظیمات و قابلیت‌ها)

1. **[P0 — بحرانی / پایداری] رفع فوری خطاهای `ReviewHistory.tsx` و پاس کردن `verify`:** جابه‌جایی `return null` به بعد از `useMemo`ها و اصلاح فراخوانی `formatDayLabel(row.when)` تا بیلد و لینت دوباره سبز شوند.
2. **[P0 — اعتماد به داده] جامع‌سازی بکاپ + پوشاندن شکاف Undo حذف کار:** افزودن تنظیمات ظاهر، زبان، ماژول‌ها و اسکرچ‌پد به Export/Import؛ ذخیره کل تاریخچه زیردخت/پیوست در Undo حذف کار؛ و پاک‌سازی کامل `db.meta` هنگام حذف فضای کاری.
3. **[P1 — رفع باگ‌های ملموس UX] حل تداخل میانبرها و یادآورها:** حذف شنونده تکراری کلید `n` از `TasksPage.tsx` (چون `AppShell` آن را مدیریت می‌کند)، یکپارچه‌سازی `useTaskReminders` با سوییچ اعلان `PlannerPage` تا هشدار دوبل نشود، و ریست خودکار `scratchpad` با تغییر `workspace.id` در `DashboardPage`.
4. **[P1 — بازطراحی تنظیمات] تب‌بندی صفحه تنظیمات و حذف موارد بی‌اثر:** تبدیل `SettingsPage` ۱۰ کارته به ۴ یا ۵ تب تمیز («عمومی و ظاهر»، «برنامه‌ریزی و تمرکز»، «امتیازدهی»، «دستیار هوشمند»، «داده و نگهداری»)، ادغام کارت سلامت/نگهداری/بکاپ، ذخیره واقعی تنظیمات نگهداری در `db.meta`، بازگرداندن کنترل `fontSize`، و متصل کردن `pomodoro.soundEnabled` و متغیرهای `--density-*` (یا حذف دکمه تراکم اگر نیاز نیست).
5. **[P1 — تکمیل قابلیت‌های ناتمام] محاسبه پیشرفت اهداف عادتی + ذخیره بازتاب جلسه تمرکز:** اتصال `linkedHabitIds` در `goalStats()` برای اهداف `targetType === 'habit'` و افزودن فیلد `qualityRating` به `FocusSession` برای ذخیره بازخورد پایان جلسه.
6. **[P1 — تست خودکار منطق هسته] افزودن Unit Test برای موتورهای محاسباتی:** نوشتن تست‌های Vitest برای `scoring.ts`، `recurrence.ts`، `progress.ts`، `planner.ts`، `streaks.ts` و `importExport.ts` تا تغییرات بعدی باعث خطای محاسباتی پنهان نشود.
7. **[P2 — بهینه‌سازی UI و یکدستی بصری] یکدست‌سازی کنترل‌های فرم و اصلاح چیدمان دستیار و لیست مجازی:** جایگزینی `<select>`های پراکنده با کامپوننت مشترک `Select`/`OptionSelect`، اصلاح ارتفاع `AssistantPage` درون `AppShell` برای پین ماندن کادر تایپ، اصلاح `VirtualTaskList` برای تغییرات طول لیست، و پاک‌سازی Mojibake در `TasksPage.tsx`.
8. **[P2 — ساده‌سازی دسترسی ماژول‌ها] بازنگری ماژول‌های مخفی پیش‌فرض و مسیرها:** یا روشن کردن ماژول‌های کلیدی (حداقل عادت‌ها و مرورها) در `DEFAULT_ENABLED_MODULES` یا افزودن راهنمای سریع/گارد واضح، و مدیریت دسترسی مستقیم به روت‌های خاموش.
9. **[P2 — کارایی و پاک‌سازی] حذف کدهای مرده و بهینه‌سازی `useSnapshot`:** حذف `DEFAULT_AI_SETTINGS` قدیمی و تصمیم‌گیری درباره `seed.ts` (یا اتصال دکمه «ساخت فضای کاری نمونه» در صفحه اول برای تست، یا حذف کامل آن) و جلوگیری از بارگذاری دوباره جدول‌های تغییرنایافته هنگام تایپ.
10. **[P3 — قابلیت‌های تکمیلی] نمای هفتگی در برنامه‌ریز و تحلیل AI واقعی در مرور هفتگی:** استفاده از توابع موجود `weekDays` و `aiClient` برای تبدیل بخش‌های نیمه‌کاره به قابلیت‌های کامل، به‌همراه حذف/ویرایش تراکنش‌های مالی در اهداف و پشتیبانی از اعتبارسنجی ۱۰۰٪ در اسلایدرهای وزن امتیاز.

### نقشه راه کوتاه (پیشنهادی)
- **فاز ۱ (تثبیت سریع — ۱ تا ۲ روز):** رفع باگ‌های `ReviewHistory.tsx`، تداخل کلید `n` و یادآورها، اصلاح `scratchpad` داشبورد، `VirtualTaskList` و پاک‌سازی Mojibake؛ سبز کردن کامل `npm run verify`.
- **فاز ۲ (ساده‌سازی تنظیمات و تکمیل جریان‌های ناقص — ۳ تا ۵ روز):** تب‌بندی `SettingsPage`، اتصال/حذف تنظیمات بی‌اثر (`density`, `fontSize`, `soundEnabled`, نگهداری لاگ)، کامل کردن `goalStats` برای عادت‌ها، ذخیره کیفیت جلسه تمرکز و افزودن تنظیمات ظاهر/اسکرچ‌پد به Export.
- **فاز ۳ (پایداری و توسعه — ۱ هفته):** نوشتن تست واحد برای سرویس‌های هسته (`scoring`, `planner`, `recurrence`, `importExport`)، یکپارچه‌سازی کامپوننت‌های UI و تصمیم‌گیری روی قابلیت‌های بعدی (نمای هفتگی برنامه‌ریز، دمو دیتای اختیاری، تحلیل AI هفتگی).

---

## سؤال‌هایی برای تصمیم‌گیری بهتر پیش از شروع تغییرات

1. **وضعیت ماژول‌های پیش‌فرض سایدبار:** آیا عمداً عادت‌ها، اهداف، آنالیتیکس، مرورها و دستاوردها را در شروع کار مخفی کرده‌اید (مثلاً برای سادگی رابط اولیه)، یا ترجیح می‌دهید در نسخه جدید همه یا برخی از آن‌ها از ابتدا نمایش داده شوند؟
2. **حذف یا پیاده‌سازی تنظیمات نیمه‌کاره:** برای گزینه **تراکم (Density)** و **اندازه فونت (Font Size)** و **نگهداری خودکار لاگ/بایگانی** کدام‌یک را ترجیح می‌دهید: واقعاً در تمام صفحات پیاده‌سازی شوند یا برای خلوت شدن تنظیمات حذف شوند؟
3. **هدف منو و نسخه انگلیسی:** آیا پشتیبانی کامل و بی‌نقص از زبان **انگلیسی (LTR)** برایتان مهم است (تا رشته‌های فارسی هاردکدشده در `GoalsPage`, `AssistantPage`, `ReviewHistory` و ... را به i18n ببریم)، یا اپ قرار است اساساً فارسی‌محور بماند؟
4. **محیط اجرای اصلی شما چیست؟** آیا فقط با `FlowOS.bat` / `npm run dev` روی ویندوز کار می‌کنید یا از نسخه بیلدشده/PWA (`npm run preview` یا هاست استاتیک) هم استفاده می‌کنید؟ (این موضوع روی نحوه حل محدودیت CORS/پروکسی دستیار AI در نسخه نهایی اثر می‌گذارد).
5. **داده‌های دمو (`seed.ts`):** آیا می‌خواهید یک دکمه «ایجاد فضای کاری نمونه برای تست» در تنظیمات یا هنگام خالی بودن داشبورد اضافه شود یا `seed.ts` کلاً حذف شود؟
6. **اولویت ظاهری شما چیست؟** در بازطراحی ظاهر، تمرکز بیشتر روی **خلوت‌سازی و نظم تایپوگرافی/کارت‌ها** باشد، یا **افزودن انیمیشن‌ها و ویجت‌های بصری بیشتر** (مثل نمای هفتگی/ماهانه برنامه‌ریز)؟
