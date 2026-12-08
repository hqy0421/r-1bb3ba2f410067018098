import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = join(root, '.build');
const route = path => relative(out, path).split('\\').join('/');
const common = {
  absWorkingDir: root,
  outdir: out,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome110',
  minify: true,
  write: false,
  metafile: true,
  entryNames: 'assets/[name]-[hash]',
};

function entry(result, input) {
  const filename = Object.entries(result.metafile.outputs).find(([, info]) => info.entryPoint === input)?.[0];
  if (!filename) throw new Error('Missing bundled entry ' + input);
  return filename.split('/').at(-1);
}

const worker = await build({
  ...common,
  entryPoints: { station: 'execution/worker.js' },
  chunkNames: 'assets/worker-kernel-[hash]',
});
const workerName = entry(worker, 'execution/worker.js');
const pageKernel = await build({
  ...common,
  entryPoints: { 'page-kernel': 'geometry/kernel.js' },
});
const pageKernelName = entry(pageKernel, 'geometry/kernel.js');
const app = await build({
  ...common,
  entryPoints: { studio: 'studio/main.js', desk: 'studio/desk.css' },
  plugins: [{
    name: 'isolated-kernel-entries',
    setup(hooks) {
      hooks.onLoad({ filter: /[/\\]execution[/\\]pool\.js$/ }, async ({ path }) => {
        const source = await readFile(path, 'utf8');
        const url = "new URL('./worker.js', import.meta.url)";
        if (!source.includes(url)) throw new Error('Missing station bootstrap URL');
        return { contents: source.replace(url, "new URL('./" + workerName + "', import.meta.url)"), resolveDir: dirname(path) };
      });
      hooks.onLoad({ filter: /[/\\]execution[/\\]runner\.js$/ }, async ({ path }) => {
        const source = await readFile(path, 'utf8');
        const link = "import('../geometry/kernel.js')";
        if (!source.includes(link)) throw new Error('Missing page kernel import');
        const replacement = "import(new URL('./" + pageKernelName + "', import.meta.url).href)";
        return { contents: source.replace(link, replacement), resolveDir: dirname(path) };
      });
    },
  }],
});

const appName = entry(app, 'studio/main.js');
const styleName = entry(app, 'studio/desk.css');
const html = (await readFile(join(root, 'index.html'), 'utf8'))
  .replace('./studio/main.js', './assets/' + appName)
  .replace('./studio/desk.css', './assets/' + styleName);
const files = [...worker.outputFiles, ...pageKernel.outputFiles, ...app.outputFiles, {
  path: join(out, 'index.html'), contents: Buffer.from(html),
}];
const paths = new Set(files.map(file => route(file.path)));
if (paths.size !== files.length) throw new Error('Bundle paths overlap');

const manifest = {
  app: 'assets/' + appName,
  style: 'assets/' + styleName,
  worker: 'assets/' + workerName,
  files: Object.fromEntries(files.map(file => [route(file.path), {
    bytes: file.contents.length,
    sha256: createHash('sha256').update(file.contents).digest('hex'),
  }])),
  outputs: { page: app.metafile.outputs, pageKernel: pageKernel.metafile.outputs, worker: worker.metafile.outputs },
};

await mkdir(join(out, 'assets'), { recursive: true });
for (const file of files) await writeFile(file.path, file.contents);
await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
for (const file of await readdir(join(out, 'assets'))) {
  if (!paths.has('assets/' + file) && /^[a-z-]+-[A-Z\d]{8}\.(?:js|css)$/.test(file)) {
    await unlink(join(out, 'assets', basename(file)));
  }
}
console.log('Built WorkerCurve');
for (const [file, info] of Object.entries(manifest.files)) console.log(file, info.bytes + ' B');
