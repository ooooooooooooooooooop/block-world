import {readFileSync} from 'node:fs';
// The browser normally links these controllers as ESM. VM fixtures provide
// their own DOM and import bindings, so evaluate the actual factory bodies there.
export function appControllers(){
 return ['album','guide','map'].map(name=>readFileSync(new URL('../../src/app-'+name+'.mjs',import.meta.url),'utf8')
   .replace(/^import .*$/gm,'').replace('export function ','function ')).join('\n')+'\n';
}

export function appBody(){
 const source=readFileSync(new URL('../../src/app.mjs',import.meta.url),'utf8');
 return appControllers()+source.slice(source.indexOf('const $=')).replace(/\bboot\(\);\s*$/,'');
}
