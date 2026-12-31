import {bundles} from './web-bundles.mjs';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=name=>readFileSync(join(root,name),'utf8');
const hash=source=>createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex').slice(0,12);
const check=process.argv.includes('--check');
function update(name,source){
  if(source===read(name))return;
  if(check)throw Error('Run npm run version:web to refresh '+name);
  writeFileSync(join(root,name),source);
}
// Refresh repository imports before hashing the page modules that import them.
for (const folder of ['src/pages','js/pages']) for (const file of readdirSync(join(root, folder))) {
  if (!file.endsWith('.js')) continue;
  const entry = folder + '/' + file;
  if (entry in bundles) continue;
  update(entry, read(entry).replace(/(from ['"]\.\.\/)(repositories\/[\w-]+\.js)\?v=\w+/g,
    (_, prefix, dependency) => prefix + dependency + '?v=' + hash(read('js/' + dependency))));
}
for (const [target, files] of Object.entries(bundles)) {
  if (target === 'js/pages/app.js') {
    update('js/notice-copy.js', read('js/notice-copy.js').replace(
      /js\/schedule-shared\.js\?v=\w+/g, 'js/schedule-shared.js?v=' + hash(read('js/schedule-shared.js'))));
  }
  const source = files.map(file => read(file).replaceAll('\r\n', '\n')).join('\n');
  if (read(target).replaceAll('\r\n', '\n') !== source) update(target, source);
}
const pages=readdirSync(root).filter(name=>name.endsWith('.html')).sort();
const digest=createHash('sha256');
digest.update(read('sw.js').replace(/-notice5-ui[\da-f]+/,'-notice5-ui').replaceAll('\r\n','\n'));
let shell;
for(const page of pages){
  const source=read(page).replace(/(src|href)="(js\/(?:(?:pages|repositories|services)\/[a-z-]+|utils\/presentation|presentation-[a-z]+|(?:home|calendar|order)-[a-z]+|app-navigation|app-bootstrap|app-actions|app-refresh|notice-copy|app-notices|portfolio-render|portfolio-desk|portfolio-data|portfolio-holdings|admin-overview|admin-operations|fees-auto|sss-motion|view-state|config|db|schedule-shared|modal-pres|modal-pick|top-picks|toss-refresh|corporate-actions-page|corporate-actions-service|utils\/portfolio)\.js|study-charts\.js|invest\.js|asset-history\.js|fast-tabs\.js)\?v=[\w.-]+"/g,
    (_,attr,file)=>attr+'="'+file+'?v='+hash(read(file))+'"')
    .replace(/href="(css\/(?:admin-operations|home|schedule-calendar|schedule-order)\.css|sss-ui\.css|study-overview\.css)\?v=[\w.-]+"/g,
      (_,file)=>'href="'+file+'?v='+hash(read(file))+'"');
  if(page!=='app.html')update(page,source);
  else shell=source.replace(/<html lang="ko"(?: data-build="[a-f0-9]+")?(?: data-release-date="[0-9.]+")?>/,'<html lang="ko">');
  digest.update((page==='app.html'?shell:source).replaceAll('\r\n','\n'));
}
const build=digest.digest('hex').slice(0,12);
if(!shell.includes('<html lang="ko">'))throw Error('App build marker missing');
// Rebuilding identical sources keeps their original Korean release date.
const prior=read('app.html').match(/data-build="([a-f0-9]+)" data-release-date="([0-9.]+)"/);
const releaseDate=prior?.[1]===build?prior[2]:new Date(Date.now()+9*3600000).toISOString().slice(0,10).replaceAll('-','.');
update('app.html',shell.replace('<html lang="ko">','<html lang="ko" data-build="'+build+'" data-release-date="'+releaseDate+'">'));
update('sw.js',read('sw.js').replace(/-notice5-ui[\da-f]+/,'-notice5-ui'+build));
