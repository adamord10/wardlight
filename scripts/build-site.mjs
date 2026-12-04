import { build } from 'esbuild';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchmark } from '../src/panel/benchmark.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root,'dist');
const manifest = JSON.parse(await readFile(join(root,'.openai','hosting.json'),'utf8'));
if (manifest.static || manifest.d1 !== 'DB' || !manifest.project_id) throw new Error('Set the Sites project ID and DB binding before building.');
const types = {
  '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.mjs':'text/javascript; charset=utf-8',
  '.js':'text/javascript; charset=utf-8', '.svg':'image/svg+xml', '.txt':'text/plain; charset=utf-8',
};
const assets = {};
async function register(publicPath, diskPath) {
  const type = types[extname(diskPath)];
  if (!type) throw new Error('Unexpected asset file: ' + publicPath);
  assets[publicPath] = [type, await readFile(diskPath,'utf8')];
}
async function readPublic(directory) {
  for (const entry of (await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) {
    const path = join(directory,entry.name);
    if (entry.isDirectory()) await readPublic(path);
    else if (entry.isFile()) await register('/' + relative(join(root,'public'),path).split('\\').join('/'), path);
    else throw new Error('Only regular public assets can be deployed.');
  }
}
await readPublic(join(root,'public'));
for (const file of ['index.mjs','sources.mjs','review.mjs','brief.mjs','auto-search.mjs','profile.mjs','profile-search.mjs','profile-draft.mjs','adam-demo.mjs']) {
  await register('/src/intake/' + file, join(root,'src','intake',file));
}
await mkdir(join(dist,'server'),{recursive:true});
await mkdir(join(dist,'.openai'),{recursive:true});
await build({
  absWorkingDir: root, entryPoints:['hosted/worker.mjs'], outfile:'dist/server/index.js',
  bundle:true, platform:'neutral', target:'es2022', format:'esm', external:['node:crypto','node:buffer'],
  legalComments:'inline', plugins:[{name:'wardlight-site',setup(builder) {
    builder.onResolve({filter:/^wardlight:public-assets$/},()=>({path:'assets',namespace:'wardlight'}));
    builder.onResolve({filter:/benchmark\.mjs$/},args => {
      if (resolve(dirname(args.importer),args.path) === resolve(root,'src/panel/benchmark.mjs')) return {path:'benchmark',namespace:'wardlight'};
    });
    builder.onLoad({filter:/.*/,namespace:'wardlight'},args => ({
      contents: args.path === 'assets' ? 'export const assets=' + JSON.stringify(assets) : 'export const benchmark=' + JSON.stringify(benchmark),
    }));
  }}],
});
await cp(join(root,'hosted','drizzle'),join(dist,'.openai','drizzle'),{recursive:true});
await cp(join(root,'.openai','hosting.json'),join(dist,'.openai','hosting.json'));
await writeFile(join(dist,'server','wrangler.json'), JSON.stringify({
  name:'wardlight', main:'index.js', compatibility_date:'2026-05-15',compatibility_flags:['nodejs_compat'],
  d1_databases:[{binding:'DB',database_name:'wardlight',database_id:'00000000-0000-4000-8000-000000000000'}],
},null,2)+'\n');
console.log('Packaged Wardlight Worker, ' + Object.keys(assets).length + ' assets, verified Census benchmark, and D1 migrations.');
