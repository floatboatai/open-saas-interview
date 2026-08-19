# Starlight Starter Kit: Basics

[![Built with Starlight](https://astro.badg.es/v2/built-with-starlight/tiny.svg)](https://starlight.astro.build)

```
npm create astro@latest -- --template starlight
```

[![Open in StackBlitz](https://developer.stackblitz.com/img/open_in_stackblitz.svg)](https://stackblitz.com/github/withastro/starlight/tree/main/examples/basics)
[![Open with CodeSandbox](https://assets.codesandbox.io/github/button-edit-lime.svg)](https://codesandbox.io/p/sandbox/github/withastro/starlight/tree/main/examples/basics)

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro + Starlight project, you'll see the following folders and files:

```
.
├── public/
├── src/
│   ├── assets/
│   ├── content/
│   │   ├── docs/
│   │   └── config.ts
│   └── env.d.ts
├── astro.config.mjs
├── package.json
└── tsconfig.json
```

Starlight looks for `.md` or `.mdx` files in the `src/content/docs/` directory. Each file is exposed as a route based on its file name.

Images can be added to `src/assets/` and embedded in Markdown with a relative link.

Static assets, like favicons, can be placed in the `public/` directory.

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## 👀 Want to learn more?

Check out [Starlight’s docs](https://starlight.astro.build/), read [the Astro documentation](https://docs.astro.build), or jump into the [Astro Discord server](https://astro.build/chat).

## 🔍 SEO 检查器与 CI 守门

本博客内置一个**零依赖**的 SEO 审计脚本 `scripts/seo-check.mjs`，覆盖 `title` / `description` / `H1` / `H2` / `canonical` / 图片 `alt` / 内链等检查项；`error` 级问题会让脚本以退出码 `1` 失败（CI 即变红），`warn` / `info` 不阻断。

本地运行：

```bash
npm install
npm run seo:check
```

**CI 守门**：`.github/workflows/seo-check.yml` 在 `template/blog/**` 有改动时（push 或 PR）自动运行该检查。PR 上出现的 status check 名称是 **`Run SEO audit`**（注意：这是 job 名，不是 workflow 文件名 `Blog SEO Check`）。

把该 check 设为「合并前必须通过」的分支保护效果如下（目标分支 `main` → Require status checks to pass before merging → 勾选 `Run SEO audit`）：

![Blog SEO Check 设为 required status check](images/seo-check-branch-protection.png)

> 提示：图中必选的 check 名为 `Run SEO audit`，与 workflow 文件名 `Blog SEO Check` 不同——GitHub 在 PR 上以 **job 名** 作为 check 名。把 workflow 设为 required 时请用 job 名搜索。

检查项明细与退出码约定见文档页：[SEO 检查器使用说明](src/content/docs/guides/seo-check.md)。
