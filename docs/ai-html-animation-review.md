# 评审记录：AI HTML 动画生成

评审对象：`docs/ai-html-animation.md`（`round: 0/20`，41 条规范性条款、19 个工作项、9 条完成纪律）。
评审基准：`prompt/ai-html-animation.md`（Task 1 正文、设计文档规范、评审与裁决协议）、`AGENTS.md`、`skill/testing/test-design-methodology.md`、`prompt/skill/project-principles.md` 所述规范，以及本仓库实跑可验证的代码事实。
独立性：本轮在完成全部 finding 前未读取 `docs/ai-html-animation-adjudication.md` 与本文件的既有内容。凡触及代码状态的结论均由本轮亲自实跑复核，命令与输出见各 finding「证据」字段。

---

## 一、结构违规清单（不分级，由裁决轮无条件修复）

机械项复核先行说明（均**通过**，不构成违规，列出以免裁决轮重复核对）：头部四小节齐全且次序正确（进度账本 / 完成纪律 / Backlog / 争议项）；正文七节次序与规范一致；`C-01`~`C-41` 定义 41 条、无重复定义、无悬空引用；`W-01`~`W-19` 唯一、无悬空；`A-01`~`A-09`、`B-01`~`B-14`、`D-01`~`D-08`、`R-01`~`R-04` 引用全部可解析；追溯矩阵覆盖全部 41 条条款；文档未引用任何 review finding 编号。

- **S-01｜追溯矩阵「验收」列与 §7 验收项的条款清单双向不一致（引用不一致，机械可检）**
  矩阵行给出的 A-xx 中，有 5 条在对应 A-xx 的条款清单里找不到自己：

  | 矩阵行 | 矩阵「验收」列 | 该 A-xx 实际列出的条款 | 缺失方向 |
  |---|---|---|---|
  | C-24（:260） | A-03、A-04 | A-03=C-07~C-10、C-35~C-37；A-04=C-12、C-13、C-18、C-26、C-32、C-33、C-34 | C-24 在**两处**均缺 |
  | C-25（:261） | A-08、A-02 | A-08 含 C-25 ✓；A-02=C-04、C-05、C-06、C-21 | C-25 在 A-02 缺 |
  | C-28（:264） | A-05、A-07 | A-05 含 C-28 ✓；A-07=C-11、C-12 | C-28 在 A-07 缺 |
  | C-38（:274） | A-03、A-04 | 同 C-24 行 | C-38 在**两处**均缺 |
  | C-39（:275） | A-03、A-04 | 同 C-24 行 | C-39 在**两处**均缺 |

  违反「入口自检 1：文档内引用全部可解析」与规范 §二 6（矩阵用于机械检查覆盖缺口——单向可解析、反向不成立时该机械检查失效）。修复取向二选一并保持全表统一：或在 A-02/A-03/A-04/A-07 的条款清单中补齐这 5 条，或删去矩阵中不成立的那一侧引用。

- **S-02｜完成纪律条目内复述规范性条款语义（重复陈述）**
  规范 §三 1 规定「任何约束仅在其规范性条款处完整陈述一次；工作项、纪律条目、验收、风险等位置只引用条款 ID。同一约束的重复陈述视为结构违规」。当前 G-UNIT (b)（:50）整段复述了条款语义而非引用，至少包括：C-37 的保真性（「去围栏输出必须与输入按 C-07 剥离围栏后的文本逐字相等——即输出恒为输入的连续子串，该函数只删围栏、不改写也不追加正文」）、C-31 的落库侧/注入侧分工与其「禁止写成无条件形式」的理由、C-06「允许模型产出自带 CSP meta 的自包含文档」这一许可。同类复述亦见 R-03（:293）——规范 §二 7 要求风险节「仅引用条款 ID，不复述条款内容」，而 R-03 复述了 C-25 的排除面（「C-25 显式排除的自身导航路径……可产生一次外部网络请求」）与其接受理由。
  修复取向：门禁 (b) 保留可复跑命令与判定形态（这是纪律条目的必需字段），把「不变量的语义内容」改为条款 ID 引用（如「预言机须逐条覆盖 C-37、C-29、C-31 的落库侧」）；若某语义在条款处尚不完整（如 C-31 的条件式形态），应补进条款而非留在门禁表。R-03 同法收敛为条款 ID 引用。

---

