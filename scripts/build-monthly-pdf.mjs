// Use npm's locked, locally served distribution only on PDF export.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export async function prepareMonthlyPdf(root){
  const dir=path.join(root,'app/assets/vendor');
  await mkdir(dir,{recursive:true});
  const licenses=['pdf-lib/LICENSE.md','@pdf-lib/standard-fonts/LICENSE.md','@pdf-lib/upng/LICENSE','pako/LICENSE','tslib/LICENSE.txt','tslib/CopyrightNotice.txt'];
  const notices=await Promise.all(licenses.map(async name=>name+'\n'+await readFile('node_modules/'+name,'utf8')));
  const source=await readFile('node_modules/pdf-lib/dist/pdf-lib.esm.min.js','utf8');
  await writeFile(path.join(dir,'pdf-lib-1.17.1.mjs'),source+'\n/*!\n'+notices.join('\n').replaceAll('*/','* /')+'\n*/\n');
}
