# animation-video-export 设计评审

被审对象：`docs/animation-video-export.md`（524 行，`round: 0/20`，W-01 ~ W-30 全部 `open`）。
审查依据：`prompt/animation-video-export.md`（§项目原则、§设计文档规范、§评审与裁决协议）、`AGENTS.md`、`skill/testing/`、代码事实。
独立性声明：本轮在产出全部 finding 之前未读取 `docs/animation-video-export-adjudication.md`，也未读取本文件的既有内容；下文对 `Rj-Fxx` 的提及仅来自设计文档正文中已内联的标注。

**未细审范围**：无。本轮未确认 p0，故按协议第 3 步完成了 p0/p1/p2/p3 全量扫描，包含表述与引用级细审。

---

## 一、结构违规清单（不分级，由裁决轮无条件修复）

- **S-01**：完成纪律 (d) 字段取值越出规范枚举。
  - 依据：§设计文档规范 一.2「(d) 执行策略，取值为 `每轮必跑`（快速门禁）或 `按关联声明触发`（重量级门禁，下称触发式门禁）」。
  - 证据：G-UNIT (d) = 「触发式（触发条件见代码块 §触发判定 (T2)）；自 W-29 置为 closed 之日起转为**每轮必跑**」（`docs/animation-video-export.md:63`）；G-CLIENT (d) 同形（`:64`）。二者是**条件复合式**而非两个枚举值之一，读者无法在任一时刻机械读出当前策略。另：门禁表表头写作「(d) 策略」（`:56`），规范要求的字段名为「(d) 执行策略」。
  - 修正方向：(d) 只填当前生效的枚举值（现状为触发式），把「W-29 closed 后转为每轮必跑」移入 W-29 的声明或 §触发判定 代码块作为触发规则；表头补全字段名。

- **S-02**：§7 风险与验收复述条款内容。
  - 依据：§设计文档规范 二.7「风险与验收：仅引用条款 ID，不复述条款内容」；三.1「工作项、纪律条目、验收、风险等位置只引用条款 ID……同一约束的重复陈述视为结构违规」。
  - 证据（`docs/animation-video-export.md:499-524`）：R-05 复述 C-61 的产物仓生命周期与 C-17 的一致 404 语义；R-07 复述 C-41 的依赖名与 §1.3 的体积/构建标志事实；A-02 复述 C-64「任务行的七项字段确按 C-64 全部重置」；A-04 复述 C-19 的「409 / 429 且两者可区分」；A-05 复述 C-17 的四情况不可区分与 C-65 的围栏语义全文；A-09 复述 G-WIRING (11) 与 G-RENDER (9) 的断言内容；A-10 复述 C-58 的「`ftyp` 位于偏移 4」。
  - 修正方向：各项收敛为「条款 ID + 该验收项独有的可观测项」，凡条款已陈述的内容一律删除。注意 A-06 / A-10 中「人工可观测项」本身不是条款内容，须保留（且见 F-09）。

- **S-03**：完成纪律条目逐字复制条款正文中的不变量式子。
  - 依据：同 S-02 的三.1。
  - 证据：G-UNIT (b)(5) 内 `EXPORT_JOB_RETRY_LIMIT >= MAX_EXPORT_ATTEMPTS`、`EXPORT_JOB_TIMEOUT_MS < EXPORT_JOB_EXPIRE_IN_MINUTES * 60000`、`EXPORT_STALE_AFTER_MS > EXPORT_JOB_TIMEOUT_MS + EXPORT_JOB_RETRY_DELAY_SECONDS * 2 ** (MAX_EXPORT_ATTEMPTS - 1) * 1000`、`MAX_STORED_ARTIFACTS * EXPORT_VIDEO_MAX_BYTES <= ARTIFACT_STORE_MAX_BYTES` 四式（`:63`），分别是 C-11（`:289`）、C-21、C-55（`:316`）、C-62（`:343`）正文的逐字副本。
  - 修正方向：两条路均可，由裁决轮择一并说明：(i) (b)(5) 改为「逐条断言 C-11 / C-21 / C-55 / C-62 的不变量，式子以条款为准，且必须写成只由 import 标识符构成的可执行表达式」；(ii) 若认为门禁 (b) 列必须自带可执行断言文本才具可复跑性，则登记「设计文档规范」候选条目，为 (b) 列显式豁免三.1，避免后续轮次反复认定。

---

## 二、Finding 列表

### p1（实施前必须修正）

#### F-01 — C-26 的「渲染参数必须为常量」在生产调用点无任何判定，与 C-38 / C-47 的同形处理不一致

