import { readFile, writeFile, unlink } from "node:fs/promises";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { Manifest } from "vite";
import { LandingPage } from "../src/presentation/pages/landing.page";
import { I18nProvider } from "../src/presentation/providers/i18n.provider";
import copy from "../src/locales/en/landing.json";
import preview from "../src/presentation/pages/deck-preview.png";

const home = "https://intel.evetool.space/";
const manifestPath = "dist/.vite/manifest.json";
const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Manifest;
const styles = manifest["src/presentation/pages/landing.page.tsx"]?.css;
if (!styles?.length) throw new Error("Landing page CSS missing from Vite manifest");

const head = renderToStaticMarkup(
  <>
    <title>{copy.title}</title>
    <meta name="description" content={copy.description} />
    <link rel="canonical" href={home} />
    <meta property="og:type" content="website" />
    <meta property="og:url" content={home} />
    <meta property="og:title" content={copy.title} />
    <meta property="og:description" content={copy.description} />
    <meta property="og:image" content={new URL(preview, home).href} />
    <meta property="og:image:alt" content={copy.alt} />
    <meta name="twitter:card" content="summary_large_image" />
    {styles.map((file) => (
      <link key={file} rel="stylesheet" href={`/${file}`} />
    ))}
  </>,
);
const body = renderToString(
  <I18nProvider>
    <LandingPage autoOpen={false} saveAutoOpen={() => undefined} />
  </I18nProvider>,
);

// Preserve the noindex shell for /map before adding the public content to /.
const shell = await readFile("dist/index.html", "utf8");
// The map waits for its script before the first paint, so that a light theme does not start dark
// (use-theme.hook.ts). The home page is already drawn and does not wait.
await writeFile(
  "dist/map.html",
  shell.replace('<script type="module"', '<script type="module" blocking="render"'),
);
const html = shell
  .replace(/<meta name="robots"[^>]*>/, "")
  .replace(/<title>.*?<\/title>/, () => head)
  .replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
await writeFile("dist/index.html", html);
await unlink(manifestPath);
