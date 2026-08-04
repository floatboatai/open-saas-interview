# Open SaaS e2e Tests with Playwright

These are e2e tests that are written using [Playwright](https://playwright.dev/) for the Open SaaS project.

They not only serve as tests for development of the Open SaaS project, but also as reference examples for how you can implement tests for the app you build with Open SaaS as a template, if you choose to do so.

## Running the tests

### Locally

First, make sure you've [integrated Stripe into your app](https://docs.opensaas.sh/guides/stripe-integration/). This includes [installing the Stripe CLI and logging into it](https://docs.opensaas.sh/guides/stripe-testing/) with your Stripe account.

Next, Install the test dependencies:

```shell
cd e2e-tests && npm install
```

Start your Wasp DB and leave it running:

```shell
cd ../app && wasp db start
```

### Skipping Email Verification in e2e Tests

Open another terminal and start the Wasp app with the environment variable set to skip email verification in development mode:

> [!IMPORTANT]  
> When using the email auth method, a verification link is typically sent when a user registers. If you're using the default Dummy provider, this link is logged in the console.
>
> **However, during e2e tests, this manual step will cause the tests to hang and fail** because the link is never clicked. To prevent this, set the following environment variable when starting your app:

```bash
cd app && SKIP_EMAIL_VERIFICATION_IN_DEV=true wasp start
```

#### What this step will do:

- **Automated Testing:** Skipping email verification ensures e2e tests run uninterrupted.
- **Consistent Behavior:** It guarantees login flows won’t break during automated test runs.
- **CI/CD Pipelines:** This variable should also be set in CI pipelines to avoid test failures.
  ```yaml
  env:
    SKIP_EMAIL_VERIFICATION_IN_DEV: "true"
  ```

In another terminal, run the local e2e tests:

```shell
cd e2e-tests && npm run local:e2e:start
```

This will start the tests in Playwright's UI mode, which will allow you to see and run the tests in an interactive browser environment. You should also see the Stripe events being triggered in the terminal where the tests were started.

To exit the local e2e tests, go back to the terminal were you started your tests and press `ctrl + c`.

## CI/CD

Although the Open SaaS template does not come with an example workflow, you can find one at `.github/workflows/e2e-tests.yml` of the [remote repo](https://github.com/wasp-lang/open-saas).

You can copy and paste the `.github/` directory containing the `e2e-tests.yml` workflow into the root of your own repository to run the tests as part of your CI pipeline.

> [!IMPORTANT]  
> Please make sure to update the `WASP_VERSION` environment variable in the `e2e-tests.yml` file to match the version of Wasp you are using in your project.

In order for these tests to run correctly on GitHub, you need to provide the environment variables mentioned in the `e2e-tests.yml` file within your GitHub repository's "Actions" secrets so that they can be accessed by the tests.

Upon pushing to the repository's main branch, or creating a PR against the main branch, the tests will run in the CI/CD pipeline.

## CMS 博客模块 E2E 专项测试说明

博客 CMS 后台（`app/src/cms/`）有自己独立的测试文件 `tests/cms/cmsLifecycle.spec.ts`，覆盖 CMS 登录流程、账号管理，以及文章全生命周期（新建草稿 → 提交审核 → 审核通过 → 发布 → 在 `/blog` 与 `/sitemap.xml` 中验证可见 → 归档 → 移入回收站 → 验证已从 sitemap 移除），此外还包含角色权限拦截校验与用户自助修改密码流程。

### 为什么这个测试文件需要单独的环境准备

本测试套件里的其他测试文件都可以通过自助注册（`tests/utils.ts` 中的 `signUserUp`/`logUserIn`）来准备测试账号。但 CMS 模块不行：负责创建新 Editor/Admin 账号的 `createCmsAuthor` 接口本身要求调用者已经是 CMS **管理员**，因此没有自助方式能拿到第一个 CMS 管理员账号。该测试文件在检测到下面所需的环境变量未设置时，会调用 `test.skip()` 自我跳过（而不是失败），做法与 `demoAppTests.spec.ts` 中依赖 Stripe CLI 需要在外部预先配置好、而非由测试套件自行准备的方式一致。

### 环境变量

| 变量 | 用途 | 是否必需 |
|---|---|---|
| `CMS_E2E_ADMIN_EMAIL` | 一个预先准备好的 **CMS 管理员** 账号邮箱，用于在测试开始时登录 `/admin/cms/login`。 | 必需——未设置时整个 `cmsLifecycle.spec.ts` 文件会被跳过。 |
| `CMS_E2E_ADMIN_PASSWORD` | 上述账号对应的密码。 | 非必需——默认值为 `password123`（与 `tests/utils.ts` 中 `createRandomUser()` 给其他测试账号使用的默认密码一致），如果你引导出的管理员账号使用了其他密码，请显式设置该变量。 |

这两个变量会在 `tests/cms/cmsLifecycle.spec.ts` 中通过 `process.env` 直接读取——Playwright 本身无需任何额外配置即可读到它们。

#### 如何准备这两个变量对应的 CMS 管理员账号

目前没有可以直接生成"带已知密码的可用 CMS 管理员"的种子脚本（把一个真实登录凭证、哪怕是虚构密码，写进种子脚本并提交到仓库并不合适）。请按以下步骤在每个环境手动准备一次：

1. 在 `app/.env.server` 中，确认你打算使用的邮箱已经加入 `ADMIN_EMAILS`（参见 `app/.env.server.example`）。
2. 用该邮箱走正常的 `/signup` 注册流程——这会授予 `User.isAdmin`（参见 `app/src/auth/userSignupFields.ts`）。
3. 在 `app/` 目录下运行 `wasp db seed`。该命令会执行 `app/main.wasp.ts` 的 `db.seeds` 中注册的全部种子函数，包括 `seedCmsAdmins`（`app/src/cms/service/seedCmsAdmin.ts`），它会把所有尚未拥有 `CmsAuthorProfile` 的 `isAdmin` 用户提升为 CMS 管理员。
4. 在运行测试的环境中，将 `CMS_E2E_ADMIN_EMAIL`/`CMS_E2E_ADMIN_PASSWORD` 设为该账号的凭证（见下方本地/CI 注入方式示例）。

### 本地 `.env` 配置示例

Playwright 本身不会自动读取 `.env` 文件——需要在运行本地 e2e 前，把这两个变量导出到你的 shell 中（或者你自己通过某种方式，例如 `dotenv-cli` 或终端配置文件，把本地 `.env`/`.env.test` 加载进这个 shell）：

```shell
# e2e-tests/.env（或 .env.test）——不会被自动读取，注入方式见下文
CMS_E2E_ADMIN_EMAIL=cms-admin@example.com
CMS_E2E_ADMIN_PASSWORD=password123
```

### 如何注入这两个变量

**本地**：在你运行 e2e 命令的同一个终端会话里导出变量，然后按文档前面已有的方式运行本地 e2e 脚本：

```shell
export CMS_E2E_ADMIN_EMAIL=cms-admin@example.com
export CMS_E2E_ADMIN_PASSWORD=password123
cd e2e-tests && npm run local:e2e:start
```

（如果你把这些变量放在 `.env`/`.env.test` 文件里而不是手动 `export`，请先把它加载进 shell，例如 `set -a && source .env.test && set +a`，再执行上面的命令——之后 Playwright 就能像读取其他 shell 导出的变量一样读到它们。）

**CI**：按照现有 Stripe/邮箱相关变量的方式添加——作为 GitHub Actions secrets，在 `.github/workflows/e2e-tests.yml` 的 `env:` 块中引用：

```yaml
env:
  SKIP_EMAIL_VERIFICATION_IN_DEV: "true"
  CMS_E2E_ADMIN_EMAIL: ${{ secrets.CMS_E2E_ADMIN_EMAIL }}
  CMS_E2E_ADMIN_PASSWORD: ${{ secrets.CMS_E2E_ADMIN_PASSWORD }}
```

由于上面的账号准备步骤（1–3）在一个全新的 CI 运行环境里无法自动完成（还没有可用的真实管理员登录），你需要二选一：提前在一个持久化的 CI/预发布数据库中准备好该管理员账号；或者在 Playwright 任务开始前，新增一个 CI 专用的准备步骤，对临时的 CI 数据库执行同样的"注册 + `wasp db seed`"流程。

### CMS 测试专属的前置步骤

除了文档前面已经说明的通用本地/CI 准备工作（Stripe CLI、`SKIP_EMAIL_VERIFICATION_IN_DEV`、`wasp db start`）之外，运行 `cmsLifecycle.spec.ts` 还需要：

1. **数据库迁移** —— 至少执行一次 `cd app && wasp db migrate-dev`，确保 `CmsAuthorProfile`/`CmsTag`/`CmsPost`/`CmsOperationLog` 相关表和枚举已存在。如果没有执行过迁移，测试会直接报数据库错误，而不是一次"干净"的测试失败。
2. **依赖安装 / 前端开发构建保持最新** —— CMS 模块新增了若干 npm 依赖（`bcryptjs`、`pinyin-pro`、`gray-matter`、`marked`、`dompurify`）。请在 `app/` 下执行 `npm install`，并确保 Playwright 所连接的 `wasp start` 开发服务器是在这次安装**之后**启动（或重启）的，否则前端开发构建实际上不包含这些新依赖——一个在 `npm install` 之前就启动、未重启的旧开发服务器，可能会提供一个缺少 Markdown 编辑器/渲染逻辑的构建。
3. **回收站定时清理任务** —— `cmsRecycleCleanupJob`（`app/src/cms/recycleCleanupJob.ts`）通过 PgBoss 注册为每日定时任务，只会清理在回收站中停留超过 7 天的文章，因此不会影响测试过程中新建的任何数据，正常运行无需特殊处理。如果你需要完全确定性的测试运行（例如要对一个共享/复用的数据库断言精确的回收站行数，而非全新数据库），可以在启动 `wasp start` 前临时注释掉 `app/src/cms/cms.wasp.ts` 中的 `job(cmsRecycleCleanupJob, ...)` 这一项，测试结束后再恢复。

### 已覆盖的测试场景

- CMS 管理员登录 → 创建新的 Editor 账号（`/admin/cms/author`）
- Editor 登录 → 新建草稿 → 编辑 → 提交审核
- 管理员登录 → 审核通过 → 文章出现在 `/blog/:slug` 与 `/sitemap.xml` 中
- 管理员 → 归档 → 移入回收站 → 文章从 `/sitemap.xml` 中消失
- 非管理员的 Editor 访问仅管理员可用页面（回收站、账号管理）时被重定向拦截
- Editor 自助修改密码，并验证可用新密码重新登录

### 测试注意事项

- **CMS 模块两处已知、刻意的范围裁剪**（已记录在该模块的 PR 说明文档中，不是需要补测的遗漏）：
  - 文章列表筛选栏未实现"时间范围"筛选，目前只实现了标题/状态/标签三种筛选条件。
  - 回收站**批量**恢复统一恢复为 `archived`（归档）状态，未提供批量直接恢复为 `draft`（草稿）的选项（单条恢复仍同时支持恢复为草稿或归档）。
- **`app/src/cms/service/password.ts` 存在接口版本风险**：该文件调用了 `wasp/server/auth` 的若干函数（`createProviderId`、`sanitizeAndSerializeProviderData`、`findAuthIdentity`、`deserializeAndSanitizeProviderData`、`updateAuthIdentityProviderData`）来实现管理员创建账号，以及自助改密/管理员重置密码功能。这些用法符合 Wasp 官方文档描述的"编程式创建/更新密码凭证"模式，但尚未在本仓库锁定的 `wasp: "^0.25.0"` 版本下通过实际运行 `wasp start` 验证过。如果 `cmsLifecycle.spec.ts` 中账号创建或改密相关的步骤测试失败，请优先排查这个文件，而不要先假设是测试脚本本身写错了。