- **位置锚点**：C-26；追溯矩阵 C-26 行；G-WIRING (b) 检查项集合。
- **被违反的依据**：§评审与裁决协议 审查维度 5「完成纪律质量缺陷：关键声明没有任何条目覆盖」；§设计文档规范 四.1「关键声明均有完成纪律条目覆盖」；C-52「其取值为唯一权威定义」。
- **证据**：
  - 矩阵为 C-26 挂的两条纪律是 `G-RENDER (4)、G-UNIT (5)`（追溯矩阵 C-26 行）。
  - G-UNIT (b)(5) 只做「C-52 常量取值的表驱动断言」与四条跨常量不变量，**不**触及任何调用点。
  - G-RENDER (4) 是运动预言机，由 `tools/check-render.mjs` **自备** fixture 与参数调用 `videoRender.ts`（`docs/animation-video-export.md:65`）；C-28 又要求 `videoRender.ts` 是叶子模块、「全部参数由调用方以函数入参传入」（`:327`）。因此脚本传什么值，与 `videoExportJob.ts` 传什么值完全无关——G-RENDER (4) 对 C-26 的调用点取值来源判别力为零。
  - 结果：实现轮在 `videoExportJob.ts` 内写 `videoRender({ width: 1280, height: 720, recordingMs: 6000 })` 时，G-COMPILE 绿、G-WIRING 绿、G-RENDER 绿、G-UNIT 绿，无任何门禁变红，而 C-52 的「唯一权威定义」已被击穿。
  - 该缺口是**不对称**的：完全同形的两个问题（C-38 的 pg-boss 四项取值来源、C-47 的 `refetchInterval` 取值来源）都已各自获得一条 G-WIRING 检查项——(6) 与 (14)（`:66`），后者标注为 R2-F10 新增。C-26 是同一类「取值来源」声明，却未获同类落点。
- **建议修正**：新增 G-WIRING 检查项【`src/ai-animation/videoExportJob.ts`】：对 `videoRender.ts` / `videoTranscode.ts` 所导出函数的每一处调用，其尺寸、录制窗口与超时预算实参**必须**均为标识符引用且绑定来自对 `./videoExportConstants` 的 import，出现数值字面量或含字面量的表达式即报错（C-26 / C-52）。同步把 C-26 的矩阵「完成纪律」列改挂该检查项，并把 C-26 补入 G-WIRING (a) 列。W-19 的实证清单随之增加一项。
- **修复验证标准**：(1) C-26 的矩阵行含新增的 G-WIRING 检查项编号，且 G-WIRING (a) 列含 C-26；(2) 该检查项的方括号文件集合与判据落在 job 调用点的**实参**上，而非「文件中出现该常量标识符」（后者被 (14) 的无效证据界定明确列为无效写法）；(3) W-19 的判别力实证清单含该项，注入形态为「把 job 调用点的某个常量实参替换为等值数值字面量后门禁变红」。

#### F-02 — A-02 / A-04 / A-08 断言了 DB 级与端到端事实，却既未标注人工验收、也未委派 A-05，其挂接的门禁按门禁自身的无效证据界定无法产出该结论

- **位置锚点**：A-02、A-04、A-08（§7 验收）。
- **被违反的依据**：§评审与裁决协议 审查维度 5「判定强度与声明类型不匹配」；G-UNIT (c) 自身的无效证据界定；R-01。
- **证据**：
  - 本文档已建立「DB 级事实归人工验收」的规则：R-01 明写「C-14 的 DB 级跨用户隔离、C-30/C-31 的落库语义无自动化门禁——本仓库无 `wasp test server`，G-UNIT 只能覆盖参数构造与纯判定」，并把它交给 A-05；G-UNIT (c) 把「以纯函数单测充当 DB 级隔离、事务语义或真实渲染/转码行为的证据」列为**无效证据**（`docs/animation-video-export.md:63`）。A-05、A-06 都带 `（人工验收，…）` 标注，A-10 带 `（含人工验收）`。
  - A-02 断言「重新发起后**任务行的**七项字段确按 C-64 全部重置」。这是数据库行的事实。其挂接门禁 G-UNIT (b)(4) 覆盖的是 `ownedExportTaskUpsertArgs` 的**参数构造**（「写入的字段集合恒与 C-64 的七项枚举逐项相等」），不是落库结果。无人工标注，亦未委派 A-05。
  - A-04 断言「同一动画重复发起被以 **409** 拒绝、超出每用户在飞上限被以 **429** 拒绝」。这是端到端 HTTP 事实。矩阵为 C-19 挂的唯一纪律是 `G-UNIT (2)`，其内容是 `decideExportAdmission` 的 pairwise 表与 `EXPORT_REJECTION_STATUS` 的映射断言——纯函数层。从「纯函数返回 `duplicateInFlight`」到「HTTP 响应确为 409」之间的 action 装配无任何门禁，也没有人工用例。
  - A-08 断言「前置文档 `docs/ai-html-animation.md` 的已验收行为（生成、预览、隔离、credits）在本方案交付后仍全部成立」。这是对另一份文档全部验收项的再断言，本文档任何门禁都不产出该结论（G-CLIENT 只覆盖本方案新增的导出面，G-UNIT 只覆盖本方案的确定性核心）。无人工标注。
  - 后果：实现轮可在 W-20 / W-21 绿灯的基础上宣称 A-02 / A-04 / A-08 成立并置相关工作项为 `closed`，而三条结论均无可复跑证据支撑——这正是「置为 closed 必须同时挂接满足完成纪律的可复跑证据引用」要拦的情形。
- **建议修正**：三处分别落地，不可用同一句话概括：
  1. A-02 中「任务行的七项字段确按 C-64 全部重置」改为委派 A-05（A-05 已需真实数据库，追加一条「对一条 `failed` 且带 `failureReason` 的任务重新发起后，读回该行断言七项字段的实际取值」的用例），A-02 只保留矩阵/状态机层可由 G-UNIT 产出的结论。
  2. A-04 拆为两半：`decideExportAdmission` 与 `EXPORT_REJECTION_STATUS` 的判定部分留在 A-04 并挂 G-UNIT (2)；「端到端返回 409 / 429」标注为人工验收（或并入 A-05），并在该用例中明确观测项为响应状态码本身。
  3. A-08 标注为人工验收，其可观测项为「按前置文档 §7 的验收项逐条复跑」；或改为只断言 C-35 / C-44 / C-45 / C-54 这四条本文档条款满足（其中 C-45 见 F-03），把「前置行为仍成立」降为 R-xx 风险并说明缓解手段。
