# <YOUR_APP_NAME>

Built with [Wasp](https://wasp.sh), based on the [Open Saas](https://opensaas.sh) template.

## Development

### Running locally

- Make sure you have the `.env.client` and `.env.server` files with correct dev values in the root of the project.
- Run the database with `wasp start db` and leave it running.
- Run `wasp start` and leave it running.
- If port 3000 is already occupied, use `WASP_CLIENT_PORT=3010 wasp start`.
- [OPTIONAL]: If this is the first time starting the app, or you've just made changes to your entities/prisma schema, also run `wasp db migrate-dev`.

## Blog CMS

The authenticated CMS lives at `/admin/blog` and uses CKEditor 5 for rich HTML editing. Published posts appear on the same Wasp site at `/blog` and `/blog/:slug`; no separate blog deployment is required.

Opening `/admin/blog` while signed out redirects to `/login?next=/admin/blog` and returns to the CMS after authentication. In local development only, that login screen displays and pre-fills the seeded interview demo account (`admin@example.com` / `Interview-CMS-2026!`).

### Roles and workflow

| Role   | Draft     | Submit    | Review / publish | Delete | Manage roles |
| ------ | --------- | --------- | ---------------- | ------ | ------------ |
| Author | Own posts | Own posts | No               | No     | No           |
| Editor | All posts | All posts | Yes              | No     | No           |
| Admin  | All posts | All posts | Yes              | Yes    | Yes          |

Admins assign `Viewer`, `Author`, or `Editor` from `/admin/users`. Authorization is repeated in every server operation; client-side visibility is only a usability layer.

The state machine is `DRAFT → IN_REVIEW → PUBLISHED`. Authors cannot change a post after submitting it. Published content is read-only until an Editor or Admin returns it to draft. Updates use an incrementing `version` so a stale browser tab receives HTTP 409 instead of overwriting newer work.

### Publication quality gate

The editor displays a live report, then the server sanitizes the HTML and reruns the same checks before publication:

- title and excerpt presence/length;
- exactly one page H1 (generated from the post title) and at least one H2;
- an absolute HTTPS canonical URL;
- alt text on cover and body images;
- internal-link presence and published-target validation.

Errors block publication. Warnings include a concrete repair suggestion and can ship with editorial judgment. The same rules run in the editor preview and again on the server before publication, so client state cannot bypass the quality gate.

### Sitemap consistency

Publishing updates `BlogPost` and atomically upserts its `BlogSitemapEntry` in one short PostgreSQL transaction. Unpublishing removes the entry in the same transaction. `GET /sitemap.xml` combines the homepage, pricing page, blog index, and published post entries, so it cannot advertise an unpublished post or miss a successful publication. The development server proxies this endpoint to the API, so it is available from the same public origin; production should configure the equivalent deployment proxy.

The public article page derives canonical, robots, Open Graph, Twitter, article timestamps, and author metadata from the saved post. Its JSON-LD graph includes `BlogPosting`, `WebPage`, `WebSite`, and `BreadcrumbList`; the blog index emits `CollectionPage`. Canonicals are rejected at publication if they point to a different origin or do not match the article's accessible route. The CMS shows a SERP-style preview and the generated output types without duplicating editable fields that could drift from the article title or excerpt.

Set the public origin in both environments:

```env
# .env.server
BLOG_SITE_URL=https://example.com

# .env.client
REACT_APP_BLOG_SITE_URL=https://example.com
```

### CKEditor license

CKEditor 5 v44+ requires `REACT_APP_CKEDITOR_LICENSE_KEY`. The local example uses `GPL`, which is only suitable when the distribution is GPL-compatible. Use a commercial/self-hosted key for an incompatible or proprietary deployment. No premium plugins are included.
