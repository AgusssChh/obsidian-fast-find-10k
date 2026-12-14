import { fileURLToPath } from 'node:url';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
async function load(entry) {
 const built=await esbuild.build({entryPoints:[entry],bundle:true,format:'esm',write:false,absWorkingDir:fileURLToPath(new URL('..',import.meta.url))});
 return import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
}
const {segmentChineseQuery}=await load('src/chinese.ts');
const {isDocument,formatKind}=await load('src/document-formats.ts');
const {pageAtLine}=await load('src/document-page.ts');
test('formatKind classifies every extension family, case-insensitively',()=>{
 for(const p of ['note.md','Folder/Note.md'])
  assert.equal(formatKind(p),'note');
 for(const p of ['view.base','X.BASE']) assert.equal(formatKind(p),'base');
 for(const p of ['board.canvas']) assert.equal(formatKind(p),'canvas');
 for(const p of ['sketch.excalidraw','Sketch.Excalidraw.md']) assert.equal(formatKind(p),'drawing');
 for(const p of ['paper.pdf']) assert.equal(formatKind(p),'pdf');
 for(const p of ['a.jpg','a.jpeg','a.png','a.webp','a.tif','a.tiff','a.bmp','a.gif']) assert.equal(formatKind(p),'image');
 for(const p of ['a.docx','a.pptx','a.xlsx']) assert.equal(formatKind(p),'office');
 for(const p of ['a.epub','a.html','a.htm','a.txt','a.csv','a.tsv']) assert.equal(formatKind(p),'other');
});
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
