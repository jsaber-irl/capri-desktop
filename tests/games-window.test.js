'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');const {createGamesWindow}=require('../src/main/games-window');
test('local games open in independent windows and only their own renderer can close them',()=>{
  const handlers=new Map();const ipcMain={handle:(name,fn)=>handlers.set(name,fn),on(){}};const windows=[];
  class FakeWindow extends EventEmitter{constructor(options){super();this.options=options;this.closed=false;this.webContents={mainFrame:{},send(){}};windows.push(this);}isDestroyed(){return this.closed;}show(){}focus(){}removeMenu(){}loadURL(url){this.url=url;}close(){this.closed=true;this.emit('closed');}}
  const reactions=[];
  const games=createGamesWindow({BrowserWindow:FakeWindow,ipcMain,preload:'/game-preload',onReaction:(event)=>reactions.push(event)});
  assert.ok(games.open('tic-tac-toe').ok);assert.ok(games.open('2048').ok);assert.ok(games.open('connect-four').ok);assert.ok(games.open('rock-paper-scissors').ok);assert.ok(games.open('pong').ok);assert.equal(windows.length,5);assert.notEqual(windows[0].url,windows[1].url);assert.match(windows[2].url,/game=connect-four/);assert.match(windows[3].url,/game=rock-paper-scissors/);assert.match(windows[4].url,/game=pong/);assert.equal(games.list().length,5);
  const close=handlers.get('games:close');const denied=close({sender:{},senderFrame:{}});assert.equal(denied.ok,false);
  const own=windows[0];assert.equal(close({sender:own.webContents,senderFrame:own.webContents.mainFrame}).ok,true);assert.equal(windows[0].closed,true);assert.equal(windows[1].closed,false);
  const reaction=handlers.get('games:reaction');assert.equal(reaction({sender:windows[1].webContents,senderFrame:windows[1].webContents.mainFrame},'big-merge').ok,true);
  assert.deepEqual(reactions,[{game:'2048',reaction:'big-merge'}]);
  assert.equal(reaction({sender:{},senderFrame:{}},'capri-win').ok,false);
  assert.equal(reaction({sender:windows[3].webContents,senderFrame:windows[3].webContents.mainFrame},'round-win').ok,true);
  assert.deepEqual(reactions.at(-1),{game:'rock-paper-scissors',reaction:'round-win'});
  assert.equal(reaction({sender:windows[3].webContents,senderFrame:windows[3].webContents.mainFrame},'big-merge').ok,false,'a 2048 reaction does not belong to another game');
});

test('a column move reaches only the open connect-four window and reports its own result',async()=>{
  const handlers=new Map();const listeners=new Map();
  const ipcMain={handle:(name,fn)=>handlers.set(name,fn),on:(name,fn)=>listeners.set(name,fn)};
  const windows=[];
  class FakeWindow extends EventEmitter{constructor(options){super();this.options=options;this.sent=[];this.closed=false;this.webContents={mainFrame:{},send:(channel,payload)=>this.sent.push({channel,payload})};windows.push(this);}isDestroyed(){return this.closed;}show(){}focus(){}loadURL(url){this.url=url;}close(){this.closed=true;this.emit('closed');}}
  const games=createGamesWindow({BrowserWindow:FakeWindow,ipcMain,preload:'/game-preload'});
  assert.deepEqual(await games.moveConnect4(4),{ok:false,error:'not-open'});
  games.open('connect-four');
  assert.deepEqual(await games.moveConnect4(8),{ok:false,error:'bad-column'});
  const pending=games.moveConnect4(4);
  const sent=windows[0].sent.at(-1);
  assert.equal(sent.channel,'games:command');assert.equal(sent.payload.column,3);assert.equal(sent.payload.game,'connect-four');
  const denied=listeners.get('games:move-result')({sender:{},senderFrame:{}},{id:sent.payload.id,ok:true});
  assert.equal(denied,undefined);
  listeners.get('games:move-result')({sender:windows[0].webContents,senderFrame:windows[0].webContents.mainFrame},{id:sent.payload.id,ok:false,error:'full'});
  assert.deepEqual(await pending,{ok:false,error:'full'});
});

test('game windows grow while staying within the display work area',()=>{
  const windows=[];const ipcMain={handle(){},on(){}};
  class FakeWindow extends EventEmitter{constructor(options){super();this.options=options;this.closed=false;this.webContents={mainFrame:{},send(){}};windows.push(this);}isDestroyed(){return this.closed;}show(){}focus(){}removeMenu(){}loadURL(url){this.url=url;}}
  const games=createGamesWindow({BrowserWindow:FakeWindow,ipcMain,preload:'/game-preload',screen:{getPrimaryDisplay:()=>({workAreaSize:{width:900,height:900}})}});
  games.open('tic-tac-toe');games.open('2048');games.open('rock-paper-scissors');
  assert.deepEqual(windows.map(({options})=>[options.width,options.height]),[[560,800],[570,760],[540,570]]);

  const constrained=[];
  class SmallWindow extends FakeWindow{constructor(options){super(options);constrained.push(options);}}
  const small=createGamesWindow({BrowserWindow:SmallWindow,ipcMain,preload:'/game-preload',screen:{getPrimaryDisplay:()=>({workAreaSize:{width:420,height:500}})}});
  small.open('tic-tac-toe');small.open('2048');
  for(const options of constrained){assert.ok(options.width<=388);assert.ok(options.height<=452);}
});