- **修复验证标准**：(1) §7 中不存在「未标注人工验收、且其挂接门禁的代理对象为『文本/结构』或『纯逻辑层』」的 DB 级 / 端到端断言——逐条核对每个 A-xx 的可观测项与其挂接门禁的「代理对象」列；(2) 凡改为人工验收的项，其用例的观测对象写明到「响应状态码」「读回的字段取值」这一粒度，而非「行为正确」；(3) A-04 拆分后，G-UNIT (2) 不再被引用为端到端状态码的证据。

#### F-03 — C-45 对九个前置确定性核心模块的「禁止做任何修改」在本文档内无任何判定手段，而完全同形的判定手段已存在于 G-ENV (2)

- **位置锚点**：C-45；追溯矩阵 C-45 行；G-GUARD (b)。
- **被违反的依据**：§评审与裁决协议 审查维度 5「关键声明没有任何条目覆盖」；§设计文档规范 四.1。
- **证据**：
  - C-45 第一句：对 `constants.ts`、`inputSchema.ts`、`prompt.ts`、`htmlDocument.ts`、`previewDocument.ts`、`ownership.ts`、`persistence.ts`、`payment/credits.ts`、`payment/plans.ts` 九个模块「**禁止**做任何修改」（`docs/animation-video-export.md:359`）。九个文件均实际存在（`template/app/src/ai-animation/` 下七个，`template/app/src/payment/` 下两个）。
  - 矩阵为 C-45 挂 `G-UNIT、G-CLIENT、G-GUARD`。逐条核对：
    - G-GUARD (b) 是六条命令（`:83-94`），判定面为「新增 `eslint-disable`」「新增 `@ts-ignore`」「新增 `: any`」「`.prettierignore` / `eslint.config.js` 未被改」「测试被跳过或删除」「`app_diff` 产物被删除」。**没有一条**判定这九个文件是否被改动——把 `previewDocument.ts` 的 CSP 整行删掉，六条命令全部退出码 0。
    - G-UNIT 的被测对象是本方案新增的确定性核心（C-54 枚举十个 `video*` / `renderMutex` 模块），不含这九个文件；本方案不新增针对它们的用例，既有用例是否仍绿属前置文档的门禁面。
    - G-CLIENT 覆盖 `AiAnimationPage` 的**导出面**矩阵与 `videoDownloadRequest.ts`，对九个模块零判别力。
  - 因此 C-45 的核心禁令（也是 A-08「特性边界未被破坏」的支柱）在本文档内完全无判定。
  - 该缺口尤其不应存在，因为本文档**已经**在用同一手段做同一件事：G-ENV (2) 即 `git diff --exit-code <BASELINE_SHA> -- template/app/src/env.ts`（`:78`），一行命令、代理对象「文本/结构」、判定「该文件相对基线未变」。九个文件只需同形扩写。
  - 与 Backlog B-13 的关系：B-13 登记的是「门禁 (a) 列与矩阵『完成纪律』列的系统性单向不一致」这一**簿记**问题（其普查结果含「G-GUARD 缺 C-45」），并明确拒绝以机械并集补列。本 finding 不主张补列——恰恰相反，它指出**即使补列也无用**，因为 G-GUARD 的六条命令对 C-45 零判别力；需要的是新增一条命令。二者的处置动作不同。
- **建议修正**：在 §门禁命令原文 的 §G-GUARD 下新增第 (7) 条：`git diff --exit-code <BASELINE_SHA> -- template/app/src/ai-animation/constants.ts template/app/src/ai-animation/inputSchema.ts template/app/src/ai-animation/prompt.ts template/app/src/ai-animation/htmlDocument.ts template/app/src/ai-animation/previewDocument.ts template/app/src/ai-animation/ownership.ts template/app/src/ai-animation/persistence.ts template/app/src/payment/credits.ts template/app/src/payment/plans.ts`。相应更新 G-GUARD (a)（补入 C-45）与 (b)（「六条」→「七条」，本文档共三处写「六条」：(a) 列、(b) 列、代码块注释），(c) 增加一条无效证据界定（「以只列部分文件的路径清单使其转绿」），并把 W-24 的实证扩为含该新命令的注入实证。C-45 关于 `operations.ts` 与 `AiAnimationPage.tsx` 的两句是「纯增量」而非「禁止改动」，不适用本命令，仍由 G-WIRING (7b) 的新增行判定与 G-CLIENT 承担。
- **修复验证标准**：(1) §G-GUARD 代码块含该 `git diff --exit-code` 命令，路径清单与 C-45 第一句的九项枚举**逐项相等**（可用 `grep -o` 对两处清单做集合比对）；(2) 人工向 `previewDocument.ts` 注入一行改动后该命令退出码非 0、还原后为 0，记录写入 W-24；(3) C-45 的矩阵「完成纪律」列引用该命令编号，且 G-GUARD (a) 含 C-45；(4) 三处「六条」表述已同步。

### p2（局部正确性缺陷）

#### F-04 — C-28 的 `import type` 例外未限定为语句级；按内联形态书写会使模块在 Node 原生类型剥离下加载失败