## 二、Finding 列表

### F-01（p1，维度 5：完成纪律质量缺陷——判定强度与声明类型不匹配）
G-LINT / G-PRETTIER 各自 (c) 点名的绕过手段「把 C-41 枚举之外的路径加入 `eslint.config.js` 的 `ignores` / `.prettierignore`」，在整个门禁集合中**没有任何命令能检出**；发生该绕过时，负责检出它的那两条门禁恰恰转绿。

- **位置锚点**：完成纪律 G-LINT (b)(c)（:45）、G-PRETTIER (b)(c)（:46）、G-GUARD (a)(b)（:48）与「门禁命令原文」(b)(1)（:59）；C-23（:183）、C-41；追溯矩阵 C-23 行（:259）与 C-41 行（:277）。
- **被违反的依据**：`prompt/ai-html-animation.md`「审查维度 5」（判定强度与声明类型不匹配 / 关键声明无条目覆盖）；设计文档规范 §一 2「无法给出可复跑判定方式的表述不得作为纪律条目」；C-23 本身。
- **证据**：(1) G-LINT (b) 全部内容是仓库根 `npm run lint`，G-PRETTIER (b) 是 `npm run prettier:check`；ESLint 与 Prettier 对被 `ignores`/`.prettierignore` 排除的路径不报告，故排除面一旦扩大，两条命令**必然**退出 0——判据与绕过同向，判别力为 0。(2) 唯一做增量差异扫描的 G-GUARD，其 (b)(1) 命令原文（:59）路径集合为 `template/app tools`，仓库根 `eslint.config.js` 与 `.prettierignore` **不在其内**；且 G-GUARD (a) 明确把「`.prettierignore` 排除」委派给 G-PRETTIER，形成闭环委派（A 委派给 B，B 无判据）。(3) 追溯矩阵 :259/:277 与说明 1 声称 C-23、C-41 由 G-LINT/G-PRETTIER「机检覆盖」，与 (1)(2) 不符。(4) W-19 的判别力实证（正例：`template/app/src/` 探针须变红）只在 W-19 那一轮成立，非每轮判据，无法阻止后续轮次把 `template/app/**` 下的路径加进排除面。(5) 本轮实跑仓库根 `npm run lint` 退出码 0，可作绕过前的对照基线。
- **建议修正**：① C-23 的绕过枚举补一类「扩大 lint/prettier 判定面的排除项」；② 在「门禁命令原文」代码块新增 G-GUARD (b)(4)，与 G-ENV (2) 对 `src/env.ts` 的固定基线做法同构：`git diff --exit-code <W19_SHA> -- .prettierignore eslint.config.js`（`<W19_SHA>` 为 W-19 置 closed 时登记的提交 SHA，以固定字面量出现，禁止写成 `HEAD`；W-19 closed 前该条记为不适用），并在 (c) 增列「以 `npm run lint` / `npm run prettier:check` 通过充当本条证据」为无效证据；③ 追溯矩阵 C-23、C-41 行的门禁列同步加上 G-GUARD；④ 在 W-13 的登记项中增加该 `<W19_SHA>` 的登记义务。
- **修复验证标准**：在 `.prettierignore` 追加一行 `template/app/src/ai-animation/**` 并提交后，`npm run lint` 与 `npm run prettier:check` 仍退出 0（证明原有两条门禁无判别力），而新增的 G-GUARD (b)(4) 命令退出非 0；还原该提交后新命令退回 0。该正反两次实跑记入账本（归属 W-13 (1) 的注入实证清单）。

### F-02（p1，维度 5：关键声明无可执行的门禁路径）
G-UNIT (b) 把「属性测试 + 完成定义第 4~6 条」定为判定型套件的强制形态，而第 6 条要求「失败时 seed + **收缩后反例**足以复现」；但 `template/app` 不存在任何具备收缩能力的属性测试库，W-13 的六项环境探针也没有一项负责确立它，同时 G-UNIT (c) 又禁止以逐例枚举替代 (b) 指定的派生方法——实现轮面对的是一个没有合规实现路径的门禁条目。