test('game reactions obey the switch, wait between two lines and stay bounded per game session',()=>{
  const handlers=new Map();const ipcMain={handle:(name,fn)=>handlers.set(name,fn),on(){}};const windows=[];const reactions=[];
  class FakeWindow extends EventEmitter{constructor(options){super();this.options=options;this.closed=false;this.webContents={mainFrame:{},send(){}};windows.push(this);}isDestroyed(){return this.closed;}show(){}focus(){}loadURL(url){this.url=url;}close(){this.closed=true;this.emit('closed');}}
  let enabled=true;let clock=1000;
  const games=createGamesWindow({BrowserWindow:FakeWindow,ipcMain,preload:'/game-preload',onReaction:(event)=>reactions.push(event),reactionsEnabled:()=>enabled,now:()=>clock,minIntervalMs:1000,maxPerSession:3});
  games.open('2048');
  const react=handlers.get('games:reaction');
  const from=(win,name)=>react({sender:win.webContents,senderFrame:win.webContents.mainFrame},name);
  const first=windows[0];
  assert.deepEqual(from(first,'big-merge'),{ok:true,reason:''});
  clock+=500;
  assert.deepEqual(from(first,'high-tile'),{ok:false,reason:'too-soon'},'two lines are at least a second apart');
  assert.equal(reactions.length,1);
  assert.equal(from(first,'win').ok,true,'the end of a game is not held back by the interval');
  clock+=1000;
  assert.equal(from(first,'big-merge').ok,true);
  assert.deepEqual(from(first,'big-merge'),{ok:false,reason:'session-limit'},'a session is bounded');
  // a window opened again is a new session
  first.close();
  games.open('2048');
  clock+=1000;
  assert.equal(from(windows[1],'big-merge').ok,true);
  enabled=false;
  assert.deepEqual(from(windows[1],'win'),{ok:false,reason:'quiet'},'the switch silences every game');
  assert.equal(reactions.length,4);
});

test('a cell, a reset and a stop reach only the open game window that owns them',async()=>{
  const handlers=new Map();const listeners=new Map();
  const ipcMain={handle:(name,fn)=>handlers.set(name,fn),on:(name,fn)=>listeners.set(name,fn)};
  const windows=[];
  class FakeWindow extends EventEmitter{constructor(options){super();this.options=options;this.sent=[];this.closed=false;this.webContents={mainFrame:{},send:(channel,payload)=>this.sent.push({channel,payload})};windows.push(this);}isDestroyed(){return this.closed;}show(){}focus(){}loadURL(url){this.url=url;}close(){this.closed=true;this.emit('closed');}}
  const games=createGamesWindow({BrowserWindow:FakeWindow,ipcMain,preload:'/game-preload'});
  assert.deepEqual(await games.moveTicTacToe(5),{ok:false,error:'not-open'});
  games.open('tic-tac-toe');
  assert.deepEqual(await games.moveTicTacToe(0),{ok:false,error:'bad-cell'});
  assert.deepEqual(await games.moveTicTacToe(10),{ok:false,error:'bad-cell'});
  const move=games.moveTicTacToe(5);
  const sent=windows[0].sent.at(-1);
  assert.equal(sent.channel,'games:command');
  assert.equal(sent.payload.game,'tic-tac-toe');assert.equal(sent.payload.action,'move');assert.equal(sent.payload.cell,5);
  listeners.get('games:move-result')({sender:windows[0].webContents,senderFrame:windows[0].webContents.mainFrame},{id:sent.payload.id,ok:true});
  assert.deepEqual(await move,{ok:true});
  // another page's answer to the same request changes nothing
  const denied=games.moveTicTacToe(4);
  const deniedRequest=windows[0].sent.at(-1).payload;
  assert.equal(listeners.get('games:move-result')({sender:{},senderFrame:{}},{id:deniedRequest.id,ok:true}),undefined);
  listeners.get('games:move-result')({sender:windows[0].webContents,senderFrame:windows[0].webContents.mainFrame},{id:deniedRequest.id,ok:true});
  assert.deepEqual(await denied,{ok:true});
  // a cell the board refuses comes back with the window's own reason
  const taken=games.moveTicTacToe(5);
  const takenRequest=windows[0].sent.at(-1).payload;
  listeners.get('games:move-result')({sender:windows[0].webContents,senderFrame:windows[0].webContents.mainFrame},{id:takenRequest.id,ok:false,error:'taken'});
  assert.deepEqual(await taken,{ok:false,error:'taken'});
  const reset=games.commandGame('tic-tac-toe','reset');
  const resetRequest=windows[0].sent.at(-1).payload;
  assert.equal(resetRequest.action,'reset');
  listeners.get('games:move-result')({sender:windows[0].webContents,senderFrame:windows[0].webContents.mainFrame},{id:resetRequest.id,ok:true});
  assert.deepEqual(await reset,{ok:true});
  // stopping closes the window: the reply is immediate, the window closes itself
  assert.deepEqual(await games.commandGame('tic-tac-toe','stop'),{ok:true});
  assert.equal(windows[0].sent.at(-1).payload.action,'stop');
  assert.deepEqual(await games.commandGame('doom','reset'),{ok:false,error:'unknown-game'});
  assert.deepEqual(await games.commandGame('2048','cheat'),{ok:false,error:'unknown-command'});
  assert.deepEqual(await games.commandGame('2048','reset'),{ok:false,error:'not-open'});
});