- **位置锚点**：C-28。
- **被违反的依据**：附代码事实（Node v26.5.0 实测，见证据）；C-28 自身要求二者「必须是叶子模块」且 G-RENDER (b) 要求脚本「必须直接 import 生产模块」。
- **证据**：
  - C-28 原文：「二者**禁止**在运行时 import 任何 `wasp/*` 符号（`import type` 不受此限，编译期擦除）」（`docs/animation-video-export.md:327`）。措辞只说「`import type`」，未区分语句级 `import type { X } from "m"` 与内联级 `import { type X } from "m"`——后者在 TypeScript 里同样是纯类型导入，实现者按字面理解会认为两种写法都合规。
  - 实测（本机 `node --version` = v26.5.0，探针置于 `/tmp/tsprobe/`）：
    ```
    --- inline { type Foo } ---
    Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'some-nonexistent-pkg'
      imported from /private/tmp/tsprobe/inline.ts
    --- import type { Foo } ---
    ran 1
    ```
    即：Node 的类型剥离**整句擦除** `import type {...} from "m"`，但对 `import { type Foo } from "m"` 只擦除 `type Foo` 说明符、**保留 import 语句本身**，于是运行时真的去解析模块说明符。
  - 后果链：若 `videoRender.ts` 写 `import { type SomeWaspType } from "wasp/entities"`，G-COMPILE 通过（`tsc` 视其为类型导入）、G-WIRING (4) 通过（其禁令只针对 `playwright` import）、C-28 按字面也通过，但 W-23 的加载实验与 G-RENDER 的脚本 import 会以 `ERR_MODULE_NOT_FOUND` 失败——失败点距成因很远，R-03 提到的「改换加载方式」会成为错误的排查方向。
- **建议修正**：C-28 改为「……`import type` 不受此限，且**必须**写成语句级 `import type { … } from "…"`；**禁止**内联形态 `import { type … } from "…"`——后者在 Node 原生类型剥离下只擦除说明符而保留 import 语句，会使模块在运行时解析该说明符（实测见 §1.3）」。同时把该实测补入 §1.3 实验记录（或新增 E-K），使其成为有代码锚点的现状断言。顺带修掉同句的措辞瑕疵：「允许的 import **穷举**为裸说明符 `playwright`、`@ffmpeg-installer/ffmpeg` 与 `node:` 前缀的内置模块」之后紧接一条未纳入该枚举的 `import type` 例外，违反 §写作规则 4 的穷举纪律——把 `import type` 显式列为第四项例外即可。
- **修复验证标准**：(1) C-28 正文出现「语句级」限定与对内联形态的显式禁止；(2) §1.3 含该实测的命令与输出；(3) 新增一条 G-WIRING 检查项，或在 W-23 的证据要求中加入「对 `videoRender.ts` / `videoTranscode.ts` / `renderMutex.ts` 断言不出现 `import {` 与 `type` 同现于同一 import 语句的形态」——W-23 的三次实跑输出本身即可作为回归判据（注入内联形态后实跑必现 `ERR_MODULE_NOT_FOUND`）。

#### F-05 — C-61 与 C-65 对「入仓」与「写库」的先后顺序给出互相排斥的预设，成功路径的写入顺序未被规定

- **位置锚点**：C-61、C-65。
- **被违反的依据**：§设计文档规范 二.4「每条原子、单一陈述、**可验证**」；两条款互相矛盾。
- **证据**：
  - C-61 的资料性说明预设「先入仓、后写库」：「**写入任务行失败时产物仍留在仓中**直至按 C-62 过期或被驱逐，该残留不可下载（C-17 要求状态非 `succeeded` 即 404），故无需补偿」（`docs/animation-video-export.md:342`）。这段话只在 put 先于 update 时才可能发生。
  - C-65 要求 job 的每次写入都是围栏 `updateMany`，受影响行数为 0 时「**必须**立即放弃本次运行并正常返回；放弃分支**禁止**抛出异常、**禁止写入产物仓**、……」（`:317`）。
  - 二者叠加即自相矛盾：成功路径按 C-61 的顺序先把字节 put 进仓，再执行围栏 `updateMany`；此刻若返回 0 行（用户已重新发起、C-64 递增了 `runEpoch`），job 进入放弃分支，而「禁止写入产物仓」**已经**被违反——这条禁令在该顺序下不可满足，实现者无从遵守。
  - 反过来若采用「先围栏写库、后入仓」，C-65 可满足，且反向残留窗口（任务行 `succeeded` 而仓中暂无字节）已被 C-17 第四种情况（「产物仓中不存在该 `taskId` 的产物」）与 C-63（「产物可用性的唯一权威必须是产物仓的取出结果」）覆盖——即该顺序在设计上是安全的，但 C-61 的说明文字与之冲突。
  - 顺序未被任何条款规定，两种实现都能通过全部门禁（G-UNIT (b)(7) 只测产物仓自身的状态机，G-WIRING (15) 只测 `updateMany` 的参数构造来源）。