- **位置锚点**：完成纪律 G-UNIT (b)(1)(c)（:50）；W-13 证据引用第 (1)(3)(4) 项（:25）；W-05、W-15、W-16、W-18 的证据列；追溯矩阵说明 3。
- **被违反的依据**：`skill/testing/test-design-methodology.md` §生成式套件的完成定义 第 2 条（收缩安全的生成）与第 6 条（「失败时 seed + 收缩后反例足以复现」）——G-UNIT (b) 自身逐字引用了第 4~6 条；设计文档规范 §一 2「无法给出可复跑判定方式的表述不得作为纪律条目」；审查维度 5。
- **证据**：(1) `template/app/package.json` 的 `devDependencies` 实读为 `@faker-js/faker` 8.3.1、`@tailwindcss/vite`、`@types/express`、`@types/node`、`@types/react`、`@wasp.sh/spec`、`prisma` 5.19.1、`typescript` 6.0.3、`vite`、`vitest` ^4.0.16——无 `fast-check` 或任何等价库；`@faker-js/faker` 可 `seed()` 但**不提供收缩**，vitest 亦无内建属性测试。(2) G-UNIT (b) 对生成侧的全部要求只写到「输入由**种子化**生成器产出」，文档全文未出现收缩要求的落实方式。(3) W-13（:25）的六项探针中，(3) 只验证「`npm install` 是否成功、jsdom 是否可用」，(4) 只覆盖「DOM 断言匹配器是否需新增 devDependency」，无一项涉及属性测试能力。(4) G-UNIT (c) 明列「以逐例枚举替代 (b) 指定的派生方法」为无效证据，堵死了退回表驱动的出路。三者合取的结果：实现轮只能手写生成器（不满足完成定义 6 的收缩要求）、或擅自新增未登记的 devDependency（改动 `template/app/package.json`，落入 G-SYNC 判定面——该派生同步面已由 B-14 就 DOM 匹配器场景登记，但库的**选型与必要性**本身在文档中无处承载）。
- **建议修正**：① 在 W-13 增列一项探针：「属性测试能力来源核验——确认 (b)(1) 要求的收缩后反例由哪个依赖提供，记录是否需新增 devDependency 及其在 `template/app` 的安装可行性」，并按 additional task 3 第 3 条的口径说明「若结论为需新增依赖则登记为计划外必要工作项，派生同步面见 B-14」；② 在 G-UNIT (b)(1) 把收缩要求写成可判定形态（指明能力来源或指明替代机制），或由人工按变更协议把该处对完成定义的引用范围收窄并写明否因（放宽仅允许人工执行）；③ 若确定引入依赖，同步按 B-14 的取向把 `package.json.diff` / `package-lock.json.diff` 计入 C-22 的受影响产物。
- **修复验证标准**：修订后的文档中，`收缩` 一词同时出现在 G-UNIT (b) 的能力来源说明与 W-13 的探针项两处，且能回答「W-05/W-15/W-16/W-18 的属性套件失败时，账本里记录的反例来自哪个收缩实现」；若结论是引入依赖，则实现轮 W-13 收尾后 `grep -E '"fast-check"' template/app/package.json` 有命中，且 C-22 的受影响产物枚举含 `package.json.diff`。

### F-03（p1，维度 5：关键声明无条目覆盖）
C-23 的绕过手段枚举遗漏 `@ts-expect-error`。它与已列入的 `@ts-ignore` 在抑制类型错误上等效，且在本仓库现有 lint 配置下**合法通过** `npm run lint`，因此 G-LINT、G-COMPILE、G-GUARD 三条门禁对它同时为零判别力。

