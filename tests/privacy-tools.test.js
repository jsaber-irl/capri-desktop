'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStructuredMemory } = require('../src/main/structured-memory');
const { createPrivacyTools } = require('../src/main/privacy-tools');

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'capri-privacy-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const memoryFile=path.join(dir,'memory.json'),bondFile=path.join(dir,'bond.json');
  let configValue={reminders:[],memoryRetentionDays:0,theme:'classic',apiKeys:{secret:'never export'}};
  let memory={history:[{role:'user',content:'hello'},{role:'assistant',content:'hi'}],claude:'private session'};let bond={notes:{facts:['likes cats'],likes:['tea'],dislikes:[],style:'',us:''}};
  const config={load:()=>configValue,save:(patch)=>{configValue={...configValue,...patch};},flush(){},reset(){configValue={};}};
  const structuredMemory=createStructuredMemory({file:path.join(dir,'structured-memory.json')});
  structuredMemory.add({content:'User fact',category:'fact',source:'user'});
  fs.writeFileSync(memoryFile,JSON.stringify(memory));fs.writeFileSync(bondFile,JSON.stringify(bond));
  const tools=createPrivacyTools({userData:dir,structuredMemory,config,readMemory:()=>memory,writeMemory:(patch)=>{memory={...memory,...patch};fs.writeFileSync(memoryFile,JSON.stringify(memory));},readBond:()=>bond,saveBond:(v)=>{bond=v;fs.writeFileSync(bondFile,JSON.stringify(v));},clearConversations:()=>{memory={history:[],claude:null};fs.writeFileSync(memoryFile,JSON.stringify(memory));},clearBond:()=>{bond=null;fs.writeFileSync(bondFile,'null');}});
  return {dir,tools,structuredMemory,getConfig:()=>configValue,getMemory:()=>memory};
}

test('vault import is local, selective, duplicate-aware and never overwrites existing documents', (t)=>{
  const f=fixture(t),vault=path.join(f.dir,'vault'),nested=path.join(vault,'folder');fs.mkdirSync(nested,{recursive:true});
  fs.writeFileSync(path.join(nested,'notes.md'),'# A note\n\nA local thought.');
  fs.writeFileSync(path.join(vault,'chat.md'),'---\ncapri-type: conversations\n---\n\nA private transcript.');
  const preview=f.tools.previewMarkdown(vault);assert.equal(preview.files.length,2);assert.ok(preview.files.some((item)=>item.name==='folder/notes.md'));
  const result=f.tools.importMarkdown({folder:vault,names:['folder/notes.md','chat.md']});
  assert.deepEqual({imported:result.imported,skipped:result.skipped},{imported:1,skipped:1});
  assert.equal(f.structuredMemory.list().filter((item)=>item.content==='A local thought.')[0].source,'markdown:folder/notes.md');
  assert.equal(f.tools.importMarkdown({folder:vault,names:['folder/notes.md']}).duplicates,1);
  const first=f.tools.exportToFolder(vault,['structured-memory']);const second=f.tools.exportToFolder(vault,['structured-memory']);
  assert.equal(first.overwritten,false);assert.notEqual(first.destination,second.destination);assert.ok(fs.existsSync(path.join(first.destination,'structured-memory.md')));
});

test('inventory reports provenance and category deletion verifies the stored result', (t)=>{
  const f=fixture(t);const inventory=f.tools.inventory();assert.equal(inventory.find((row)=>row.id==='structured-memory').count,1);assert.equal(inventory.find((row)=>row.id==='conversations').count,3);
  const conversationId=inventory.find((row)=>row.id==='conversations').entries[0].id;
  const first=f.tools.deleteEntry('conversations',conversationId);assert.ok(first.verified);assert.equal(f.getMemory().history.length,1);
  const structured=f.tools.clearCategory('structured-memory');assert.ok(structured.verified);assert.equal(f.structuredMemory.list().length,0);
});