- **建议修正**：在 C-65 或 C-61 之一（建议 C-65，它是围栏语义的定义处）明确规定成功路径的写入顺序为「**先**执行围栏 `updateMany` 置 `succeeded`，**受影响行数为 1 之后**才 put 入产物仓」，并说明理由（唯有该顺序使放弃分支的「禁止写入产物仓」可满足；反向窗口由 C-17 第四种情况与 C-63 兜住）。同步改写 C-61 的那句资料性说明——把「写入任务行失败时产物仍留在仓中」改为描述新顺序下的实际残留形态，并保留 C-61 关于「`expiresAt` 与 `artifactExpiresAt` 取同一个变量」的要求（该要求与顺序无关：先算出该值，再分别用于写库与入仓）。
- **修复验证标准**：(1) C-65（或 C-61）出现对成功路径写入顺序的显式规定，且 C-61 的残留说明与之一致，两处不再出现互斥预设；(2) 新增 G-WIRING 检查项【`videoExportJob.ts`】断言对产物仓 put 的调用点位于置 `succeeded` 的 `updateMany` 的成功分支内（AST：put 调用节点的祖先链须经过该分支），或在 A-05 的围栏用例中追加「令旧 `runEpoch` 的作业跑完成功路径，断言产物仓中不出现该 `taskId` 的项」；(3) C-61 / C-65 的矩阵行与新落点一致。

#### F-06 — C-19 未定义两种拒绝同时成立时的优先级，使 G-UNIT (b)(2) 强制要求的 `{admit, rejection}` 期望值在该格子无设计侧预言机

- **位置锚点**：C-19。
- **被违反的依据**：§设计文档规范 二.4「每条原子、单一陈述、可验证」；G-UNIT (b)(2) 要求「`decideExportAdmission` 的期望值**必须**是 `{ admit, rejection }` 二元组」。
- **证据**：
  - C-19（`docs/animation-video-export.md:313`）把 `rejection` 穷举为三值，并分别给出条件：`"duplicateInFlight"`（该动画自身已有按 C-06 判定为未过期的在飞任务，即 `canRequestExport` 为假）、`"tooManyInFlight"`（`inFlightCount >= max`）。
  - 两个条件**可以同时为真**且这是常见情形：`MAX_INFLIGHT_EXPORTS_PER_USER = 2`（C-52），用户有两个在飞任务、其中一个正是本次请求的动画 → `canRequestExport` 为假 **且** `inFlightCount >= max`。C-19 未规定此时返回哪个值。
  - 该缺口直接落在门禁上：G-UNIT (b)(2) 强制期望值为二元组（并说明「只断言 `admit` 对『两种拒绝是否被区分』零判别力」），且要求 pairwise 覆盖数组喂表驱动用例。pairwise 表必然生成「重复 ∧ 超限」这一格，而设计侧没有期望值可填。实现轮只能自行选定并把测试期望对齐实现——这恰是 G-UNIT (c) 列出的无效证据「就地调整期望值使失败用例转绿」的近邻形态，且两个 HTTP 状态码不同（409 / 429）意味着用户看到的处置建议也不同。
  - 附：C-19 的条件书写顺序不构成隐含优先级——条款把三值写成「取值**穷举**」的并列枚举，而非有序判定链。
- **建议修正**：在 C-19 中显式规定优先级并给出理由，建议 `duplicateInFlight` 优先（该拒绝携带更具体的用户处置：本动画已有在飞任务，等待或等其过期即可；而 `tooManyInFlight` 的「减少并发」建议在此情形下会误导用户去取消其它任务）。措辞需落成可判定形态，例如「两个条件同时成立时**必须**返回 `duplicateInFlight`」。
- **修复验证标准**：(1) C-19 含该优先级句；(2) G-UNIT (b)(2) 的边界值清单追加「重复 ∧ 超限」这一格，并要求对其断言 `rejection === "duplicateInFlight"`；(3) 对该用例做 mutation check——把实现的判定顺序对调后该用例必须变红。

#### F-07 — G-RENDER (9) 的临时文件采样窗口只覆盖成功路径，不覆盖 C-03 明文要求的「异常路径亦然」

- **位置锚点**：G-RENDER (b) 断言 (9)；C-03。
- **被违反的依据**：C-03「渲染与转码过程中产生的临时文件……**必须**在读入内存后于 `finally` 分支删除，**异常路径亦然**」（`docs/animation-video-export.md:274`）；§评审与裁决协议 审查维度 5。
- **证据**：
  - 断言 (9) 把采样区间定为「**断言 (2) 的渲染调用之前**取 `os.tmpdir()` 基线 → **本项转码返回之后**取终值，二者之差为 0」（`:65`）。断言 (2) 是正常录制、(9) 是正常转码，故该窗口内只发生**成功路径**的渲染与转码。
  - C-03 的禁令同时覆盖异常路径，而异常路径恰恰是最易泄漏的：断言 (11)（R2-F05 新增）以 200 ms 的剩余预算调用 `videoRender.ts` 使其中止，断言 (10) 令 ffmpeg 非 0 退出使转码抛错。这两项都在 (9) 的窗口之外，且它们各自的断言项只覆盖「抛出可被 C-12 映射的错误」「无残留 Chromium 子进程」「挂钟耗时显著小于录制窗口」——**没有一项**检查临时文件。
  - 后果：`videoRender.ts` 在超时中止分支忘写 `finally` 删除（或在 `browserContext.close()` 之前就抛出，使 Playwright 的 `recordVideo` 中间文件留在 tmpdir 下），G-RENDER 全绿。C-03 的矩阵行把 `G-RENDER (9)` 列为其运行时证据，A-09 也据此断言「G-RENDER (9) 的临时文件计数差为 0」，二者都覆盖不到该分支。
  - 注：R2-F11 已修过一次同类问题（把窗口从「仅转码前后两点」扩到「渲染之前」），G-RENDER (c) 亦已把「以『仅转码前后两点』的采样充当 C-03 渲染侧清理的证据」列为无效证据。本 finding 是同一轴上剩余的一段——成功/异常轴，而非渲染/转码轴。