- **位置锚点**：C-23（:183）；追溯矩阵 C-23 行（:259）；G-LINT (c)（:45）；G-GUARD (a)（:48）；G-COMPILE (b)(c)（:49）。
- **被违反的依据**：C-23 自身的约束意图（`project-principles.md` §写代码 1「禁止用绕过手段使门禁通过」）；设计文档规范 §三 4「『禁止一切 Y』类绝对措辞必须显式枚举例外，不得留待读者推断」；审查维度 5。
- **证据**：(1) C-23 逐字枚举为 `any`、`@ts-ignore`、`eslint-disable`、删除/跳过测试、放宽断言；矩阵 :259 把这四类一一映射到门禁，`@ts-expect-error` 不在其中。(2) 该写法在本仓库**已经存在且合规**：`template/app/src/auth/auth.wasp.ts:46`、`:51`、`:57`、`:63` 均为 `// @ts-expect-error Demo purposes`。(3) `eslint.config.js:25` 使用 `tseslint.configs.recommended`，其 `@typescript-eslint/ban-ts-comment` 对**带描述**的 `ts-expect-error` 默认放行；本轮实跑仓库根 `npm run lint` 退出码 **0**（这 4 处在扫描面内），即 G-LINT 对该写法确无判别力。(4) `tsc --noEmit` 会因该注释静默吞掉其下一行的真实类型错误，故 G-COMPILE (b) 的退出码判定同样失效；而 G-GUARD (b)(1) 的正则只匹配 `eslint-disable`（命令原文 :59），不覆盖 ts 指令。(5) 该写法只能用在**确有**类型错误的行上（无错误时 TS 报 TS2578 未使用指令），故其新增即等价于一次抑制，不存在良性用法歧义。
- **建议修正**：① C-23 的枚举补 `@ts-expect-error`；② 在「门禁命令原文」代码块为 G-GUARD 增一条 (b)(5)：`! ( git diff -U0 <BASELINE_SHA> -- template/app tools | grep -qE "^\+.*@ts-(ignore|expect-error)" )`，并在 G-GUARD (a) 的分工说明中把该类从「由 G-LINT 覆盖」移出（G-LINT 只对 `@ts-ignore` 有效，对带描述的 `@ts-expect-error` 无效）；③ 矩阵 :259 的门禁列同步改为「G-LINT（`any`/`@ts-ignore`）、G-GUARD（`eslint-disable`、新增的 `@ts-ignore`/`@ts-expect-error`、删除/跳过测试）…」；④ 该新增按变更协议注明轮次与动因。
- **修复验证标准**：在 `template/app/src/ai-animation/` 任一新模块中人为写出一处真实类型错误并以 `// @ts-expect-error tmp` 抑制后提交——`npm run lint` 与 G-COMPILE 的两条回退命令仍分别退出 0（证明既有门禁无判别力），新增的 G-GUARD (b)(5) 退出非 0；还原提交后新命令退回 0。两次实跑记入 W-13 (1) 的注入实证清单。

### F-04（p2，维度 4：门禁理由与实跑事实不符，且清理义务不对称）
G-COMPILE (b) 禁用 `npx tsc -b` 所给的理由是「在工作树落盘编译产物……与『门禁不改动工作树』冲突」，但该理由对它**自己规定的回退命令**同样成立：本轮实跑确认 `npx tsc --noEmit -p tsconfig.src.json` 会在工作树写出 `template/app/.wasp/out/user/tsconfig.src.tsbuildinfo`。同时 W-13 (2) 的清理义务只挂在 `tsc -b` 上，回退路径无清理义务。

- **位置锚点**：完成纪律 G-COMPILE (b)（:49）；W-13 证据引用第 (2) 项（:25）；§1「编译门禁最小实验」。
- **被违反的依据**：设计文档规范 §二 1「每条现状断言附代码锚点；未经亲自验证的内容不得陈述为事实」；完成纪律中「门禁不改动工作树」这一自述前提；审查维度 4。
- **证据**：(1) 实跑 `cd template/app && npx tsc --noEmit -p tsconfig.src.json` 后，`find template/app/.wasp -type f` 输出 `template/app/.wasp/out/user/tsconfig.src.tsbuildinfo`（该目录在实跑前不存在，§1 亦记载 `template/app` 无 `.wasp`）。成因是 `tsconfig.src.json` 设 `composite: true` + `outDir: ".wasp/out/user"`，而 `--noEmit` **不**抑制 `.tsbuildinfo` 落盘。(2) 因此 (b) 所述的区分理由不具判别力：真正的区别在**落盘位置的忽略状态**——`template/app/.gitignore` 实读为 `node_modules/` 与 `.wasp/` 两行，故回退命令的产物被忽略、不进 `git status`，而 `tsc -b` 另写的 `template/app/tsconfig.wasp.tsbuildinfo` 位于 `.gitignore` 之外、可见。(3) 对照实跑：`cd template/app && npx tsc --noEmit -p tsconfig.src.json --tsBuildInfoFile /tmp/probe.tsbuildinfo` 之后 `ls -d template/app/.wasp` 报不存在，`/tmp/probe.tsbuildinfo` 为 90,314 字节——即该副作用可被一个参数消除。（两次实跑均因 `template/app` 未安装依赖而以非 0 结束，与本 finding 的落盘结论无关；工作树已复原，实验产生的 `template/app/.wasp` 已删除。）
- **建议修正**：① 把 (b) 中禁用 `tsc -b` 的理由改写为可判别的表述：「`tsc -b` 会在 `.gitignore` 之外落盘 `template/app/tsconfig.wasp.tsbuildinfo`」，并注明回退命令自身的产物落在被忽略的 `.wasp/` 内；② 把回退命令固定为 `npx tsc --noEmit -p tsconfig.src.json --tsBuildInfoFile "$(mktemp -t tsbi)"`，或在 W-13 (2) 的清理义务中同时纳入回退路径的 `.wasp/out/user/`，使「门禁不改动工作树」在两条路径上一致成立。
- **修复验证标准**：在 `template/app` 无 `.wasp` 的初始状态下逐字执行修订后的两条回退命令，随后 `ls -d template/app/.wasp` 报不存在且 `git status --porcelain template/app` 无新增条目；若采纳「保留原命令 + 扩清理义务」的取向，则改为账本中该次实跑记录含清理动作。

