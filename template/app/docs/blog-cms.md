# Blog CMS

The application includes an admin-only, database-backed CMS and a public blog.

## Data model

- `Post` belongs to one `Author` and can have many `Tag` records.
- `Author` cannot be deleted while referenced by a post.
- `Tag` uses an implicit many-to-many Prisma relation; deleting a tag disconnects it from posts.
- `PostStatus` is either `DRAFT` or `PUBLISHED`.

Publishing sets `publishedAt` to the current time. Withdrawing a post changes it to `DRAFT` and clears `publishedAt`. Public queries require both `PUBLISHED` and `publishedAt <= now`.

## Slugs and content

Slugs are globally unique within each model, 3–120 characters, and match `^[a-z0-9]+(?:-[a-z0-9]+)*$`. Forms generate a slug from Latin titles and names, but it remains editable. A title containing only non-Latin characters requires a manually entered ASCII slug. Duplicate slugs return HTTP `409`.

Post bodies are Markdown rendered with `react-markdown` and `remark-gfm`. Raw HTML is not enabled. Cover and avatar images are optional HTTP/HTTPS URLs.

## Routes

| Route                  | Access | Purpose                                  |
| ---------------------- | ------ | ---------------------------------------- |
| `/blog`                | Public | Published post list                      |
| `/blog/:slug`          | Public | Published post detail                    |
| `/admin/blog`          | Admin  | Post list, filters, publishing, deletion |
| `/admin/blog/new`      | Admin  | Create a draft                           |
| `/admin/blog/:id/edit` | Admin  | Edit a post                              |
| `/admin/blog/authors`  | Admin  | Author CRUD                              |
| `/admin/blog/tags`     | Admin  | Tag CRUD                                 |

All CMS queries and actions check authentication on the server: anonymous callers receive `401` and non-admin users receive `403`. Client-side redirects are only a user-experience layer.

## Operations and errors

The `blogSpec` exposes admin post, author, and tag CRUD operations plus `getPublicPosts` and `getPublicPost`. Inputs are validated with Zod. Common responses are `400` for invalid input or missing relations, `401` for anonymous CMS calls, `403` for non-admin CMS calls, `404` for missing/non-public posts, and `409` for duplicate slugs or deleting an in-use author.

## Development and tests

```bash
wasp start db
wasp db migrate-dev
wasp start
wasp test
```

For Playwright, start the app with an admin test email and automatic development verification:

```bash
ADMIN_EMAILS=cms-admin@test.com SKIP_EMAIL_VERIFICATION_IN_DEV=true wasp start
cd ../e2e-tests && npm run e2e:playwright
```

Future extensions can add scheduled publishing, review states, revision history, user-linked authors, rich-text editing, and managed image uploads.