test('individual deletion refuses a stale conversation reference', (t)=>{
  const f=fixture(t);const id=f.tools.inventory().find((row)=>row.id==='conversations').entries[0].id;
  f.getMemory().history[0].content='changed after the list was rendered';
  const result=f.tools.deleteEntry('conversations',id);
  assert.equal(result.ok,false);assert.equal(f.getMemory().history.length,2);
});

test('Markdown import skips a file whose contents changed after the preview', (t)=>{
  const f=fixture(t),vault=path.join(f.dir,'vault');fs.mkdirSync(vault);const file=path.join(vault,'note.md');fs.writeFileSync(file,'# Note\n\nSelected text');
  const preview=f.tools.previewMarkdown(vault);fs.writeFileSync(file,'# Note\n\nChanged after preview');
  const result=f.tools.importMarkdown({folder:vault,names:['note.md'],expectedFiles:preview.files});
  assert.equal(result.ok,false);assert.equal(result.imported,0);assert.match(result.errors[0].error,/a changé/);
});

test('exports only selected categories and strips stored credentials from preferences', (t)=>{
  const f=fixture(t);const vault=path.join(f.dir,'vault');fs.mkdirSync(vault);const result=f.tools.exportToFolder(vault,['preferences','conversations']);
  assert.equal(result.count,2);assert.ok(fs.existsSync(path.join(result.destination,'conversations.md')));
  const preferences=fs.readFileSync(path.join(result.destination,'preferences.md'),'utf8');assert.equal(preferences.includes('never export'),false);assert.equal(preferences.includes('apiKeys'),false);
  const conversations=fs.readFileSync(path.join(result.destination,'conversations.md'),'utf8');assert.match(conversations,/private session/);
});

test('retention deletes only dated structured entries beyond the chosen local policy', (t)=>{
  const f=fixture(t);const storeFile=path.join(f.dir,'structured-memory.json');const entries=JSON.parse(fs.readFileSync(storeFile,'utf8'));entries.entries.push({id:'old',category:'note',content:'old note',createdAt:new Date(Date.now()-40*86400000).toISOString()});fs.writeFileSync(storeFile,JSON.stringify(entries));
  const result=f.tools.setRetention(30);assert.equal(result.expired,1);assert.ok(result.verified);assert.equal(f.structuredMemory.list().length,1);assert.equal(f.getConfig().memoryRetentionDays,30);
});

test('a memory category can expire on its own policy, after a preview that removes nothing', (t)=>{
  const f=fixture(t);const storeFile=path.join(f.dir,'structured-memory.json');const entries=JSON.parse(fs.readFileSync(storeFile,'utf8'));
  entries.entries.push(
    {id:'old-fact',category:'fact',content:'old fact',createdAt:new Date(Date.now()-400*86400000).toISOString()},
    {id:'old-note',category:'note',content:'old note',createdAt:new Date(Date.now()-40*86400000).toISOString()},
  );
  fs.writeFileSync(storeFile,JSON.stringify(entries));
  const before=f.structuredMemory.list().length;
  const preview=f.tools.previewRetention({days:365,category:'fact'});
  assert.equal(preview.ok,true);assert.equal(preview.total,1);assert.equal(preview.byCategory.fact,1);
  assert.equal(f.structuredMemory.list().length,before,'a preview never deletes');
  const applied=f.tools.setRetention(365,'fact');
  assert.equal(applied.expired,1);assert.ok(applied.verified);assert.equal(applied.byCategory.fact,1);
  assert.equal(f.structuredMemory.list().some((entry)=>entry.id==='old-fact'),false);
  assert.equal(f.structuredMemory.list().some((entry)=>entry.id==='old-note'),true,'other categories keep the general policy');
  assert.equal(f.getConfig().memoryRetentionByCategory.fact,365);
  assert.deepEqual(f.tools.previewRetention({days:'',category:'fact'}),{ok:true,total:0,byCategory:{},scope:'fact',inherit:true,days:''});
  assert.equal(f.tools.previewRetention({days:30,category:'unknown'}).ok,false);
  assert.equal(f.tools.setRetention(31,'note').ok,false);
});