### F-05（p3，维度 4：命令可复制性与表内写法不一致）
G-COMPILE (b) 的两条回退命令未带工作目录前缀，逐字复制到仓库根执行会失败；而同表其它门禁（G-LINT、G-PRETTIER、G-UNIT、G-CLIENT、G-WIRING、G-SYNC）均给出可从仓库根直接复制的完整命令。

- **位置锚点**：完成纪律 G-COMPILE (b)（:49）。
- **被违反的依据**：设计文档规范 §一 2「(b) 可复跑的门禁命令」；文档自述的「可从文档源码**逐字复制**执行」标准（:55）。
- **证据**：本轮在仓库根实跑 `npx tsc --noEmit -p tsconfig.src.json` → `error TS5058: The specified path does not exist: 'tsconfig.src.json'`。门禁本体写作 `cd template/app && wasp build`，回退句写作「回退为**两条命令均须退出码 0**：`npx tsc …` 与 `npx tsc …`」，`cd` 只能靠上下文推断。附带一项：§1「编译门禁最小实验」所用的 TypeScript 是仓库根安装的版本，与 `template/app/package.json` 声明的 `typescript 6.0.3` 并非同一版本，依赖就绪后的复核（W-13 (2)）宜显式记录所用 `npx tsc --version`。
- **建议修正**：把两条回退命令各自补全为 `cd template/app && npx tsc --noEmit -p tsconfig.src.json …`；在 W-13 (2) 的记录项中增列 `npx tsc --version` 的输出。
- **修复验证标准**：从文档源码逐字复制修订后的两条命令粘贴到仓库根执行，不再出现 TS5058；退出码与账本记录的成因一致。

---

## 三、分级统计

| severity | 条数 | finding |
|---|---|---|
| p0 | 0 | — |
| p1 | 3 | F-01、F-02、F-03 |
| p2 | 1 | F-04 |
| p3 | 1 | F-05 |
| 合计 | 5 | — |

结构违规：2 条（S-01、S-02），不参与分级。

说明：本轮 3 条 p1 全部属审查维度 5（完成纪律质量缺陷），共同模式是「条款或门禁 (c) 用自然语言点名了一类绕过、或引用了一项方法学要求，但没有任何 (b) 命令能在该情形下变红」——即声明的判定强度高于实际可机检强度。条款本体（C-01~C-41）、§3 决策记录 D-01~D-08 的取舍、以及 B-01~B-14 已登记的非阻塞项，本轮复核未发现新的正确性缺陷，未重复提出。§1 的代码锚点（`demo-ai-app/operations.ts:18/27/31/38/51/59-66/76-96/101-104`、`user/AccountPage.tsx:187-192`、`schema.prisma:23/31`、`NavBar/constants.ts`、`user/constants.ts`、`tools/dope.sh:11-13/20-31/136/195-200`、`template-test/app_diff` 文件枚举、`process.env` 基线、根 `.gitignore`/`.prettierignore`/`eslint.config.js` 内容、e2e spec 无导航断言）经本轮逐项复核全部属实；C-33 的「无余项」自检亦经实跑 `grep -rn "SubscriptionStatus\.\(Active\|CancelAtPeriodEnd\)" template/app/src` 复核为真（15 处命中全部有归属）。