- **建议修正**：断言 (10) 与 (11) 各自追加一个临时文件计数子项：在该异常路径调用**之前**取基线、在其抛出被捕获**之后**取终值，二者之差为 0；或等价地把 (9) 的采样窗口扩为「(2) 的渲染调用之前 → 全部断言（含 (10)(11)）执行完毕之后」，并在 (c) 中把「只在成功路径两端取样」列为对 C-03 异常路径的无效证据。前者定位更精确，建议采前者。
- **修复验证标准**：(1) 断言 (10)(11) 的文字含各自的临时文件计数子项及其采样端点；(2) W-18 的判别力实证清单相应增加两条，注入形态为「删除超时中止分支 / 转码失败分支的 `finally` 清理后门禁变红」；(3) C-03 的矩阵行与 A-09 引用的落点更新为覆盖异常路径后的断言编号。

#### F-08 — 同一动画的并发首次发起会以 Prisma P2002 落到 HTTP 500，而非 C-19 规定的 409

- **位置锚点**：C-19、C-64、C-02。
- **被违反的依据**：附代码事实（`template/app/src/ai-animation/AiAnimationPage.tsx:152-174` 的历史列表项无在飞禁用）；C-19「两种拒绝的 HTTP 状态码**必须**不同」所隐含的「重复发起必落 409」；Task 1 正文 2（用户能看到状态进展，而非 500）。
- **证据**：
  - C-02 给 `VideoExportTask.animationId` 加 `@unique`（一动画至多一任务），C-64 因此规定 `submit` 只能是同一行的 `upsert`（`docs/animation-video-export.md:281`）。
  - 准入判定 `decideExportAdmission({ inFlightCount, existingTask, now })` 的输入是**读**出来的快照。两个并发的首次发起请求都读到「该动画无任务、`inFlightCount = 0`」→ 都 `admit` → 都走 `upsert` 的 `create` 分支 → 后到者在 `animationId` 唯一约束上得到 P2002。
  - 该异常发生在 action 内，不在 job 内：C-12 的 `toReadableFailureReason` 是失败原因的映射（其枚举面向渲染/转码失败），C-10 约束的是 job 函数的抛出行为。action 内的 P2002 无人接管，最终以 500 返回给用户。
  - 触发成本极低：`AiAnimationPage.tsx` 的历史列表项当前只有一个 `Replay` 按钮、无任何在飞禁用逻辑；C-46 规定要新增导出入口与格式选择控件，但**未**要求在请求在飞期间禁用该入口。双击即可复现。
  - 设计侧对竞态的既有处理是 C-65 的 `runEpoch` 围栏，那解决的是「job 与新 submit 交错」，不解决「两个 submit 交错」。
- **建议修正**：在 C-19 或 C-64 增补一句：`upsert` 因唯一约束冲突（Prisma `P2002`）失败时**必须**按 `duplicateInFlight` 处理并返回其状态码，**禁止**向客户端透出该错误或以 500 结束；理由写明「准入判定基于读快照，唯一约束是该判定的最终仲裁者」。另建议 C-46 追加「导出请求在飞期间必须禁用该动画的导出入口」，作为第一道防线（但不得替代前一句——禁用仅减少概率）。
- **修复验证标准**：(1) C-19 / C-64 含该 P2002 映射句；(2) A-05（人工，需真实数据库）追加一条用例：对同一动画近乎同时发起两次首次导出，断言其中一次返回 409、另一次成功，且**无** 500；(3) 若 C-46 采纳禁用要求，G-CLIENT 第 ① 层的状态 × 观测矩阵增加「请求在飞时导出入口为 disabled」格子并做 mutation check。

#### F-09 — A-06 声称 C-33 满足，但其列出的可观测项不观测那三个响应头中的任何一个

- **位置锚点**：A-06；C-33。
- **被违反的依据**：§评审与裁决协议 审查维度 5「判定强度与声明类型不匹配」。
- **证据**：
  - C-33 要求成功响应的头包含 `Content-Type`（按 `EXPORT_FORMAT_SPECS[format].mimeType` 查表）、`Content-Disposition: attachment; filename="animation-<taskId>.<fileExtension>"`、`Cache-Control: private, no-store`，且「三个头的取值**必须**按 C-58 查表得到」（`docs/animation-video-export.md:349`）。
  - 矩阵为 C-33 挂 `G-CLIENT`。G-CLIENT 的两层缝分别打在 `./videoDownloadRequest` 与 `wasp/client/api` 上（`:64`），两层都在客户端、都把真实响应 mock 掉，因此不存在可供断言的响应头——G-CLIENT 对 C-33 判别力为零。（此处与 Backlog B-13 记录的「G-CLIENT 缺 C-33」是同一现象的不同侧面；B-13 处置的是 (a) 列簿记，本 finding 处置的是 A-06 的可观测项，二者动作不同。）
  - 于是 C-33 的实质承载者只剩 A-06（人工验收，其条款清单确实含 C-33）。但 A-06 的可观测项为「四态在界面上可区分，格式可选，**成功态可下载出可播放的文件**，过期态展示……失败态展示……」。三个头一个都没被观测：把 MP4 以 `Content-Type: video/webm` 送出，因 `Content-Disposition: attachment` 触发的是文件下载而非浏览器内嵌播放，落盘文件仍可播放，A-06 照样通过；`Cache-Control: private, no-store` 缺失更是完全不可见（其缺失意味着视频可能被中间缓存留存，与 Task 1 正文 6「不做持久保存」的意图相悖）。
  - 补充核对：G-WIRING (9) 也接不住——它禁止的是字符串字面量 `"webm"` / `"mp4"`，而 `"video/mp4"`、`".mp4"` 是不同的字面量，硬编码响应头不会被它检出。