test('inventory reports the calculated expiry of a dated structured memory', (t)=>{
  const f=fixture(t);const storeFile=path.join(f.dir,'structured-memory.json');const entries=JSON.parse(fs.readFileSync(storeFile,'utf8'));
  const created=new Date(Date.now()-10*86400000).toISOString();entries.entries[0].createdAt=created;fs.writeFileSync(storeFile,JSON.stringify(entries));
  f.tools.setRetention(30,'fact');
  const row=f.tools.inventory().find((item)=>item.id==='structured-memory');
  assert.equal(row.retentionByCategory.fact,30);
  assert.equal(row.entries[0].retentionDays,30);
  assert.equal(row.entries[0].expiresAt,new Date(Date.parse(created)+30*86400000).toISOString());
});

test('full purge removes and verifies all contents within the user data directory', (t)=>{
  const f=fixture(t);fs.mkdirSync(path.join(f.dir,'sounds'),{recursive:true});fs.writeFileSync(path.join(f.dir,'sounds','mine.mp3'),'x');
  const result=f.tools.purgeAll();assert.ok(result.ok);assert.ok(result.verified);
  // Only the receipt of that purge survives, and it holds no contents.
  assert.deepEqual(fs.readdirSync(f.dir),['purge-receipts.json']);assert.ok(result.limitations.length);
});

test('a category deletion leaves a receipt with counts and relative paths, never contents', (t)=>{
  const f=fixture(t);
  const result=f.tools.clearCategory('structured-memory');
  assert.ok(result.ok);
  const [receipt]=f.tools.receipts();
  assert.deepEqual(Object.keys(receipt).sort(),['at','counts','files','id','operation','scope','verified']);
  assert.equal(receipt.operation,'clear-category');
  assert.equal(receipt.scope,'structured-memory');
  assert.deepEqual(receipt.counts,{'structured-memory':1});
  assert.deepEqual(receipt.files,['structured-memory.json']);
  assert.equal(receipt.verified,true);
  assert.ok(Date.parse(receipt.at)>0);
  const body=JSON.stringify(receipt);
  assert.equal(body.includes(f.dir),false,'no absolute user path');
  assert.equal(body.includes('User fact'),false,'no stored text');
});

test('an entry deletion is receipted once, and a refused deletion is not recorded', (t)=>{
  const f=fixture(t);
  const id=f.tools.inventory().find((row)=>row.id==='conversations').entries[0].id;
  assert.ok(f.tools.deleteEntry('conversations',id).ok);
  const [receipt]=f.tools.receipts();
  assert.equal(f.tools.receipts().length,1);
  assert.equal(receipt.operation,'delete-entry');
  assert.equal(receipt.scope,'conversations');
  assert.deepEqual(receipt.counts,{conversations:1});
  assert.deepEqual(receipt.files,['memory.json']);
  // A stale reference is refused; no receipt may claim that deletion happened.
  f.getMemory().history[0].content='changed after the list was rendered';
  assert.equal(f.tools.deleteEntry('conversations',id).ok,false);
  assert.equal(f.tools.receipts().length,1);
});

test('applying a retention policy receipts the entries it really expired, per category', (t)=>{
  const f=fixture(t);const storeFile=path.join(f.dir,'structured-memory.json');const entries=JSON.parse(fs.readFileSync(storeFile,'utf8'));
  entries.entries.push({id:'old-fact',category:'fact',content:'old fact',createdAt:new Date(Date.now()-400*86400000).toISOString()});
  fs.writeFileSync(storeFile,JSON.stringify(entries));
  assert.equal(f.tools.setRetention(365,'fact').expired,1);
  const [receipt]=f.tools.receipts();
  assert.equal(receipt.operation,'apply-retention');
  assert.equal(receipt.scope,'structured-memory');
  assert.deepEqual(receipt.counts,{fact:1});
  assert.deepEqual(receipt.files,['structured-memory.json']);
  assert.equal(JSON.stringify(receipt).includes('old fact'),false,'no memory text in the receipt');
  // A policy that expires nothing is not a deletion and leaves no new receipt.
  f.tools.setRetention(30);
  assert.equal(f.tools.receipts().length,1);
});

