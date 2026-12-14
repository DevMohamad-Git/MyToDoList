# طراحی مرکز مدیریت پروژه (Project Hub) در FlowOS

> **وضعیت سند:** طراحی معماری و برنامه اجرایی (بدون تغییر در کد منبع)  
> **مسیر خروجی:** `Docs/PROJECT_HUB_DESIGN.md`  
> **اساس بررسی:** وضعیت واقعی مخزن فعلی، [LOCAL_SERVER_DESIGN.md](file:///c:/Users/silkroadnb/Desktop/MyToDoList/Docs/LOCAL_SERVER_DESIGN.md) و کدهای سرور/کلاینت

---

## ۱. بررسی وضعیت فعلی سیستم (پیش‌نیاز طراحی)

### ۱.۱ وضعیت سرور محلی و دیتابیس SQLite روی درایو D
برخلاف وضعیت اولیه که در [LOCAL_SERVER_DESIGN.md](file:///c:/Users/silkroadnb/Desktop/MyToDoList/Docs/LOCAL_SERVER_DESIGN.md) شرح داده شده بود، **سرور محلی Node.js + `node:sqlite` در کد فعلی پیاده‌سازی و فعال شده است**:
- درایور ذخیره‌سازی در [driver.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/storage/driver.ts) به‌صورت پیش‌فرض روی `'server'` قفل است (حالت `'browser'`/IndexedDB فقط برای تست‌های واحد قدیمی `setStorageDriverForTests('browser')` و ویزارد مهاجرت نگه داشته شده است).
- مسیر پیش‌فرض داده‌ها در [server/config.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/config.mjs) روی `D:\FlowOS-Data` (قابل تنظیم با `FLOWOS_DATA_DIR`) قرار دارد و دیتابیس `flowos.db` در [server/db/database.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/database.mjs) با `PRAGMA journal_mode = WAL`، `PRAGMA synchronous = FULL` و `PRAGMA foreign_keys = ON` باز می‌شود.
- **نکته حیاتی برای مهاجرت اسکیما:** در حال حاضر `openFlowDatabase()` در [server/db/database.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/database.mjs) فقط `db.exec(SCHEMA_SQL)` (شامل `CREATE TABLE IF NOT EXISTS ...`) را اجرا می‌کند و **هنوز مکانیزم `ALTER TABLE` / مهاجرت ستون‌های جدید روی دیتابیس موجود ندارد**. بنابراین افزودن ستون‌های جدید به `projects` یا `attachments` بدون نوشتن تابع `migrateSchema(db)` در `database.mjs` روی فایل `flowos.db` فعلی کاربر اعمال نخواهد شد!
- علاوه بر این، `getDatabaseDiagnostics()` در [database.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/database.mjs) جدول‌های موجود را با `EXPECTED_TABLES` در [schema.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/schema.mjs) چک می‌کند؛ پس هر جدول جدید باید هم در `SCHEMA_SQL` و هم در `EXPECTED_TABLES` ثبت شود.

### ۱.۲ بررسی مدل `Project`، صفحات پروژه، `goalRepo` و منطق مالی اهداف
- **مدل فعلی `Project`** در [src/types/index.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/types/index.ts#L139-L158) و [src/database/factories.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/database/factories.ts#L42-L64):
  شامل `id, workspaceId, name, description, color, icon, status, priority, startDate, deadline, manualProgress, tags, milestones, order, createdAt, updatedAt, completedAt`.
- **`ProjectsPage` و `useProjectsData`:**
  - [ProjectsPage.tsx](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/ProjectsPage.tsx) نمای گرید و کانبان، نوار خلاصه پرتفوی، جستجو، فیلتر وضعیت/سلامت، مرتب‌سازی، `CreateProjectModal` و `DeleteProjectDialog` را دارد.
  - [useProjectsData.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/hooks/useProjectsData.ts) با یک `useReactiveQuery` روی `['project', 'task', 'timeEntry', 'goal']` آمار هر پروژه را از [progress.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/services/progress.ts) (`projectStats`) می‌سازد.
- **`ProjectDetailPage`:**
  - [ProjectDetailPage.tsx](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/ProjectDetailPage.tsx) فعلاً یک صفحه تک‌نما است: هدر، بنر اهداف متصل، ۵ `StatTile`، لیست تسک‌ها (فیلتر باز/همه + جستجو)، کارت مایلستون‌ها، مودال ویرایش، و منوی کپی/دانلود گزارش Markdown از [exportProject.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/utils/exportProject.ts).
- **`goalRepo` و `financialTransactions` در اهداف:**
  - در [src/types/index.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/types/index.ts#L294-L326)، `Goal` فیلد `financialTransactions?: FinancialTransaction[]` (`{ id, type: 'deposit' | 'withdrawal', amount, date, note? }`) دارد که در SQLite به‌صورت ستون JSON نگهداری می‌شود.
  - در [goalRepo.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/storage/goalRepo.ts#L146-L301)، توابع `addTransaction`, `updateFinancialTransaction`, `deleteTransaction` مقدار `currentAmount` را همگام می‌کنند و لاگ فارسی در `activity` ثبت می‌کنند.
  - در [GoalsPage.tsx](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/pages/GoalsPage.tsx#L1671-L1950)، الگوهای آماده و امتحان‌شده‌ای برای UI مالی به تومان وجود دارد:
    1. ورودی عددی تومان با فرمت سه‌رقمی (`toLocaleString`) و `dir="ltr"` + `font-mono tabular-nums`
    2. تابع `parseFinancialAmount` (تبدیل ارقام فارسی/عربی `۰-۹` / `٠-٩` و حذف کاما/فاصله)
    3. دکمه‌های مبلغ سریع (`+۱ میلیون`, `+۵ میلیون`, ...)
    4. `JalaliDatePicker` برای تاریخ‌ها و الگوی مودال/لیست تاریخچه با ویرایش و حذف تأییددار
  - **استراتژی استفاده مجدد:** تابع تبدیل/پارس/فرمت مبلغ تومان (`parseTomanAmount`, `formatToman`) و کامپوننت مشترک `TomanInput` (با دکمه‌های مبلغ سریع اختیاری و نمایش حروفی/تومان) را از منطق `GoalsPage` استخراج و بین `GoalsPage` و تب مالی پروژه مشترک می‌کنیم. خود تراکنش‌های پروژه اما به‌جای آرایه JSON داخل رکورد `Project`، در جدول‌های نرمال‌شده SQLite (`projectInstallments` و `projectExpenses`) ذخیره می‌شوند تا هم کوئری یادآورهای داشبورد سریع باشد و هم با حذف پروژه یا تغییر همزمان تداخل رخ ندهد.

### ۱.۳ وضعیت دقیق سیستم پیوست‌ها (`attachments`)
**پاسخ دقیق به وضعیت فعلی:**
1. **فایل‌ها الان کجا و چطور ذخیره می‌شوند؟**
   - پیوست‌ها **در حال حاضر به سرور محلی روی درایو D منتقل شده‌اند**.
   - باینری فایل‌ها در مسیر `D:\FlowOS-Data\blobs\<workspaceId>\<attachmentId>` توسط [server/storage/blobs.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/storage/blobs.mjs) با الگوی نوشتن اتمیک (`writeFileAtomicSync`) ذخیره می‌شوند.
   - متادیتای فایل‌ها در جدول `attachments` و ایندکس باینری‌ها در جدول `blobs` داخل `D:\FlowOS-Data\flowos.db` قرار دارد (`storage = 'filesystem'`, `blobKey = 'blob-' + id`, `filePath = 'blobs/<workspaceId>/<attachmentId>'`).
   - محدودیت اندازه فعلی: هر فایل حداکثر `64 MB` (`MAX_INLINE_ATTACHMENT_BYTES` در [constants.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/config/constants.ts#L217)).
   - در حالت تست/فالبک قدیمی بدون سرور، [attachmentRepo.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/storage/attachmentRepo.ts) از IndexedDB (`db.blobs`) یا `FileSystemDirectoryHandle` پشتیبانی می‌کند، اما در اجرای عادی برنامه همیشه مسیر سرور روی `D:` فعال است.
2. **آیا الان با `projectId` کار می‌کنند؟**
   - **بله، در لایه دیتابیس، سرور و repo از همان ابتدا با `projectId` طراحی شده و کار می‌کند:**
     - جدول `attachments` در [schema.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/schema.mjs#L132-L148) ستون `projectId TEXT REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED` و ایندکس `idx_attachments_project` دارد.
     - [server/db/store.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/store.mjs#L996-L1107) فیلتر `projectId` در `attachments.list`، ذخیره `projectId` در `createWithBlob` و حذف خودکار فایل‌ها و `blobs` هنگام حذف پروژه در `projects.remove` را دارد.
     - [server/routes/entities.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/routes/entities.mjs#L193-L214) و [src/api/client.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/api/client.ts#L424-L476) و [attachmentRepo.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/storage/attachmentRepo.ts#L84-L90) متدهای `forProject(projectId)`, `add(wsId, { projectId }, file)`, `previewUrl`, `downloadAttachmentBlob`, و `remove(id)` را آماده دارند.
3. **چه‌کاری برای تب فایل‌های پروژه لازم است؟** (چون به سرور منتقل شده، نیازی به انتقال زیرساخت نیست، فقط ۴ تکمیل لازم است):
   - **نبود رابط کاربری در `ProjectDetailPage`:** در حال حاضر هیچ جای `ProjectDetailPage` از `attachmentRepo.forProject` یا آپلود پروژه استفاده نمی‌کند (این بخش فقط در `TaskEditorModal` و لیست کلی `SettingsPage` استفاده شده است).
   - **فیلد `clientVisible` (قابل نمایش برای کارفرما):** نه در تایپ `Attachment`، نه در SQLite `attachments`، و نه در `entities.mjs` روت `PATCH /api/attachments/:id` وجود ندارد (در حال حاضر روی `/api/attachments/:id` فقط `GET` و `DELETE` پیاده‌سازی شده است). باید ستون `clientVisible` (پیش‌فرض `0`)، پشتیبانی در آپلود و `PATCH /api/attachments/:id` و متد `attachmentRepo.update` اضافه شود.
   - **همگام‌سازی Export/Import/Snapshot:** حفظ `clientVisible` در `buildWorkspaceExportBundle` ([backups.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/storage/backups.mjs))، `restoreSnapshotServer` ([maintenance.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/maintenance.mjs))، و `importBundle` ([importExport.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/services/importExport.ts)).
   - **نمایش مجموع حجم پروژه و پاکسازی در حالت تست مرورگر:** افزودن کوئری/محاسبه مجموع حجم فایل‌های پروژه (تفکیک یا تجمیع فایل‌های مستقیم پروژه + تسک‌هایش) و تکمیل پاکسازی فایل‌های `filesystem` در `attachmentRepo.removeForProject` برای حالت تست IndexedDB.

---

## ۲. چیزهایی که عمداً نمی‌سازیم (Scope Boundaries)

برای جلوگیری از پیچیدگی بی‌مورد و حفظ تمرکز محصول، موارد زیر **عمداً در این نسخه ساخته نمی‌شوند**:
1. **ذخیره رمز عبور، توکن، کلید SSH یا اطلاعات حساس ورود سرور** (نه در اسناد پروژه، نه در فیلدهای کارفرما، و نه در جدول جداگانه؛ در UI هشدار صریح نمایش داده می‌شود).
2. **هزینه‌های تکراری (Recurring Expenses) با یادآور خودکار**.
3. **نمودارهای پیچیده مالی یا گانت‌چارت سنگین** (نمایش مالی با `StatTile`، `ProgressBar` و لیست‌های تمیز انجام می‌شود).
4. **وضعیت تسک «منتظر دیگران» (`waiting_on`)** در مدل `TaskStatus` فعلاً اضافه نمی‌شود.

---

## ۳. تغییرات مدل داده و مهاجرت امن SQLite

### ۳.۱ تغییرات تایپ‌های TypeScript ([src/types/index.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/types/index.ts))

```ts
export const PROJECT_TYPES = ['university', 'personal', 'client'] as const
export type ProjectType = (typeof PROJECT_TYPES)[number]

export const INSTALLMENT_STATUSES = ['pending', 'received'] as const
export type InstallmentStatus = (typeof INSTALLMENT_STATUSES)[number]

export const EXPENSE_CATEGORIES = [
  'server_domain',
  'software_license',
  'outsourcing',
  'hardware_tools',
  'commute_misc',
] as const
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]

export const PROJECT_LINK_ICONS = [
  'github',
  'figma',
  'server',
  'telegram',
  'docs',
  'drive',
  'globe',
  'other',
] as const
export type ProjectLinkIcon = (typeof PROJECT_LINK_ICONS)[number]

export const PROJECT_NOTE_TYPES = ['normal', 'decision'] as const
export type ProjectNoteType = (typeof PROJECT_NOTE_TYPES)[number]
```

#### فیلدهای جدید روی `Project`:
```ts
export interface Project {
  // ... فیلدهای فعلی بدون تغییر ...
  projectType: ProjectType         // پیش‌فرض برای پروژه‌های قدیمی: 'personal'
  hasFinance: boolean              // پیش‌فرض برای client: true، برای بقیه: false
  contractAmount: number | null    // مبلغ کل قرارداد به تومان (عدد صحیح >= 0) یا null
  clientName: string               // نام کارفرما (پیش‌فرض '')
  clientContact: string            // راه تماس کارفرما (پیش‌فرض '')
}
```

#### فیلد جدید روی `Attachment`:
```ts
export interface Attachment {
  // ... فیلدهای فعلی ...
  /** Whether this file is included in client-facing reports. Default: false. */
  clientVisible?: boolean
}
```

#### موجودیت‌های جدید پروژه (جدا از ردیف `Project`):
```ts
export interface ProjectInstallment {
  id: ID
  workspaceId: ID
  projectId: ID
  title: string
  /** Integer amount in Toman (>= 0). */
  amount: number
  /** Due date as ISO-8601 string or null (displayed/picked in Jalali). */
  dueDate: ISODateTime | null
  status: InstallmentStatus
  /** Actual receipt date as ISO-8601 string (set when status === 'received'). */
  receivedAt: ISODateTime | null
  /** Optional reference to a Milestone.id inside project.milestones. */
  milestoneId: ID | null
  note: string
  order: number
  createdAt: ISODateTime
  updatedAt: ISODateTime
}

export interface ProjectExpense {
  id: ID
  workspaceId: ID
  projectId: ID
  /** Integer amount in Toman (>= 0). */
  amount: number
  /** Expense date as ISO-8601 string (displayed/picked in Jalali). */
  date: ISODateTime
  description: string
  category: ExpenseCategory
  createdAt: ISODateTime
  updatedAt: ISODateTime
}

export interface ProjectLink {
  id: ID
  workspaceId: ID
  projectId: ID
  title: string
  url: string
  icon: ProjectLinkIcon
  order: number
  createdAt: ISODateTime
  updatedAt: ISODateTime
}

export interface ProjectNote {
  id: ID
  workspaceId: ID
  projectId: ID
  title: string
  content: string
  noteType: ProjectNoteType
  /** Date of note / decision / agreement as ISO-8601 string. */
  noteDate: ISODateTime
  pinned: boolean
  createdAt: ISODateTime
  updatedAt: ISODateTime
}
```

#### اضافات `ActivityType` و `EntityKind`:
- در `ACTIVITY_TYPES`: افزودن `'installment_added' | 'installment_received' | 'expense_added' | 'project_note_added' | 'project_link_added'` (یا استفاده کنترل‌شده از رویدادهای جدید برای نمایش دقیق در «آخرین فعالیت» تب نمای کلی).
- در `EntityKind`: اگر لاگ‌های مالی/اسناد با `entityKind: 'project'` و `entityId: project.id` (با جزئیات در `meta`) ثبت شوند، فیلتر `activityRepo.forEntity(workspaceId, project.id)` **خودکار** همه فعالیت‌های مالی، یادداشت، لینک، مایلستون و فایل پروژه را یکجا برمی‌گرداند! *(برای تسک‌های پروژه هم با ترکیب لاگ‌های `project.id` و `taskIds` پروژه در تب نمای کلی تاریخچه کامل نمایش داده می‌شود.)*

---

### ۳.۲ چرا جدول‌های مستقل SQLite به‌جای ستون JSON روی `projects`؟
| معیار | ستون JSON روی `projects` | ۴ جدول مستقل با FK `ON DELETE CASCADE` |
| :--- | :--- | :--- |
| **کوئری داشبورد برای قسط‌ها** | باید کل ردیف‌های `projects` و تمام یادداشت‌ها خوانده و Parse شود | کوئری مستقیم ایندکس‌دار `WHERE workspaceId = ? AND status = 'pending'` |
| **ایمنی همزمانی ویرایش** | ویرایش یک قسط کل آبجکت پروژه را بازنویسی می‌کند | ویرایش اتمیک فقط همان یک ردیف قسط/هزینه/یادداشت |
| **حجم رکورد پروژه** | با طولانی شدن یادداشت‌های Markdown، هر بار دریافت لیست پروژه‌ها کند می‌شود | `projects` سبک می‌ماند و یادداشت‌ها فقط در تب «اسناد و لینک‌ها» یا «گزارش» لود می‌شوند |
| **حذف پروژه** | نیاز به پاکسازی ندارد اما منطق تکراری می‌شود | `ON DELETE CASCADE` سمت SQLite + یکپارچه در تراکنش `projects.remove` |

---

### ۳.۳ تغییرات اسکیمای SQLite ([server/db/schema.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/schema.mjs))

#### ۱) ستون‌های اضافه‌شده به جدول‌های موجود:
- روی `projects`:
  - `projectType TEXT NOT NULL DEFAULT 'personal'`
  - `hasFinance INTEGER NOT NULL DEFAULT 0`
  - `contractAmount INTEGER`
  - `clientName TEXT NOT NULL DEFAULT ''`
  - `clientContact TEXT NOT NULL DEFAULT ''`
- روی `attachments`:
  - `clientVisible INTEGER NOT NULL DEFAULT 0`

#### ۲) ۴ جدول جدید در `SCHEMA_SQL` و `EXPECTED_TABLES`:
```sql
CREATE TABLE IF NOT EXISTS projectInstallments (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  title TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  dueDate TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  receivedAt TEXT,
  milestoneId TEXT,
  note TEXT NOT NULL DEFAULT '',
  "order" INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_inst_workspace ON projectInstallments(workspaceId);
CREATE INDEX IF NOT EXISTS idx_proj_inst_project ON projectInstallments(projectId);
CREATE INDEX IF NOT EXISTS idx_proj_inst_ws_status_due ON projectInstallments(workspaceId, status, dueDate);

CREATE TABLE IF NOT EXISTS projectExpenses (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  amount INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'commute_misc',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_exp_workspace ON projectExpenses(workspaceId);
CREATE INDEX IF NOT EXISTS idx_proj_exp_project ON projectExpenses(projectId);
CREATE INDEX IF NOT EXISTS idx_proj_exp_proj_date ON projectExpenses(projectId, date);

CREATE TABLE IF NOT EXISTS projectLinks (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'globe',
  "order" INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_links_workspace ON projectLinks(workspaceId);
CREATE INDEX IF NOT EXISTS idx_proj_links_project ON projectLinks(projectId);

CREATE TABLE IF NOT EXISTS projectNotes (
  id TEXT PRIMARY KEY,
  workspaceId TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  noteType TEXT NOT NULL DEFAULT 'normal',
  noteDate TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_notes_workspace ON projectNotes(workspaceId);
CREATE INDEX IF NOT EXISTS idx_proj_notes_project ON projectNotes(projectId);
CREATE INDEX IF NOT EXISTS idx_proj_notes_proj_type ON projectNotes(projectId, noteType);
```

### ۳.۴ استراتژی مهاجرت امن بدون از دست رفتن داده فعلی (`D:\FlowOS-Data\flowos.db`)
1. **مهاجرت خودکار ایدمپوتنت (Idempotent) هنگام راه‌اندازی سرور** در [server/db/database.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/database.mjs):
   - پیش از اجرای `CREATE INDEX`های جدید و `migrateSchema(db)`، اگر دیتابیس از قبل وجود داشته باشد:
     - بررسی ستون‌های موجود با `PRAGMA table_info(projects)` و `PRAGMA table_info(attachments)`.
     - اجرای `ALTER TABLE` فقط برای ستون‌های غایب در یک تراکنش `BEGIN IMMEDIATE`:
       - `ALTER TABLE projects ADD COLUMN projectType TEXT NOT NULL DEFAULT 'personal'`
       - `ALTER TABLE projects ADD COLUMN hasFinance INTEGER NOT NULL DEFAULT 0`
       - `ALTER TABLE projects ADD COLUMN contractAmount INTEGER`
       - `ALTER TABLE projects ADD COLUMN clientName TEXT NOT NULL DEFAULT ''`
       - `ALTER TABLE projects ADD COLUMN clientContact TEXT NOT NULL DEFAULT ''`
       - `ALTER TABLE attachments ADD COLUMN clientVisible INTEGER NOT NULL DEFAULT 0`
     - سپس اجرای `SCHEMA_SQL` برای ساخت ۴ جدول جدید و ایندکس‌ها.
   - **بکاپ پیش از مهاجرت اسکیما:** اگر نیاز به `ALTER TABLE` تشخیص داده شود، قبل از تغییر ساختار `flowos.db` یک کپی گرم با `sqliteBackup(db, ...)` در `backups/pre-hub-migration-YYYY-MM-DD.db` گرفته شود تا در بدترین حالت هم بازگشت ۱۰۰٪ ممکن باشد.
2. **پیش‌فرض پروژه‌های موجود:**
   - تمام پروژه‌های قبلی به‌صورت خودکار `projectType = 'personal'` و `hasFinance = false` می‌گیرند تا هیچ پروژه قدیمی بدون اطلاع کاربر وارد حالت کارفرمایی/مالی نشود و صفحه پروژه‌ها و داشبورد دقیقاً مثل قبل بالا بیایند.
   - کاربر هر زمان از «ویرایش پروژه» می‌تواند نوع را به `client` یا `university` تغییر دهد و `hasFinance` را روشن کند.
3. **پشتیبانی در تست‌های Dexie (`src/database/db.ts`):**
   - در [db.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/database/db.ts)، نسخه `this.version(3).stores(...)` به‌صورت افزایشی برای تست‌های واحد (`fake-indexeddb`) اضافه می‌شود و `projectType`, `hasFinance` در `createProject` ([factories.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/database/factories.ts)) مقداردهی پیش‌فرض می‌گیرند:
     - اگر `input.projectType === 'client'` و `input.hasFinance === undefined` ← `hasFinance = true`؛ در غیر این صورت `hasFinance = input.hasFinance ?? false`.

---

## ۴. معماری جزئیات هر تب و منطق محاسباتی

### ۴.۱ نوع پروژه و سوییچ مالی (`projectType` & `hasFinance`)
- **انواع پروژه:**
  - `university` (دانشگاهی) — آیکون `GraduationCap`، برچسب آرام آبی/بنفش
  - `personal` (شخصی) — آیکون `User`، برچسب خنثی
  - `client` (کارفرمایی) — آیکون `Briefcase`، برچسب سبز/کهربایی
- **منطق پیش‌فرض `hasFinance` در فرم ساخت و ویرایش:**
  - در `CreateProjectModal`: انتخاب نوع پروژه بلافاصله `hasFinance` را روی مقدار پیش‌فرض همان نوع می‌گذارد (`client` ← روشن، `university`/`personal` ← خاموش)، مگر اینکه کاربر دستی تاگل `hasFinance` را تغییر داده باشد (با یک فلگ محلی `financeManuallyToggled`).
  - در `EditProjectModal`: تغییر نوع پروژه به `client` یک پیشنهاد/تاگل در دسترس دارد اما مقدار فعلی `hasFinance` کاربر را ناگهانی بازنویسی نمی‌کند تا داده مالی پنهان نشود. اگر `hasFinance` خاموش شود و پروژه داده مالی ثبت‌شده داشته باشد، داده‌ها پاک نمی‌شوند و فقط تب مالی مخفی می‌شود (در مودال پیام کوتاه راهنما نمایش داده می‌شود).
- **در `ProjectsPage` و `ProjectCard`:**
  - نمایش بج نوع پروژه روی کارت و در هدر `ProjectDetailPage`.
  - در `ProjectsPage` یک فیلتر اختیاری «نوع پروژه» (همه / کارفرمایی / دانشگاهی / شخصی) کنار فیلتر وضعیت اضافه می‌شود.

### ۴.۲ ساختار تب‌بندی `ProjectDetailPage`
استفاده از کامپوننت موجود [`Tabs`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/components/ui/Menu.tsx#L98-L140) همراه با همگام‌سازی پارامتر جستجوی URL (`?tab=overview|tasks|finance|docs|files|report`) تا لینک‌های مستقیم از داشبورد (مثل قسط نزدیک) دقیقاً تب هدف را باز کنند:
1. **`overview` (نمای کلی)** — پیش‌فرض
2. **`tasks` (تسک‌ها)** — تسک‌ها + مایلستون‌ها (کل بدنه فعلی لیست تسک و کارت مایلستون به این تب منتقل می‌شود)
3. **`finance` (مالی)** — **فقط زمانی رندر می‌شود که `project.hasFinance === true`** (اگر URL روی `finance` باشد و سوییچ خاموش باشد، خودکار به `overview` برگردد)
4. **`docs` (اسناد و لینک‌ها)**
5. **`files` (فایل‌ها)** — با نمایش شمارنده تعداد فایل‌ها روی تب (`count`)
6. **`report` (گزارش)**

### ۴.۳ تب مالی (تمام مبالغ به تومان — عدد صحیح)
- **قانون نوع داده:** تمام ورودی‌های مبلغ از طریق `parseTomanAmount` (مبتنی بر `parseFinancialAmount` در `GoalsPage.tsx`) ارقام فارسی/عربی را به انگلیسی تبدیل کرده، جداکننده هزارگان را حذف و با `Math.round` به عدد صحیح نامنفی (`>= 0`) تبدیل می‌کنند. در سرور نیز با `Number.isSafeInteger` و `>= 0` اعتبارسنجی می‌شود.
- **بخش‌های تب مالی:**
  1. **کارت مبلغ کل قرارداد (`contractAmount`):**
     - نمایش مبلغ کل قرارداد با دکمه «تنظیم / ویرایش مبلغ قرارداد» (با `TomanInput` مشترک و دکمه‌های سریع مثل `+۵ میلیون`, `+۱۰ میلیون`, ...).
  2. **نوار خلاصه مالی (۵ `StatTile` در یک گرید ریسپانسیو):**
     - **کل قرارداد:** `contractAmount` (یا `—` اگر تنظیم نشده)
     - **دریافت‌شده:** مجموع `amount` قسط‌هایی که `status === 'received'`
     - **باقی‌مانده:** `contractAmount != null ? Math.max(0, contractAmount - receivedAmount) : 0` *(اگر `receivedAmount > contractAmount` باشد، با نشانگر مازاد دریافتی نمایش داده می‌شود)*
     - **هزینه‌ها:** مجموع `amount` تمام رکوردهای `projectExpenses`
     - **سود خالص:** `receivedAmount - totalExpenses` (با رنگ سبز برای مثبت و قرمز/رز برای منفی؛ و در زیرنویس در صورت وجود قرارداد: سود پیش‌بینی‌شده `contractAmount - totalExpenses`)
     - *(در مرحله ۶)* کارت/متریک **نرخ ساعتی واقعی** نیز در خلاصه مالی و نمای کلی اضافه می‌شود.
  3. **جدول/لیست قسط‌ها (`projectInstallments`):**
     - فرم افزودن/ویرایش قسط (مودال یا فرم بازشونده):
       - عنوان قسط (مثلاً «پیش‌پرداخت»، «تحویل فاز اول»)
       - مبلغ (تومان، عدد صحیح)
       - تاریخ سررسید با [`JalaliDatePicker`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/components/ui/JalaliDatePicker.tsx) (ذخیره استاندارد ISO در DB و نمایش جلالی با `formatDate`)
       - وضعیت: `pending` (در انتظار) / `received` (دریافت‌شده)
       - تاریخ دریافت (`receivedAt` با `JalaliDatePicker` — هنگام تغییر وضعیت به `received` به‌صورت خودکار تاریخ امروز تنظیم می‌شود و قابل ویرایش است)
       - اتصال اختیاری به یک Milestone از `project.milestones` (در صورت انتخاب، کنار قسط چیپ مایلستون با وضعیت تکمیل مایلستون نمایش داده می‌شود)
     - دکمه سریع یک‌کلیکی روی هر ردیف قسط: «ثبت دریافت» / «بازگشت به در انتظار»
     - نمایش بج وضعیت تاخیر (اگر `status === 'pending'` و `dueDate < today`)
  4. **جدول/لیست هزینه‌ها (`projectExpenses`):**
     - فرم افزودن/ویرایش: مبلغ (تومان)، تاریخ (`JalaliDatePicker`)، توضیح، دسته (`سرور و دامنه`، `نرم‌افزار و لایسنس`، `برون‌سپاری`، `تجهیزات`، `رفت‌وآمد و متفرقه`).
     - حذف قسط یا هزینه فقط با `ConfirmDialog`.

#### یادآور قسط‌ها روی داشبورد (`DashboardPage`)
- یک سرویس خالص محاسباتی در `src/services/projectFinance.ts`:
  - `summarizeWorkspaceInstallments(projects, installments, now)`:
    - فقط پروژه‌هایی با `hasFinance === true` و `status !== 'archived' && status !== 'cancelled'` را بررسی می‌کند.
    - قسط‌های `pending` دارای `dueDate` را به دو دسته تقسیم می‌کند:
      1. **عقب‌افتاده (`overdue`)**: `differenceInCalendarDays(dueDate, now) < 0`
      2. **نزدیک (`upcoming`)**: `0 <= diffDays <= 14` (پنجره ۱۴ روزه، مرتب‌شده بر اساس نزدیک‌ترین سررسید؛ متن: «قسط بعدی پروژه X — Y روز دیگر» یا «امروز» / «فردا»).
- **محل نمایش در داشبورد:**
  1. یک کارت فشرده «وضعیت اقساط پروژه‌ها» در `DashboardPage` (فقط زمانی نمایش داده می‌شود که حداقل یک قسط معوق یا نزدیک وجود داشته باشد تا داشبورد برای پروژه‌های شخصی/دانشگاهی شلوغ نشود) با لینک مستقیم هر آیتم به `/projects/<projectId>?tab=finance`.
  2. همچنین تولید آیتم متناظر در [`buildRecommendations`](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/services/recommendations.ts) (با شدت `critical`/`warning` برای معوق و `info` برای نزدیک) تا در پیشنهادهای هوشمند و کانتکست دستیار هم دیده شود.

#### نرخ ساعتی واقعی (مرحله آخر)
- در FlowOS، [focusRepo.save](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/storage/timeRepo.ts#L195-L272) علاوه بر ثبت `FocusSession`، به‌صورت خودکار یک رکورد `TimeEntry` هم می‌سازد. بنابراین منبع واحد و بدون شمارش تکراری زمان کارکرد پروژه، جمع `timeEntries` با `projectId === project.id` است (همان عددی که `timeRepo.totalForProject` برمی‌گرداند).
- **فرمول‌ها** (در `projectFinance.ts`):
  - `actualHours = actualMinutes / 60`
  - اگر `actualMinutes >= 15` (برای جلوگیری از اعداد نجومی در ثانیه‌های اول):
    - `grossHourlyRate = Math.round(receivedAmount / actualHours)` (درآمد دریافتی تقسیم بر ساعت ثبت‌شده)
    - `netHourlyRate = Math.round((receivedAmount - totalExpenses) / actualHours)` (سود خالص تقسیم بر ساعت ثبت‌شده)
  - اگر `actualMinutes > 0 && actualMinutes < 15`: نمایش پیام کوتاه «زمان ثبت‌شده برای محاسبه نرخ ساعتی هنوز خیلی کم است (کمتر از ۱۵ دقیقه)».
  - اگر `actualMinutes === 0`: نمایش `—` همراه با راهنمای کوتاه «برای محاسبه، زمان تمرکز روی تسک‌های پروژه ثبت کنید».

### ۴.۴ تب اسناد و لینک‌ها
1. **هشدار امنیتی ثابت در بالای تب:**
   - بنر/باکس هشدار با رنگ ملایم کهربایی:  
     «توجه: از ذخیره رمز عبور، کلیدهای API، توکن دسترسی یا اطلاعات ورود سرور در یادداشت‌ها و اطلاعات کارفرما خودداری کنید.»
2. **نوار لینک‌های پین‌شده (`projectLinks`):**
   - نمایش به‌صورت چیپ/کارت‌های سریع قابل کلیک (با آیکون متناسب از `@phosphor-icons/react`: گیت‌هاب، فیگما، سرور، تلگرام، داکیومنت، درایو، وب).
   - اعتبارسنجی امن URL پیش از ذخیره و رندر: پذیرش فقط `http://` یا `https://` (تکمیل خودکار `https://` در صورت نبود پروتکل و رد کردن `javascript:`/`data:`).
   - امکان افزودن، ویرایش، مرتب‌سازی/حذف با تأیید.
3. **اطلاعات کارفرما (`clientName`, `clientContact`):**
   - کارت جمع‌وجور در بالای تب (در پروژه‌های `client` به‌صورت برجسته و در دو نوع دیگر به‌صورت اختیاری/جمع‌شونده) شامل نام کارفرما و راه تماس (تلفن / تلگرام / ایمیل) با دکمه کپی سریع.
4. **یادداشت‌های Markdown پروژه (`projectNotes`):**
   - لیست سایدبار/کارت‌های یادداشت در کنار ویرایشگر/پیش‌نمایش:
     - عنوان یادداشت
     - نوع یادداشت: `عادی (normal)` / `تصمیم و توافق (decision)`
     - تاریخ یادداشت/توافق (`JalaliDatePicker`)
     - پین کردن یادداشت مهم در بالای لیست + فیلتر نوع («همه» / «فقط تصمیم‌ها و توافق‌ها»)
     - سوئیچ حالت «ویرایش / پیش‌نمایش» با یک کامپوننت سبک رندر Markdown بدون وابستگی جدید (`MarkdownPreview` با پشتیبانی تیتر، لیست، بولت، کد خطی، لینک امن `https`، بولد و نقل‌قول — بدون `dangerouslySetInnerHTML`).

### ۴.۵ تب فایل‌ها
- **اتصال مستقیم به زیرساخت `attachments` روی درایو `D:` (`D:\FlowOS-Data\blobs\<workspaceId>\<attachmentId>`):**
  - هدر تب: نمایش تعداد فایل‌ها، **مجموع حجم فایل‌های این پروژه** (`formatBytes`)، و اشاره شفاف به محل ذخیره امن روی درایو `D:` (بدون اشغال درایو `C:`) و دکمه آپلود (پشتیبانی انتخاب چند فایل + Drag & Drop).
  - ردیف هر فایل: آیکون نوع فایل (با `attachmentKind` موجود در [attachmentRepo.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/storage/attachmentRepo.ts#L395-L407))، نام فایل، حجم، تاریخ آپلود، **تاگل «قابل نمایش برای کارفرما» (`clientVisible`، پیش‌فرض خاموش)**، دکمه‌های پیش‌نمایش (`previewUrl` در تب جدید یا مودال پیش‌نمایش تصویر/PDF)، دانلود (`downloadAttachmentBlob`)، و حذف.
  - **سیاست حذف امن از داخل اپ:** دکمه حذف با `ConfirmDialog` عمل می‌کند (صریحاً به کاربر یادآوری می‌شود فایل از روی دیسک و دیتابیس پاک می‌شود و نباید فایل‌ها را دستی از پوشه `blobs/` حذف کرد تا ناسازگاری پیش نیاید).
  - **بخش اختیاری زیرین (فقط خواندنی):** نمایش جمع حجم و فهرست پیوست‌های متصل به تسک‌های همین پروژه (`a.taskId && projectTaskIds.has(a.taskId)`) به‌تفکیک از پیوست‌های مستقیم پروژه (`a.projectId === project.id`) تا کاربر تصویر کامل فضای مصرفی پروژه روی دیسک را ببیند.
  - **محدودیت حجم:** تبعیت از `MAX_INLINE_ATTACHMENT_BYTES` (`64 MB` برای هر فایل)؛ نمایش پیام خطای فارسی در صورت عبور از سقف.

### ۴.۶ تب گزارش
- **نوع گزارش (SegmentedControl):**
  1. **گزارش کارفرما (`client`)**
  2. **گزارش شخصی (`personal`)**
- **موتور محاسبه و قالب قطعی (`src/services/projectReport.ts`):**
  - **تمام اعداد ۱۰۰٪ با کد محاسبه می‌شوند** (هرگز از LLM برای محاسبه، جمع‌زدن یا تخمین عدد استفاده نمی‌شود).
  - **گزارش کارفرما شامل:**
    - نام پروژه، وضعیت، درصد پیشرفت (`stats.progress`)، سررسید پروژه
    - خلاصه مالی قرارداد (فقط اگر `hasFinance === true` باشد): مبلغ کل قرارداد، جمع دریافتی، باقی‌مانده *(و در صورت وجود لیست اقساط دریافتی/پیش‌رو، بدون هیچ هزینه‌ای)*
    - مایلستون‌ها (تکمیل‌شده و پیش‌رو)
    - کارهای انجام‌شده در دوره / کل کارهای تکمیل‌شده + مراحل بعدی (مایلستون‌های باز یا تسک‌های در حال انجام/برنامه‌ریزی‌شده، با تیک انتخاب/فیلتر اینکه آیا جزئیات تسک‌ها بیاید یا فقط خلاصه)
    - فقط فایل‌هایی که `clientVisible === true` دارند (نام و حجم/تاریخ فایل به‌عنوان پیوست‌های قابل ارائه)
    - **ممنوعیت قطعی در گزارش کارفرما:** هزینه‌ها (`expenses`)، سود (`profit`)، نرخ ساعتی (`hourlyRate`)، یادداشت‌های داخلی (`normal` و حتی با انتخاب کاربر فقط تصمیم‌ها/توافق‌های رسمی یا بدون یادداشت)، و فایل‌های `clientVisible === false` **هرگز وارد قالب و پرامپت گزارش کارفرما نمی‌شوند**.
  - **گزارش شخصی شامل:**
    - همه موارد بالا به‌علاوه: شاخص سلامت پروژه (`health`)، تمام کارهای باز/معوق/مسدود، کل هزینه‌ها (به تفکیک دسته)، سود خالص، مقایسه زمان برآوردشده در برابر زمان واقعی (`estimatedMinutes` vs `actualMinutes` و `estimateAccuracy`)، نرخ ساعتی واقعی (در مرحله ۶)، تمام یادداشت‌ها و تصمیم‌ها، و فهرست کامل فایل‌ها.
- **پیش‌نمایش و ویرایش قبل از ارسال:**
  - متن Markdown تولیدشده از روی قالب بلافاصله در یک `<Textarea>` قابل ویرایش (و سوئیچ پیش‌نمایش رندرشده) قرار می‌گیرد.
  - دکمه «بازتولید از قالب» برای برگرداندن متن قطعی در هر لحظه.
- **دکمه اختیاری «با AI روان‌ترش کن»:**
  - ساختار مشابه [weeklyReviewAnalysis.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/services/ai/weeklyReviewAnalysis.ts): فراخوانی `requestProviderCompletion` از طریق `/api-proxy/*` با کلید سرور (`secrets.json`).
  - **گارد عددی ضدتغییر:**
    - پیش از ارسال به AI، تمام اعداد موجود در متن گزارش استخراج می‌شوند؛ در System Prompt تأکید می‌شود فقط نثر و جمله‌بندی روان‌تر شود و هیچ عدد، مبلغ، درصد یا نام فایلی تغییر نکند، اضافه نشود یا حذف نشود.
    - پس از دریافت پاسخ AI، یک تابع کنترلگر (`verifyReportNumbersPreserved`) اعداد کلیدی گزارش پایه و خروجی AI را مقایسه می‌کند؛ اگر عددی تغییر کرده یا جا افتاده باشد، به کاربر هشدار واضح می‌دهد و دکمه «برگشت به نسخه قبل از AI» نمایش داده می‌شود.
  - **Fallback آفلاین:** اگر کلید AI تنظیم نشده باشد، سرور پروکسی خطا بدهد یا اینترنت قطع باشد، خطا به‌صورت toast/هشدار غیرمسدودکننده نمایش داده می‌شود و گزارش قالبی همچنان کاملاً قابل ویرایش، کپی و چاپ باقی می‌ماند.
- **خروجی‌ها:**
  - **کپی Markdown** به کلیپ‌بورد
  - **دانلود فایل `.md`**
  - **چاپ / ذخیره PDF:** استفاده از پنجره چاپ بومی (`window.print()`) با یک کانتینر اختصاصی `@media print` در `src/index.css` که با فونت `Vazirmatn`، جهت `rtl` و حاشیه‌های تمیز صفحه‌آرایی شده است (بدون نیاز به کتابخانه سنگین PDF مثل jsPDF که با فارسی/RTL مشکل دارد).

### ۴.۷ تب نمای کلی (`overview`)
طراحی در یک گرید Bento هماهنگ با ظاهر فعلی FlowOS:
1. **نوار وضعیت و سلامت پروژه:**
   - درصد پیشرفت (`ProgressBar` + عدد)، برچسب سلامت (`on_track`, `at_risk`, `off_track`, `done`, `idle`) همراه با توضیح دلیل (مثلاً «۳ کار دارای تاخیر» یا «پیشرفت همگام با زمان سپری‌شده»)، سررسید پروژه و روزهای باقی‌مانده/تاخیر.
2. **کارت خلاصه زمان (برآورد در برابر واقعیت):**
   - فقط اگر `estimatedMinutes > 0 || actualMinutes > 0`: نوار مقایسه برآورد کل در برابر زمان ثبت‌شده، زمان باقی‌مانده تخمینی، درصد دقت برآورد (`estimateAccuracy`) و *(در مرحله ۶)* **نرخ ساعتی واقعی**.
3. **کارت خلاصه مالی و قسط بعدی (فقط اگر `hasFinance === true`):**
   - مبلغ کل قرارداد، دریافتی، باقی‌مانده، هزینه‌ها، سود خالص.
   - هایلایت «قسط بعدی» (نام، مبلغ، تاریخ جلالی، روز باقی‌مانده یا تاخیر) با دکمه میانبر «ثبت دریافت / مدیریت مالی» (سوئیچ به تب `finance`).
4. **چکیده مایلستون‌ها و لینک‌های پین‌شده:**
   - نمایش مایلستون بعدی یا نوار پیشرفت مایلستون‌ها + ۳-۵ لینک پین‌شده اول برای دسترسی سریع.
5. **آخرین فعالیت‌ها (`activityRepo`):**
   - فید خط زمانی ۵ تا ۱۰ فعالیت اخیر مرتبط با پروژه (ثبت تسک، تکمیل تسک، تغییرات مالی، آپلود فایل، ثبت یادداشت/لینک) با زمان نسبی فارسی.

---

## ۵. تغییرات لایه API سرور و Repositoryها

### ۵.۱ اندپوینت‌های جدید و اصلاحی در سرور
تمام مسیرهای جدید زیرمجموعه روترهای موجود در [server/routes/entities.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/routes/entities.mjs) اضافه می‌شوند و رویداد تغییر (`eventBus.emit`) را ارسال می‌کنند تا SSE و `autoBackup` خودکار کار کنند:

| منبع | مسیر API | متدها | توضیحات |
| :--- | :--- | :--- | :--- |
| **پروژه‌ها (اصلاح)** | `/api/workspaces/:wsId/projects`<br>`/api/projects/:id` | `GET, POST, PATCH` | پشتیبانی از `projectType`, `hasFinance`, `contractAmount`, `clientName`, `clientContact` |
| **پیوست‌ها (تکمیل)** | `/api/workspaces/:wsId/attachments`<br>`/api/attachments/:id` | `POST` *(تکمیل)*<br>`PATCH` *(جدید)* | خواندن `clientVisible` در آپلود؛ افزودن `PATCH` برای تغییر `clientVisible` و `filename` |
| **قسط‌های پروژه** | `/api/workspaces/:wsId/installments`<br>`/api/workspaces/:wsId/projects/:projectId/installments`<br>`/api/installments/:id` | `GET`<br>`GET, POST`<br>`PATCH, DELETE` | مسیر سطح workspace برای داشبورد (با فیلتر `?status=pending`) و مسیر سطح پروژه برای CRUD کامل؛ اعتبارسنجی مبلغ صحیح و `milestoneId` |
| **هزینه‌های پروژه** | `/api/workspaces/:wsId/projects/:projectId/expenses`<br>`/api/expenses/:id` | `GET, POST`<br>`PATCH, DELETE` | CRUD هزینه‌های پروژه با اعتبارسنجی مبلغ صحیح و دسته |
| **لینک‌های پروژه** | `/api/workspaces/:wsId/projects/:projectId/links`<br>`/api/project-links/:id` | `GET, POST`<br>`PATCH, DELETE` | CRUD + پشتیبانی از ترتیب (`order`) |
| **یادداشت‌های پروژه** | `/api/workspaces/:wsId/projects/:projectId/notes`<br>`/api/project-notes/:id` | `GET, POST`<br>`PATCH, DELETE` | CRUD یادداشت‌های Markdown با `noteType` و `pinned` |

- **به‌روزرسانی `RESOURCE_TO_ENTITY` در [src/api/client.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/api/client.ts#L45-L60):**
  افزودن مپینگ‌های:
  - `'installments': 'projectInstallment'`
  - `'expenses': 'projectExpense'`
  - `'project-links': 'projectLink'` / `'links': 'projectLink'`
  - `'project-notes': 'projectNote'` / `'notes': 'projectNote'`
  تا `useReactiveQuery` روی هر تغییر (هم لوکال و هم از طریق SSE) به‌صورت لحظه‌ای تب‌ها و داشبورد را رفرش کند.

### ۵.۲ تغییرات لایه مخازن (`src/storage/`)
- **[projectRepo.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/storage/projectRepo.ts):**
  - پشتیبانی از فیلدهای جدید `Project` و پاکسازی خودکار `milestoneId` در `projectInstallments` هنگام حذف یک milestone در `setMilestones`!
  - به‌روزرسانی `deletionImpact(id)` برای برگرداندن شمارش کامل (`tasks, attachments, timeEntries, installments, expenses, links, notes`).
- **[attachmentRepo.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/storage/attachmentRepo.ts):**
  - افزودن `update(id, patch: { clientVisible?: boolean; filename?: string })` (در سرور `PATCH /api/attachments/:id`، در تست مرورگر `db.attachments.update`).
  - افزودن پارامتر اختیاری `clientVisible?: boolean` در `add` و `uploadAttachment`.
  - افزودن متد کمکی `totalSizeForProject(projectId)` (یا محاسبه روی خروجی `forProject`).
- **مخازن جدید (یا فایل‌های تخصصی برای جلوگیری از شلوغی `projectRepo`):**
  - `src/storage/projectFinanceRepo.ts`: مدیریت `installments` (برای پروژه و workspace) و `expenses` + لاگ خودکار فعالیت در `activityRepo` (مثل `ثبت قسط «...»`، `دریافت قسط «...» به مبلغ ... تومان`، `ثبت هزینه «...»`).
  - `src/storage/projectDocsRepo.ts`: مدیریت `projectLinks` و `projectNotes` + لاگ فعالیت در حالت سرور/مرورگر.

---

## ۶. تأثیر روی Export/Import، Snapshot/بکاپ و حذف پروژه

### ۶.۱ Export / Import و Auto-Backup (`EXPORT_FORMAT`)
- در [src/services/importExport.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/services/importExport.ts) و [server/storage/backups.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/storage/backups.mjs) (`buildWorkspaceExportBundle`):
  - نوع `ExportBundle` (بدون شکستن فایل‌های قدیمی `EXPORT_VERSION = 1`؛ به‌صورت فیلدهای اختیاری برای حفظ سازگاری رو به عقب):
    - `projectInstallments?: ProjectInstallment[]`
    - `projectExpenses?: ProjectExpense[]`
    - `projectLinks?: ProjectLink[]`
    - `projectNotes?: ProjectNote[]`
  - **در `exportWorkspace` و `buildWorkspaceExportBundle`:**
    - تمام فیلدهای جدید `projects` (`projectType, hasFinance, contractAmount, clientName, clientContact`)، فیلد `clientVisible` روی `attachments`، و ۴ آرایه جدید در خروجی JSON و بکاپ‌های خودکار (`flowos-latest.json` و `flowos-YYYY-MM-DD.json`) نوشته می‌شوند.
  - **در `validateBundle`:**
    - فایل‌های قدیمی بدون این فیلدها کاملاً معتبر باقی می‌مانند (defaulting به `[]`, `projectType = 'personal'`, `hasFinance = false`, `clientVisible = false`).
    - برای رکوردهای جدید موجود در فایل، اعتبارسنجی نرم (`warn` و نرمال‌سازی) انجام می‌شود تا فایل خراب/ناقص باعث کرش نشود.
  - **در `importBundle` (هر ۳ حالت `new_workspace`, `merge`, `replace`) و `server/db/store.mjs` (`migration.importWorkspace`):**
    - `id` تمام ردیف‌های جدید با `remap()` بازنگاشت می‌شود تا هنگام ایمپورت تکراری برخورد کلید رخ ندهد.
    - `projectId` هر قسط، هزینه، لینک و یادداشت با `idMap` به `project.id` جدید وصل می‌شود (و اگر `milestoneId` در `project.milestones` هم ID جدید بگیرد، `milestoneIdMap` باید آن را در قسط‌های متصل هم آپدیت کند! *این نکته ظریف از ایجاد لینک شکسته به مایلستون بعد از Import/Snapshot جلوگیری می‌کند*).
    - توجه به `workspace.clearContent` در حالت `mode === 'replace'` که پاکسازی جدول‌های جدید را هم انجام دهد.

### ۶.۲ Snapshot و بازیابی (`createSnapshotServer` / `restoreSnapshotServer`)
- در [server/db/maintenance.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/maintenance.mjs):
  - `createSnapshotServer` از `buildWorkspaceExportBundle` استفاده می‌کند، بنابراین با آپدیت `backups.mjs` اسنپ‌شات جدید خودکار شامل داده‌های مالی و اسناد پروژه خواهد شد.
  - `restoreSnapshotServer` باید:
    1. پیش از درج داده‌های اسنپ‌شات، جدول‌های `projectInstallments`, `projectExpenses`, `projectLinks`, `projectNotes` را برای `workspaceId` پاک کند.
    2. هنگام درج `projects` با ID جدید برای `milestones`، نگاشت `oldMilestoneId -> newMilestoneId` بسازد و هنگام درج `projectInstallments` هم `projectId` و هم `milestoneId` را بازنگاشت کند.
    3. هنگام درج `attachments` فیلد `clientVisible` را حفظ کند.
  - تابع `diagnoseWorkspaceServer` و `optimizeWorkspaceServer` در [maintenance.mjs](file:///c:/Users/silkroadnb/Desktop/MyToDoList/server/db/maintenance.mjs) نیز برای بررسی وجود نداشتن ردیف‌های یتیم (مثلاً `milestoneId` نامعتبر در `projectInstallments`) گسترش داده شوند.

### ۶.۳ حذف پروژه (`projects.remove` / `projectRepo.remove` / `DeleteProjectDialog`)
هنگام حذف یک پروژه، رفتار زیر باید **به‌صورت اتمیک داخل یک تراکنش** انجام شود:

| داده مرتبط با پروژه | سرنوشت هنگام حذف پروژه |
| :--- | :--- |
| **تسک‌های پروژه (`tasks`)** | طبق رفتار فعلی و امن: بر اساس انتخاب کاربر در `DeleteProjectDialog` یا به Inbox منتقل می‌شوند (`projectId = NULL`، پیش‌فرض) یا حذف می‌شوند. |
| **قسط‌ها (`projectInstallments`)** | **حذف کامل** همراه با پروژه (`ON DELETE CASCADE` + حذف صریح در تراکنش). |
| **هزینه‌ها (`projectExpenses`)** | **حذف کامل** همراه با پروژه. |
| **لینک‌ها (`projectLinks`)** | **حذف کامل** همراه با پروژه. |
| **یادداشت‌ها (`projectNotes`)** | **حذف کامل** همراه با پروژه. |
| **فایل‌های مستقیم پروژه (`attachments` با `projectId = id`)** | **حذف رکورد متادیتا از `attachments` و `blobs` + حذف فایل باینری از دیسک (`D:\FlowOS-Data\blobs\...`)** پس از Commit تراکنش (مانند پیاده‌سازی فعلی `store.mjs`). |
| **فایل‌های تسک‌های پروژه** | اگر کاربر حذف تسک‌ها را تیک بزند، حذف می‌شوند؛ اگر تسک‌ها به Inbox منتقل شوند، فایل‌های متصل به تسک‌ها دست‌نخورده می‌مانند. |
| **زمان‌ها و جلسات تمرکز (`timeEntries`, `focusSessions`)** | `projectId = NULL` (حفظ تاریخچه زمان کارکرد کاربر، مطابق منطق فعلی). |
| **اهداف مرتبط (`goals.linkedProjectIds`)** | جدا شدن پروژه از آرایه `linkedProjectIds`. |

- **تغییر در `DeleteProjectDialog` ([DeleteProjectDialog.tsx](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/components/projects/DeleteProjectDialog.tsx)):**
  - فراخوانی `projectRepo.deletionImpact(project.id)` هنگام باز شدن دیالوگ و نمایش خلاصه دقیق داده‌هایی که همراه پروژه حذف می‌شوند (مثلاً «۳ قسط، ۲ هزینه، ۴ یادداشت، ۵ فایل پیوست پروژه»)، تا کاربر قبل از حذف کاملاً آگاه باشد.

---

## ۷. فهرست دقیق فایل‌هایی که ساخته یا تغییر می‌کنند

### ۷.۱ فایل‌های جدید (Frontend + Backend)
| فایل | نقش |
| :--- | :--- |
| `src/utils/currency.ts` | توابع مشترک `parseTomanAmount`, `formatToman`, `isValidPositiveInt` (استخراج و اشتراک‌گذاری با `GoalsPage`) |
| `src/components/ui/TomanInput.tsx` | ورودی مبلغ تومان با دکمه‌های سریع، پشتیبانی ارقام فارسی/انگلیسی و `dir="ltr"` |
| `src/components/ui/MarkdownPreview.tsx` | رندر امن و سبک Markdown بدون وابستگی خارجی با پشتیبانی RTL |
| `src/storage/projectFinanceRepo.ts` | مخزن قسط‌ها و هزینه‌های پروژه (Dual-driver: Server + Dexie test) |
| `src/storage/projectDocsRepo.ts` | مخزن لینک‌ها و یادداشت‌های پروژه (Dual-driver: Server + Dexie test) |
| `src/services/projectFinance.ts` | محاسبات خالص خلاصه مالی پروژه، نرخ ساعتی واقعی، و محاسبه اقساط نزدیک/معوق داشبورد |
| `src/services/projectReport.ts` | ساخت قالب قطعی گزارش کارفرما و گزارش شخصی + پرامپت و گارد عددی AI |
| `src/components/projects/ProjectOverviewTab.tsx` | تب نمای کلی (پیشرفت، سلامت، سررسید، خلاصه مالی، قسط بعدی، زمان، فعالیت‌ها) |
| `src/components/projects/ProjectTasksTab.tsx` | تب تسک‌ها و مایلستون‌ها (منتقل‌شده و تمیزشده از `ProjectDetailPage`) |
| `src/components/projects/ProjectFinanceTab.tsx` | تب مالی (قرارداد، خلاصه، قسط‌ها، هزینه‌ها) |
| `src/components/projects/ProjectDocsTab.tsx` | تب اسناد و لینک‌ها (هشدار امنیتی، اطلاعات کارفرما، لینک‌های پین‌شده، یادداشت‌های Markdown) |
| `src/components/projects/ProjectFilesTab.tsx` | تب فایل‌ها (آپلود، پیش‌نمایش، دانلود، تاگل `clientVisible`، حذف در اپ، حجم کل) |
| `src/components/projects/ProjectReportTab.tsx` | تب گزارش (گزارش کارفرما/شخصی، ویرایشگر، دکمه AI اختیاری، کپی/دانلود/چاپ PDF) |
| `src/components/projects/DashboardInstallmentsCard.tsx` | ویجت یادآور اقساط نزدیک و معوق روی داشبورد |

### ۷.۲ فایل‌های موجود که تغییر می‌کنند
| فایل | تغییرات لازم |
| :--- | :--- |
| `src/types/index.ts` | افزودن `ProjectType`, `ProjectInstallment`, `ProjectExpense`, `ProjectLink`, `ProjectNote`، فیلدهای جدید `Project` و `clientVisible` روی `Attachment`، و تایپ‌های فعالیت جدید |
| `src/database/factories.ts` | مقداردهی پیش‌فرض فیلدهای جدید در `createProject` و ساخت factory برای موجودیت‌های جدید |
| `src/database/db.ts` | افزودن نسخه ۳ Dexie برای ۴ جدول جدید (برای تست‌های واحد) |
| `server/db/schema.mjs` | افزودن ستون‌های جدید به `projects` و `attachments`، و تعریف ۴ جدول جدید در `SCHEMA_SQL` و `EXPECTED_TABLES` |
| `server/db/database.mjs` | پیاده‌سازی `migrateSchema(db)` با `PRAGMA table_info` + `ALTER TABLE` و بکاپ خودکار قبل از مهاجرت |
| `server/db/store.mjs` | به‌روزرسانی `projects`, `attachments`, `migration`, افزودن زیرمخازن `projectInstallments`, `projectExpenses`, `projectLinks`, `projectNotes` و پاکسازی کامل در `projects.remove` |
| `server/routes/httpUtils.mjs` | خواندن `clientVisible` از query/header هنگام آپلود پیوست |
| `server/routes/entities.mjs` | افزودن روت‌های CRUD برای اقساط، هزینه‌ها، لینک‌ها، یادداشت‌ها و `PATCH /api/attachments/:id` |
| `server/storage/backups.mjs` | افزودن فیلدها و جدول‌های جدید به `buildWorkspaceExportBundle` |
| `server/db/maintenance.mjs` | به‌روزرسانی `restoreSnapshotServer`, `diagnoseWorkspaceServer`, `optimizeWorkspaceServer` |
| `src/api/client.ts` | افزودن `clientVisible` به `UploadAttachmentParams` و مپینگ `RESOURCE_TO_ENTITY` برای منابع جدید |
| `src/storage/projectRepo.ts` | به‌روزرسانی `deletionImpact`, `remove` (حالت test)، و پاکسازی `milestoneId` در `setMilestones` |
| `src/storage/attachmentRepo.ts` | افزودن `update` و پشتیبانی `clientVisible` در `add` |
| `src/storage/workspaceRepo.ts` | پاکسازی جدول‌های جدید در `clearContent` (برای `importBundle` حالت `replace`) |
| `src/services/importExport.ts` | پشتیبانی Export/Validate/Import برای فیلدها و جدول‌های جدید و بازنگاشت `milestoneId` |
| `src/services/analytics.ts` & `src/services/recommendations.ts` | افزودن اقساط در `loadSnapshot` (یا دریافت کنار آن) و توصیه‌های اقساط معوق/نزدیک |
| `src/pages/ProjectDetailPage.tsx` | تبدیل به شِل تب‌دار با همگام‌سازی `?tab=`، نمایش بج نوع پروژه، و مودال ویرایش با `projectType`, `hasFinance`, `clientName`, `clientContact` |
| `src/pages/ProjectsPage.tsx` & `src/components/projects/ProjectCard.tsx` | فیلتر نوع پروژه، انتخاب نوع و سوییچ `hasFinance` در `CreateProjectModal`، نمایش بج نوع روی کارت |
| `src/components/projects/DeleteProjectDialog.tsx` | نمایش خلاصه `deletionImpact` شامل تعداد اقساط/هزینه‌ها/یادداشت‌ها/فایل‌ها |
| `src/pages/DashboardPage.tsx` | رندر `DashboardInstallmentsCard` برای اقساط نزدیک و معوق |
| `src/pages/GoalsPage.tsx` | استفاده از `parseTomanAmount` و `TomanInput` مشترک (بدون تغییر در رفتار ظاهری یا داده‌ای اهداف) |
| `src/utils/exportProject.ts` | اتصال یا جایگزینی توابع سریع کپی/دانلود با `projectReport.ts` |
| `src/index.css` | افزودن استایل `@media print` برای خروجی تمیز PDF گزارش پروژه با فونت Vazirmatn و چیدمان RTL |
| `src/i18n/fa.ts` و `src/i18n/en.ts` | افزودن تمام کلیدهای متنی جدید به فارسی (اصلی) و انگلیسی |

---

## ۸. الزامات i18n، فارسی‌سازی و چیدمان RTL

1. **تمام متن‌ها از طریق `useT()` / `t()`:** هیچ رشته ثابتی مستقیم داخل کامپوننت‌ها نوشته نمی‌شود؛ همه‌چیز در `src/i18n/fa.ts` و `src/i18n/en.ts` تعریف می‌شود.
2. **منطق جهت (Logical CSS):** در تمام کامپوننت‌های جدید فقط از کلاس‌های منطقی Tailwind (`ps-*`, `pe-*`, `ms-*`, `me-*`, `start-*`, `end-*`, `text-start`, `text-end`) استفاده شود و از `left`/`right`/`ml`/`mr` پرهیز گردد.
3. **اعداد، مبالغ و آدرس‌ها در RTL:**
   - تمام مبالغ تومانی با `toPersianDigits(amount.toLocaleString('en-US'))` (یا جداکننده فارسی و `tabular-nums`) نمایش داده شوند و فیلدهای ورودی عدد، URLها، و حجم فایل‌ها (`formatBytes`) دارای `dir="ltr"` در کانتینر ورودی باشند تا علامت منفی یا نقطه اعشار و اسلش URL در RTL به‌هم نریزد.
   - تاریخ‌ها همیشه از `JalaliDatePicker` و `formatDate` ([utils/date.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/utils/date.ts) و [utils/jalali.ts](file:///c:/Users/silkroadnb/Desktop/MyToDoList/src/utils/jalali.ts)) استفاده کنند.

---

## ۹. برنامه اجرایی مرحله‌به‌مرحله (قابل تست مستقل در هر مرحله)

هر مرحله یک برش عمودی (Vertical Slice: دیتابیس + سرور + repo + UI + i18n + تست) است و بدون شکستن بخش‌های قبلی قابل تست دستی و کامیت مستقل است:

### مرحله ۱: تب‌بندی + نوع پروژه + سوییچ مالی + زیرساخت مهاجرت دیتابیس
- **محدوده کار:**
  - پیاده‌سازی `migrateSchema(db)` در `server/db/database.mjs` (با بکاپ پیش از مهاجرت) و ستون‌های جدید `projects` و `attachments` در `schema.mjs` و `store.mjs`.
  - به‌روزرسانی تایپ `Project`, `createProject`, `ProjectsPage` (`CreateProjectModal`, فیلتر نوع), `ProjectCard` (بج نوع)، `EditProjectModal` (نوع پروژه + تاگل `hasFinance` + نام/تماس کارفرما).
  - تبدیل `ProjectDetailPage` به صفحه تب‌دار با `?tab=` و انتقال موقت تسک‌ها/مایلستون‌ها به تب `tasks` و نمای کلی اولیه به `overview`. نمایش شرطی تب `finance` فقط وقتی `hasFinance === true`.
- **تست دستی مرحله ۱:**
  - باز کردن برنامه با `flowos.db` موجود ← اطمینان از سالم ماندن پروژه‌های قبلی با نوع پیش‌فرض `personal` و `hasFinance = false`.
  - ساخت یک پروژه `client` (تاگل مالی خودکار روشن)، یک پروژه `university` (خاموش) ← بررسی نمایش/عدم نمایش تب «مالی» و جابه‌جایی بین تب‌ها و کارکرد رفرش صفحه روی `?tab=tasks`.

### مرحله ۲: تب مالی + یادآور قسط‌ها روی داشبورد
- **محدوده کار:**
  - ساخت جدول‌های `projectInstallments` و `projectExpenses` در SQLite + روت‌های API + `projectFinanceRepo.ts` + `projectFinance.ts`.
  - استخراج `currency.ts` و `TomanInput` مشترک از `GoalsPage`.
  - ساخت `ProjectFinanceTab` (قرارداد، ۵ کارت خلاصه، CRUD قسط با سررسید جلالی و اتصال اختیاری به مایلستون، CRUD هزینه با دسته، دکمه ثبت دریافت).
  - ساخت `DashboardInstallmentsCard` روی داشبورد + توصیه اقساط در `recommendations.ts`.
  - به‌روزرسانی `DeleteProjectDialog`, `projects.remove`, `importExport.ts`, `backups.mjs` و `maintenance.mjs` برای اقساط و هزینه‌ها.
- **تست دستی مرحله ۲:**
  - ثبت قرارداد ۵۰٬۰۰۰٬۰۰۰ تومانی، ثبت دو قسط (یکی با سررسید ۳ روز دیگر، یکی با سررسید دیروز، یکی دریافت‌شده) و یک هزینه ← بررسی جمع دریافتی، باقی‌مانده، هزینه‌ها و سود.
  - رفتن به داشبورد ← دیدن یادآور قسط معوق و قسط نزدیک و کلیک برای باز شدن مستقیم تب مالی همان پروژه.
  - تست Export/Import و حذف یک پروژه آزمایشی و بررسی پاک شدن اقساط و هزینه‌هایش.

### مرحله ۳: تب اسناد و لینک‌ها
- **محدوده کار:**
  - ساخت جدول‌های `projectLinks` و `projectNotes` در SQLite + روت‌های API + `projectDocsRepo.ts`.
  - ساخت `MarkdownPreview.tsx` و `ProjectDocsTab.tsx` (بنر هشدار امنیتی عدم ذخیره رمز، کارت اطلاعات کارفرما، نوار لینک‌های پین‌شده با آیکون و اعتبارسنجی URL، لیست و ویرایشگر یادداشت‌های Markdown با نوع `عادی` / `تصمیم و توافق` و تاریخ جلالی).
  - اتصال به Export/Import، Snapshot و حذف پروژه.
- **تست دستی مرحله ۳:**
  - افزودن لینک‌های GitHub و Figma و تست باز شدن در تب جدید (و رد شدن لینک نامعتبر).
  - ساخت یک یادداشت عادی و یک تصمیم با تاریخ جلالی ← بررسی پیش‌نمایش Markdown در RTL، پین کردن، فیلتر تصمیم‌ها و ماندگاری بعد از رفرش.

### مرحله ۴: تب فایل‌ها
- **محدوده کار:**
  - تکمیل `attachments` با فیلد `clientVisible` در `schema.mjs`, `store.mjs`, `entities.mjs` (`PATCH /api/attachments/:id`), `attachmentRepo.ts`, `importExport.ts`, `backups.mjs`, `maintenance.mjs`.
  - ساخت `ProjectFilesTab.tsx`: آپلود چندتایی/کشیدن و رها کردن برای `projectId`، لیست فایل‌ها با حجم هر فایل و مجموع حجم پروژه (روی درایو `D:`)، پیش‌نمایش/دانلود، تاگل «قابل نمایش برای کارفرما»، و حذف از داخل اپ با `ConfirmDialog`.
- **تست دستی مرحله ۴:**
  - آپلود یک PDF قرارداد و یک تصویر اسکرین‌شات به پروژه ← بررسی ثبت در `D:\FlowOS-Data\blobs\<wsId>\<attId>`، نمایش درست حجم کل پروژه، روشن کردن تیک «قابل نمایش برای کارفرما» روی یکی، و حذف یکی از فایل‌ها از داخل اپ و تأیید پاک شدن فایل از پوشه `blobs`.

### مرحله ۵: تب گزارش (قالبی + AI اختیاری + خروجی)
- **محدوده کار:**
  - ساخت `src/services/projectReport.ts` (تولید گزارش کارفرما و گزارش شخصی با اعداد صددرصد محاسبه‌شده در کد + پرامپت AI و تابع بررسی حفظ اعداد).
  - ساخت `src/components/projects/ProjectReportTab.tsx` با سوییچ نوع گزارش، پیش‌نمایش/ویرایشگر Markdown، دکمه اختیاری «با AI روان‌ترش کن»، کپی Markdown، دانلود `.md`، و دکمه چاپ / ذخیره PDF همراه با `@media print` در `src/index.css`.
- **تست دستی مرحله ۵:**
  - تولید گزارش کارفرما ← اطمینان از **نبودن** هزینه‌ها، سود، یادداشت‌های عادی داخلی، و فایل‌هایی که تیک کارفرما ندارند.
  - تولید گزارش شخصی ← حضور سود، هزینه‌ها، مقایسه تخمین/واقعیت و تمام فایل‌ها.
  - تست دکمه AI با کلید معتبر (بررسی ثابت ماندن اعداد) و تست در حالت نبودن کلید/قطع بودن شبکه (باید بدون خطای مسدودکننده گزارش قالبی را نگه دارد).
  - تست کپی Markdown و چاپ به PDF (بررسی فونت فارسی و جهت RTL).

### مرحله ۶: تب نمای کلی کامل و نرخ ساعتی واقعی
- **محدوده کار:**
  - تکمیل محاسبه `actualHourlyRate` (درآمد دریافتی ÷ ساعت تمرکز ثبت‌شده و سود ÷ ساعت ثبت‌شده) در `projectFinance.ts` و افزودن آن به `ProjectFinanceTab`, `ProjectOverviewTab` و گزارش شخصی در `projectReport.ts`.
  - تکمیل `ProjectOverviewTab.tsx` با تمام کارت‌ها: پیشرفت، سلامت با توضیح، سررسید، خلاصه مالی + قسط بعدی، زمان برآوردی در برابر واقعی + نرخ ساعتی، مایلستون و لینک‌های پین‌شده، و فید آخرین فعالیت‌های پروژه از `activityRepo`.
- **تست دستی مرحله ۶:**
  - ثبت یک جلسه تمرکز/زمان روی یکی از تسک‌های پروژه ← بررسی به‌روز شدن زمان واقعی، دقت برآورد و نرخ ساعتی واقعی در نمای کلی، تب مالی و گزارش شخصی.

---

## ۱۰. ریسک‌ها و سوالات باز قبل از شروع پیاده‌سازی

### ریسک‌های فنی شناسایی‌شده
1. **تکامل فایل `flowos.db` واقعی روی درایو `D:`:** اگر `migrateSchema(db)` بدون تست روی کپی دیتابیس واقعی یا بدون بکاپ خودکار اجرا شود، تغییر ستون/ایندکس ممکن است به خطا بخورد. **راه‌حل:** گرفتن بکاپ گرم خودکار قبل از مهاجرت اسکیما و اجرای همه تغییرات در تراکنش.
2. **یکپارچگی `milestoneId` در قسط‌ها هنگام Import/Snapshot یا حذف مایلستون:** چون مایلستون‌ها آرایه JSON داخل `projects` هستند و IDهایشان در Import/Snapshot بازتولید می‌شوند، اگر نگاشت ID مایلستون در `importBundle` و `restoreSnapshotServer` انجام نشود، اتصال قسط به مایلستون می‌شکند. **راه‌حل:** ساخت `milestoneIdMap` حین Import و Snapshot Restore و پاکسازی `milestoneId` هنگام حذف مایلستون.
3. **شمارش تکراری زمان کارکرد:** ثبت `FocusSession` در `focusRepo.save` خودکار یک `TimeEntry` هم می‌سازد؛ پس برای نرخ ساعتی و زمان واقعی **فقط** باید از `timeEntries` استفاده شود تا زمان دو بار حساب نشود.
4. **تغییر اعداد توسط AI در بازنویسی گزارش:** مدل‌های زبانی ممکن است اعداد تومانی بزرگ را رُند کنند یا در گزارش کارفرما عبارت‌های ناخواسته بسازند. **راه‌حل:** مدل کارفرما هرگز هزینه‌ها/سود را در پرامپت دریافت نمی‌کند + کنترلگر پس از پاسخ AI اعداد متن پایه و خروجی را مقایسه و هشدار می‌دهد.
5. **چاپ PDF در ویندوز/کروم از پنجره `--app`:** استفاده از `window.print()` در پنجره‌های `--app=http://localhost:5173` کار می‌کند، اما باید مطمئن شد استایل‌های `liquid-glass` و بک‌گراند تیره در چاپ سفید و خوانا شوند (`@media print` با رنگ متن تیره و پس‌زمینه سفید).

### سوالاتی که قبل از شروع پیاده‌سازی باید پاسخ دهید
1. **پیش‌فرض پروژه‌های موجود:** آیا می‌خواهید همه پروژه‌های فعلی شما هنگام مهاجرت با نوع `'personal'` و `hasFinance = false` مقداردهی شوند (و بعداً خودتان پروژه‌های کارفرمایی را به `'client'` تغییر دهید)، یا پروژه‌ای هست که بخواهید طور دیگری پیش‌فرض بگیرد؟
2. **تعریف «درآمد» در محاسبه نرخ ساعتی واقعی:** آیا نرخ ساعتی واقعی را بر مبنای **مبلغ دریافت‌شده واقعی** (`receivedAmount / hours`) می‌خواهید، یا **سود خالص پس از کسر هزینه‌ها** (`(receivedAmount - expenses) / hours`)، یا نمایش هر دو (درآمد ساعتی ناخالص + خالص)؟
3. **فایل‌های کارفرما در تب فایل‌ها و گزارش:** در گزارش کارفرما، فقط فهرست نام و مشخصات فایل‌های علامت‌خورده (`clientVisible`) در Markdown/PDF بیاید (برای اینکه یادتان باشد کدام فایل‌ها را بفرستید)، یا دکمه‌ای برای «دانلود یک‌جای فایل‌های قابل ارسال برای کارفرما» هم در مراحل بعدی مد نظرتان هست؟
4. **پنجره یادآور قسط در داشبورد:** قسط‌های نزدیک از چند روز قبل در داشبورد نمایش داده شوند؟ (پیشنهاد طراحی: **۷ روز قبل** یا **۱۴ روز قبل**).
5. **پیوست‌های تسک‌ها در تب فایل‌های پروژه:** آیا در تب «فایل‌ها» فقط فایل‌هایی که مستقیم به خود پروژه وصل شده‌اند نمایش داده شوند، یا زیر آن یک بخش جمع‌شونده (فقط خواندنی) برای «فایل‌های متصل به تسک‌های این پروژه» هم مفید است؟
6. **زمانِ پروژه از تسک‌های حذف‌شده/تکمیل‌شده:** اگر قبلاً زمان‌هایی روی تسک‌های پروژه ثبت شده اما `timeEntry.projectId` خالی مانده باشد (مثلاً تسک بعداً به پروژه منتقل شده)، آیا مایلید محاسبه زمان پروژه از جمع `timeEntry.projectId === project.id` به علاوه `timeEntry.taskId` تسک‌های فعلی پروژه باشد یا همان `projectId` فعلی؟