- **建议修正**：A-06 的可观测项中把「可下载出可播放的文件」细化为「以浏览器开发者工具或 `curl -D-` 记录下载响应的三个头，逐字核对 `Content-Type`、`Content-Disposition`（含 `filename` 的扩展名）、`Cache-Control`，并对 `webm` / `mp4` 各做一次以确认取值随格式变化」。若希望降低人工负担，可并行新增一条 G-WIRING 检查项【`videoDownloadApi.ts`】：`Content-Type` 与 `Content-Disposition` 中的扩展名**必须**为对 `EXPORT_FORMAT_SPECS` 的下标访问结果，禁止其它形态——但那只覆盖取值来源，头是否真被设置仍需人工，故两者宜并行。
- **修复验证标准**：(1) A-06 的可观测项逐字列出三个头名，且要求两种格式各做一次；(2) C-33 的矩阵「完成纪律」列不再单挂 G-CLIENT（改挂新增的 G-WIRING 检查项，或明确标注其自动化面为空、由 A-06 承担）；(3) 若采纳 G-WIRING 落点，W-19 增加对应注入实证（把 `Content-Type` 改为硬编码字符串后变红）。

### p3（非阻塞建议或观察）

#### F-10 — C-48 判定 `package-lock.json.diff` 不变在机械上成立，但由此产生的「派生站点 `package.json` 含新依赖而其 lockfile 不含」这一后果未被登记

- **位置锚点**：C-48；§1.4。
- **被违反的依据**：技术目标 4（派生项目可再生）；§设计文档规范 二.1（现状断言须附代码锚点）。
- **证据**：
  - C-48 把 `opensaas-sh/app_diff/package-lock.json.diff` 列为「不因本方案改动而变化」，理由是「base 侧为 `/dev/null`，内容只取决于 `opensaas-sh/app/package-lock.json`」（`docs/animation-video-export.md:376`）。该理由经核对成立：该 `.diff` 的头为 `--- template/app/package-lock.json` / `+++ opensaas-sh/app/package-lock.json` / `@@ -0,0 +1,8632 @@`，即 `template/app` 侧无 lockfile，整份产物是派生侧的全文；`grep -E "playwright|ffmpeg"` 在其中只有两处 `@vitest/browser-playwright`（无关）。
  - 但 `opensaas-sh/app_diff/package.json.diff` 是**增量** diff（首个 hunk `@@ -5,14 +5,19 @@`），派生侧的 `dependencies` 直接继承 `template/app/package.json`。C-40 / C-41 往后者加入 `playwright` 与 `@ffmpeg-installer/ffmpeg` 后，派生站点的 `package.json` 会含这两项，而其随附 lockfile 不含 → 该站点的 `npm ci` 会以 lockfile 与 `package.json` 失配失败。
  - 严重性限定：本仓库的 CI 全部位于 `.github/workflows-disabled/`（无 `.github/workflows/`），没有任何在跑的流水线对 `opensaas-sh/app` 执行 `npm ci`；G-SYNC 的 `patch.sh` / `diff.sh` 也不执行 npm 安装，故本方案不会使任何门禁变红。影响面是派生站点使用者的首次安装体验。
  - 因此这是**登记缺失**而非条款错误：C-48 的判定正确，缺的是对后果的记录。
- **建议修正**：不改 C-48 的判定（改了会引入一条实施轮无法完成的 8632 行产物重生成要求），而是新增一条 Backlog：本方案给 `template/app/package.json` 新增两项 `dependencies` 后，`opensaas-sh/app/package-lock.json` 与其 `package.json` 失配，该站点的 `npm ci` 需人工重生成 lockfile；`template-test` 侧不受影响（其 base 来自 `wasp new -t saas`，同 B-07）。并在 §1.4 补一句现状说明与上述锚点。
- **修复验证标准**：Backlog 中存在该条目，且其表述含「`package-lock.json.diff` 为整文件 diff、`package.json.diff` 为增量 diff」这一区别，以及「当前无在跑 CI 对该站点执行 `npm ci`」这一限定。

#### F-11 — C-45 的「改动**穷举**为『新增两个导出』」在字面上不可成立

- **位置锚点**：C-45。
- **被违反的依据**：§设计文档规范 三.4「『纯 X』『禁止一切 Y』类绝对措辞必须显式枚举例外，不得留待读者推断」；二.4「可验证」。
- **证据**：C-45 写「对 `src/ai-animation/operations.ts` 的改动**穷举**为『新增 `requestVideoExport` 与 `getVideoExportTasks` 两个导出』」（`docs/animation-video-export.md:359`）。这两个导出必然需要新增 import 行（至少 `videoExportOwnership.ts` 的构造器、`videoExportAdmission.ts` 的准入判定、`videoExportFormat.ts` 的 `isExportFormat`——分别由 C-14、C-19、C-57 强制），以及 Wasp 生成的操作类型导入。因此「穷举为两个导出」按字面读是假的，实现轮要么违反字面、要么把 import 写进别处（更糟）。
- **建议修正**：改为「……改动**穷举**为两项：(1) 新增 `requestVideoExport` 与 `getVideoExportTasks` 两个导出；(2) 为上述两个导出所需的 import 语句。既有导出的签名与实现、以及既有 import 行**禁止**改动」。
- **修复验证标准**：C-45 的枚举含 import 一项，且措辞把「既有 import 行禁止改动」与「允许新增 import 行」分开陈述。