test('the receipt history keeps the last twenty deletions, newest first, on disk too', (t)=>{
  const f=fixture(t);
  for(let i=0;i<25;i++) f.tools.clearCategory('reminders');
  const receipts=f.tools.receipts();
  assert.equal(receipts.length,20);
  const sequences=receipts.map((entry)=>Number(entry.id.split('-').at(-1)));
  assert.deepEqual(sequences,[...sequences].sort((a,b)=>b-a));
  assert.equal(sequences[0],25);
  assert.equal(sequences.at(-1),6);
  const stored=JSON.parse(fs.readFileSync(path.join(f.dir,'purge-receipts.json'),'utf8'));
  assert.equal(stored.length,20);
  assert.equal(fs.statSync(path.join(f.dir,'purge-receipts.json')).mode&0o777,0o600);
});

test('a complete purge receipts itself and keeps the earlier receipts readable', (t)=>{
  const f=fixture(t);
  fs.mkdirSync(path.join(f.dir,'sounds'),{recursive:true});
  fs.writeFileSync(path.join(f.dir,'sounds','mine.mp3'),'x');
  f.tools.clearCategory('reminders');
  const result=f.tools.purgeAll();
  assert.ok(result.ok);assert.ok(result.verified);
  assert.deepEqual(fs.readdirSync(f.dir),['purge-receipts.json']);
  assert.equal(result.receipt.file,'purge-receipts.json');
  assert.match(result.limitations.join(' '),/reçu de purge/i);
  const receipts=f.tools.receipts();
  assert.equal(receipts.length,2);
  const [receipt,older]=receipts;
  assert.equal(receipt.operation,'purge-all');
  assert.equal(older.operation,'clear-category');
  assert.equal(receipt.scope,'.');
  assert.ok(receipt.files.includes('sounds'));
  assert.equal(receipt.files.includes('purge-receipts.json'),false,'the receipt never lists itself');
  assert.ok(receipt.files.every((file)=>!path.isAbsolute(file)&&!file.startsWith('..')));
  assert.equal(receipt.counts.conversations,3);
  assert.equal(receipt.counts.fact,1);
  assert.equal(receipt.counts.bond,2);
  const body=JSON.stringify(receipt);
  for(const secret of ['hello','private session','User fact','likes cats','never export',f.dir]) assert.equal(body.includes(secret),false,`receipt must not contain ${secret}`);
});

test('a corrupt receipt file is ignored instead of blocking a deletion', (t)=>{
  const f=fixture(t);
  fs.writeFileSync(path.join(f.dir,'purge-receipts.json'),'{not json');
  assert.ok(f.tools.clearCategory('reminders').ok);
  const [receipt]=f.tools.receipts();
  assert.equal(receipt.operation,'clear-category');
  assert.equal(receipt.scope,'reminders');
});

test('the receipt export writes a JSON copy once, in 0600, and refuses to overwrite', (t)=>{
  const f=fixture(t);
  f.tools.clearCategory('conversations');
  const target=path.join(f.dir,'receipt-export.json');
  const exported=f.tools.exportReceipt({destination:target});
  assert.equal(exported.ok,true);
  assert.equal(exported.count,1);
  assert.equal(fs.statSync(target).mode&0o777,0o600);
  const body=JSON.parse(fs.readFileSync(target,'utf8'));
  assert.equal(body.kind,'deletion-receipt');
  assert.equal(body.receipts.length,1);
  assert.equal(body.receipts[0].operation,'clear-category');
  assert.equal(JSON.stringify(body).includes('hello'),false,'an exported receipt never carries conversation text');
  const again=f.tools.exportReceipt({destination:target});
  assert.equal(again.ok,false);
  assert.match(again.error,/existe déjà/);
  assert.equal(f.tools.exportReceipt({}).ok,false);
  const named=f.tools.exportReceipt({destination:path.join(f.dir,'one'),id:body.receipts[0].id});
  assert.equal(named.ok,true);
  assert.ok(named.file.endsWith('.json'));
  const one=JSON.parse(fs.readFileSync(named.file,'utf8'));
  assert.equal(one.receipts.length,1);
});
