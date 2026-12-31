import {mkdir,readdir,readFile,writeFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {resolve} from 'node:path';
const target=resolve(process.argv[2]||new URL('./dist/client-engine',import.meta.url).pathname);
await mkdir(target,{recursive:true});
for(const name of await readdir(new URL('./client-engine/',import.meta.url))){
 if(!name.endsWith('.mts'))continue;
 const source=await readFile(new URL('./client-engine/'+name,import.meta.url),'utf8');
 await writeFile(resolve(target,name.replace(/\.mts$/,'.mjs')),stripTypeScriptTypes(source,{mode:'strip'}));
}