#### F-12 — G-RENDER (9) 以整个 `os.tmpdir()` 为采样域（观察项，本机未观测到抖动）

- **位置锚点**：G-RENDER (b) 断言 (9)。
- **被违反的依据**：无条款被违反；本项为对判别力稳健性的观察。
- **证据**：断言 (9) 的采样对象是 `os.tmpdir()` 全域。本机 `os.tmpdir()` = `/var/folders/f6/r83yddpn0wvftcfn57z_b8440000gn/T`，实测条目数为 3920；空闲 8 秒后复测仍为 3920（delta 0）。即在空闲机器上未观测到无关抖动，**「差为 0」的判据本身可用**，「该采样必然 flaky」的猜想不成立。仅存的观察是：判据的分母是一个 3920 条目的共享目录，在门禁与其它进程并发运行的环境（本机开发时的构建、编辑器、其它测试）下，一次无关的临时文件创建/删除即可使判据变红或变绿，且该假阳/假阴与被测代码无关。
- **建议修正**（可不采纳）：由 `videoRender.ts` / `videoTranscode.ts` 接受一个由调用方传入的临时目录根（与 C-28 的「全部参数由调用方以函数入参传入」一致），G-RENDER 传入一个本次运行专属的空目录并对其取样；判据从「共享目录条目数之差为 0」收紧为「专属目录在两次调用后为空」。代价是 Playwright 的 `recordVideo.dir` 与 ffmpeg 的输出路径都需从入参派生，新增一个参数面。
- **修复验证标准**：若采纳，断言 (9) 的采样对象为脚本本次运行创建的专属目录，判据为「该目录为空」，且 `videoRender.ts` / `videoTranscode.ts` 的入参含该目录根并在 C-26 或 C-28 处登记。若不采纳，裁决记录中记为驳回并说明理由（本机实测 delta 为 0，判据可用）。

---

## 三、分级统计

| 级别 | 条数 | finding ID |
|---|---|---|
| p0 | 0 | — |
| p1 | 3 | F-01、F-02、F-03 |
| p2 | 6 | F-04、F-05、F-06、F-07、F-08、F-09 |
| p3 | 3 | F-10、F-11、F-12 |
| **finding 合计** | **12** | |
| 结构违规（不分级） | 3 | S-01、S-02、S-03 |

五字段完整性：F-01 ~ F-12 均含位置锚点、被违反的依据、证据、建议修正、修复验证标准五项，无因字段不全而被限定为 p3 的条目（F-10 ~ F-12 的 p3 定级出于后果，非字段缺失）。

### 本轮明确核对后**未**形成 finding 的项（供裁决轮避免重复论证）

- **机械结构检查全部通过**：头部四小节齐全且依次出现，字段完整（S-01 是 (d) 取值与表头字段名问题，不是缺字段）；正文 §1 ~ §7 依规范顺序；`C-01` ~ `C-65` 各定义恰一次（`grep -c` = 65、`uniq -d` 空、与 `seq -f "C-%02g" 1 65` 逐项相等）；追溯矩阵行集合与条款定义集合**逐项相等**（两侧排序后 `diff` 无输出）；`W-01` ~ `W-30` 无重复；文档内条款/工作项/门禁/验收引用未发现悬空。
- **算术与不变量复核成立**：C-55 的 `120000 + 10 × 2^(3−1) × 1000 = 160000 < 300000`；C-21 的 `120000 < 5 × 60000`；C-11 的 `3 ≥ 3`；C-62 的 `8 × 8000000 = 64000000 ≤ 64000000`。
- **框架可行性复核成立，不构成 finding**：`api("GET", …, { auth: true, entities: [...] })` 可在 feature 级 `*.wasp.ts` 声明并在 handler 拿到 `context.entities`（C-32 / C-37）；`useQuery` 第二参数接受 `refetchInterval`（C-47；`AiAnimationPage.tsx:30` 当前未传选项对象，补传属纯增量改动，与 C-45 第三句不冲突）；Prisma 5.19.1 的 extendedWhereUnique 已 GA，故 `upsert` 的 `where` 可同时含 `animationId` 与 `userId`（C-14 第 6 项 / C-64 类型合法）；`updateMany` 支持 `{ increment: 1 }`（C-55 / C-64）。
- **已在 Backlog 登记、本轮不复提**：矩阵「完成纪律」列与门禁 (a) 列的单向不一致（B-13；F-03 与 F-09 只处置其中「即使补列也无判别力」的两处实质缺口，处置动作与 B-13 不同）；`—（门禁自证）` 记法（B-08，本文档仅 C-48 与 C-53 使用，用法与 §6 表头说明一致）；产物仓随进程消亡（B-01）、驱逐尚未取走的产物（B-10）、ffmpeg 许可（B-07）。
- **已核对并排除的候选**：设计文档本身无需 prettier 干净（`.prettierignore` 已忽略 `docs/`、`prompt/`、`skill/`、`AGENTS.md`）；G-GUARD (3) 的 `:any` 空格规避（G-PRETTIER 每轮必跑，会把 `:any` 规范化为 `: any`）；C-17 的四情况一致 404 已由 A-05 显式承担；门禁脚本落在 `tools/` 不违反代码职责（既有先例 `tools/check-wiring.mjs`，且 C-44 末句已明确门禁脚本不属生产代码）。
