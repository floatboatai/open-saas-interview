# Open SaaS Interview

本仓库二次开发的领域词表。含多个功能面时按小节分组。

## Prompt 优化器

独立功能：用户提交原始 Prompt，系统改写并多维度评分，展示优化前后对比。不负责后续模型生成或日程规划，也不负责 HTML 动画生成。

**原始 Prompt（Original Prompt）**：
用户提交的、尚未改写的那段文本。
_Avoid_: 输入、草稿、query（除非特指检索）

**优化 Prompt（Optimized Prompt）**：
对原始 Prompt 改写后的结果，目标是在各评分维度上更优、更适合交给模型执行。
_Avoid_: 新 Prompt、最终 Prompt、rewrite 结果（对外文案用「优化 Prompt」）

**改写（Rewrite）**：
把原始 Prompt 变成优化 Prompt 的过程；输出语言与原始 Prompt 保持一致。
_Avoid_: 润色、翻译、扩写（除非产品明确只做其中一种）

**维度评语（Dimension Rationale）**：
某一评分维度对应的一句短理由，解释该分数依据；原始与优化两侧每个维度都有。
_Avoid_: 长文分析、建议清单（评语不是改写本身）

**评分（Score）**：
按固定维度给出的量化结果（1–10 整数），并附维度评语；优化前后各评一次，用于对比。
_Avoid_: 等级、星级（除非刻度改成星级）

**清晰度（Clarity）**：
表述是否清楚、歧义是否少。

**具体性（Specificity）**：
目标、对象、范围是否具体，而非空泛。

**约束完整性（Constraints）**：
格式、边界、禁止项、成功标准等约束是否齐全。

**可执行性（Actionability）**：
模型能否据此直接行动，而少靠猜测补全。

**综合分（Overall Score）**：
由上述维度汇总得到的单一分数，便于一眼对比优化前后。
_Avoid_: 总分（可作口语，文档与代码优先 Overall Score / 综合分）

**优化结果（Optimization Result）**：
一次改写 + 原始与优化 Prompt **两侧**同维度评分（每维含分数与维度评语）+ 综合分，供对比展示。不持久保存；以当前页展示为准。
_Avoid_: 报告、分析结果、历史记录（本功能不做历史）

**优化（Optimize）**：
用户发起的一次完整动作：对原始 Prompt 做改写，并对原始与优化两侧评分，得到优化结果。属需登录且计入产品 AI 额度的操作（规则同 AI Scheduler）。产品入口名称：**Prompt 优化器**。
_Avoid_: 生成、分析、润色按钮文案混用

## AI HTML 动画

独立功能：用户提交 Prompt，系统生成可预览的自包含 HTML 动画，并保存记录。与 Prompt 优化器无数据承接关系，仅入口并列。

**动画 Prompt（Animation Prompt）**：
用户为生成 HTML 动画而提交的那段文本。
_Avoid_: 原始 Prompt（那是优化器术语）、query

**HTML 动画（HTML Animation）**：
一份自包含的 HTML 文档，仅使用内联 CSS / `@keyframes` 实现动画；禁止 `<script>` 与外链资源。可在沙箱预览中播放。
_Avoid_: 视频、GIF、snippet 片段、依赖外链或 JS 的页面

**动画记录（Animation Record）**：
一次成功生成后持久保存的实体，至少包含：所属用户、动画 Prompt、自动生成的短标题、HTML 动画正文、创建时间。用户可预览、可删除，第一版不可改标题/备注。
_Avoid_: GptResponse（日程功能的通用响应表）、历史（口语可，正式用动画记录）

**动画标题（Animation Title）**：
生成时由模型产出的短标题，用于列表扫读；不由用户手填。
_Avoid_: name、filename

**生成（Generate Animation）**：
用户发起的动作：根据动画 Prompt 产出 HTML 动画并写入动画记录。成功后在同页立即预览，并展示可回看的记录列表。属需登录且计入产品 AI 额度的操作（规则同 AI Scheduler / Prompt 优化器）。产品入口名称：**HTML 动画**。客户端对该请求单独使用约 **5 分钟**超时（不沿用默认短超时），避免模型较慢时前端先报错、后端仍落库扣费。
_Avoid_: 优化、导出、渲染（渲染指预览展示，不是生成本身）

**预览（Preview）**：
在页面中以沙箱方式展示某份 HTML 动画（例如 iframe），不修改动画记录内容。
_Avoid_: 播放器、打开新标签（除非产品明确外链打开）

**视频导出（Video Export）**：
用户针对自己拥有的某条动画记录主动发起的动作：在预览旁选择导出格式与预设录制参数后，将其中的 HTML 动画在后台转为静音视频文件，完成后提供下载。需登录；不扣除 AI credit。不在 HTML 生成成功时自动开始。入口在 HTML 动画页（选中记录后），不另开顶层导航。
_Avoid_: 渲染（易与预览混淆）、转码（偏实现）、导出（太泛，需说清导出的是视频）

**导出格式（Export Format）**：
一次导出任务选定的视频容器格式，当前支持 MP4 与 WebM，二者互斥（一次任务只出一种）。
_Avoid_: 编码（H.264/VP9 等属实现细节，除非单独成词）

**录制参数（Recording Params）**：
导出时的时长与分辨率预设；时长为 5 / 10 / 15 秒，分辨率为 1280×720 或 1920×1080，帧率固定 30fps。默认 10 秒 + 720p。用户不可自由填写任意数值。
_Avoid_: 码率、编码器、自由分辨率

**导出任务（Export Job）**：
一次视频导出的可追踪工作单元，归属某条动画记录与用户；选定一种导出格式与录制参数。状态为 queued → processing → succeeded | failed。整机全局串行处理；失败后的「重试」会新建另一条导出任务，失败任务保留作历史。v1 不可取消。仅 succeeded / failed 可单独删除（成功时删本地文件）；删除动画记录时级联删除其导出任务与文件。由 Wasp PgBoss Job 执行 Playwright + FFmpeg。
_Avoid_: Job（口语可，正式用导出任务）、Animation Record（记录是源，任务是导出过程）

**任务状态（Job Status）**：
导出任务的生命周期阶段：queued（已入队）、processing（处理中）、succeeded（成功）、failed（失败）。有进行中任务时前端轮询刷新；不做百分比进度。
_Avoid_: pending、done、error（除非映射到上述四态）

**下载链接（Download Link）**：
导出任务 succeeded 后，用于下载对应视频文件的地址；经应用鉴权下发，文件存于本地磁盘。失败或未完成的任务没有有效下载链接。
_Avoid_: URL、文件路径（实现细节）、预签名链接（第一版不用 S3）
