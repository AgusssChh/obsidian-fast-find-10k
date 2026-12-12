import {test} from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
async function load(entry) {
 const built=await esbuild.build({entryPoints:[entry],bundle:true,format:'esm',write:false,absWorkingDir:fileURLToPath(new URL('..',import.meta.url))});
 return import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
}
const {segmentChineseQuery}=await load('src/chinese.ts');
const {isDocument}=await load('src/document-formats.ts');
const {pageAtLine}=await load('src/document-page.ts');
test('Chinese query uses ICU word boundaries without splitting quotes or filters',()=>{
 assert.equal(segmentChineseQuery('中华人民共和国').replaceAll(' ',''),'中华人民共和国');
 assert.equal(segmentChineseQuery('"中文搜索" type:pdf -中文路径'),'"中文搜索" type:pdf -中文路径');
 assert.equal(segmentChineseQuery('中文搜索',false),'中文搜索');
 assert.equal(segmentChineseQuery('English 123'),'English 123');
 assert.equal(segmentChineseQuery('中文搜索').replaceAll(' ',''),'中文搜索');
});
test('attachment extensions are case insensitive and opt-in',()=>{
 for(const ext of ['PDF','png','docx','pptx','xlsx','epub','html','csv']) assert.equal(isDocument('folder/test.'+ext),true);
 for(const path of ['test.md','x.base','file.exe','.pdf','noext']) assert.equal(isDocument(path),false);
});
test('page mapping from zero-based result line',()=>{
 const s='## Page 1\nalpha\n\n## Page 2\n中文';
 assert.equal(pageAtLine(s,1),1); assert.equal(pageAtLine(s,4),2); assert.equal(pageAtLine(s,null),null);
});
