# <YOUR_APP_NAME>

Built with [Wasp](https://wasp.sh), based on the [Open Saas](https://opensaas.sh) template.

## Development

### Running locally

- Make sure you have the `.env.client` and `.env.server` files with correct dev values in the root of the project.
- Run the database with `wasp start db` and leave it running.
- Run `wasp start` and leave it running.
- [OPTIONAL]: If this is the first time starting the app, or you've just made changes to your entities/prisma schema, also run `wasp db migrate-dev`.

## SEO configuration

Set `REACT_APP_SITE_URL` in `.env.client` to the public HTTPS origin used for
canonical URLs and social previews. Then regenerate the crawler-facing files:

```sh
npm run seo:generate
```

Run `npm run seo:check` in CI to fail when `robots.txt`, `sitemap.xml`, or
`llms.txt` no longer matches the public route contract in
`scripts/seo-files.mjs`.
