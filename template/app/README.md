# <YOUR_APP_NAME>

Built with [Wasp](https://wasp.sh), based on the [Open Saas](https://opensaas.sh) template.

## Development

### Running locally

- Make sure you have the `.env.client` and `.env.server` files with correct dev values in the root of the project.
- Run the database with `wasp start db` and leave it running.
- Run `wasp start` and leave it running.
- [OPTIONAL]: If this is the first time starting the app, or you've just made changes to your entities/prisma schema, also run `wasp db migrate-dev`.

### Exporting animations to video

The AI animation page can export an animation to MP4 or WebM. The export job
records the animation in a headless Chromium, so the browser binary has to be
installed once per machine:

```sh
npx playwright install chromium
```

This is deliberately not a `postinstall` step — `npm install` never downloads a
browser. If the binary is missing, an export fails with a message repeating the
command above; nothing else in the app is affected.

The ffmpeg binary used for MP4 encoding needs no extra step: it ships with the
`@ffmpeg-installer/ffmpeg` dependency and npm picks the right one for your
platform.
