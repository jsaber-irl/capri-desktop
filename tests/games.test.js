'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const tic=require('../src/renderer/games/tic-tac-toe');const game2048=require('../src/renderer/games/2048');const connect4=require('../src/renderer/games/connect-four');const rps=require('../src/renderer/games/rock-paper-scissors');
test('tic-tac-toe rejects occupied and completed moves and Capri takes a legal response',()=>{
  let state={board:Array(9).fill(null),over:null};state=tic.move(state,0);assert.equal(state.board[0],'X');assert.equal(state.board.filter(Boolean).length,2);assert.equal(tic.move(state,0),state);
  assert.equal(tic.winner(['X','X','X',null,null,null,null,null,null]),'X');assert.equal(tic.winner(['X','O','X','X','O','O','O','X','X']),'draw');
});
test('connect four stacks tokens, detects four in a row and Capri wins or blocks immediately',()=>{
  let state=connect4.fresh();state=connect4.playerMove(state,3);assert.equal(state.board[connect4.index(5,3)],'user');
  const stacked=connect4.playerMove(state,3);assert.equal(stacked.board[connect4.index(4,3)],'user');assert.equal(stacked.board[connect4.index(5,3)],'user');
  const full=Array(42).fill(null);for(let r=0;r<6;r++)full[connect4.index(r,0)]=r%2?'capri':'user';
  assert.equal(connect4.playerMove({board:full,over:null,last:null},0).board[connect4.index(0,0)],full[connect4.index(0,0)]);
  const line=Array(42).fill(null);for(let c=0;c<4;c++)line[connect4.index(5,c)]='user';assert.equal(connect4.winner(line),'user');
  const win=Array(42).fill(null);for(let c=0;c<3;c++)win[connect4.index(5,c)]='capri';
  assert.equal(connect4.winningColumn(win,'capri'),3);assert.equal(connect4.capriMove({board:win,over:null,last:null},()=>0.9).over,'capri');
  const danger=Array(42).fill(null);for(let c=0;c<3;c++)danger[connect4.index(5,c)]='user';
  assert.equal(connect4.capriMove({board:danger,over:null,last:null},()=>0).board[connect4.index(5,3)],'capri');
});
test('2048 merges without chaining a newly merged tile and leaves unchanged boards alone',()=>{
  const board=[2,2,4,0,0,0,0,0,0,0,0,0,0,0,0,0];const result=game2048.move(board,'left',()=>0.99);
  assert.deepEqual(result.board.slice(0,4),[4,4,0,0]);assert.equal(result.changed,true);
  assert.equal(game2048.move(Array(16).fill(0),'left').changed,false);
});
test('rock paper scissors awards each round to the beating move and ends the match at three points',()=>{
  assert.equal(rps.verdict('rock','scissors'),'user');assert.equal(rps.verdict('paper','rock'),'user');assert.equal(rps.verdict('scissors','paper'),'user');
  assert.equal(rps.verdict('scissors','rock'),'capri');assert.equal(rps.verdict('paper','paper'),'draw');
  let state=rps.fresh();
  const first=rps.play(state,'rock',()=>0.99); // Capri answers scissors
  assert.equal(first.capri,'scissors');assert.equal(first.outcome,'user');assert.equal(first.state.score.user,1);assert.equal(first.streak,1);
  state=first.state;
  for(let i=0;i<2;i++) state=rps.play(state,'rock',()=>0.99).state; // two more rock-vs-scissors points
  assert.equal(state.score.user,3);assert.equal(state.over,'user');assert.equal(rps.play(state,'rock').outcome,null,'a finished match takes no more moves');
  assert.equal(state.last.user,'rock');assert.equal(state.score.capri,0);
});

test('rock paper scissors keeps a streak per side, resets it on a draw and clamps an odd random',()=>{
  let state=rps.fresh();const round=(move,roll)=>rps.play(state,move,()=>roll);
  let r=round('rock',0.5);assert.equal(r.capri,'paper');assert.equal(r.outcome,'capri');assert.deepEqual(r.state.streak,{owner:'capri',count:1});
  state=r.state;r=round('rock',0.5);assert.deepEqual(r.state.streak,{owner:'capri',count:2});
  state=r.state;r=round('rock',0.99);assert.deepEqual(r.state.streak,{owner:'user',count:1},'a different winner restarts the streak');
  state=r.state;r=round('rock',0.33);assert.equal(r.outcome,'draw');assert.deepEqual(r.state.streak,{owner:null,count:0});assert.deepEqual(r.state.score,{user:1,capri:2,draws:1});
  assert.equal(rps.play(state,'bomb').outcome,null,'an unknown move plays nothing');
  assert.equal(rps.play(rps.fresh(),'rock',()=>4).capri,'scissors','an out-of-range random still picks a real move');
  assert.equal(rps.play(rps.fresh(),'rock',()=>-2).capri,'rock');
});

test('Gaming Mode quiet tick cancels autonomous activity and skips its normal work',async()=>{
  global.matchMedia ||= (()=>({matches:false,addEventListener(){}}));
  const {Life}=await import('../src/renderer/js/life.js');let stopped=0,cancelled=0;
  Life.prototype.tick.call({paused:false,quietMode:true,run:{},cancel(){cancelled++;this.run=null;},stopPhones(){stopped++;},music(){throw Error('should not tick music')},free(){throw Error('should not check activity')} });
  assert.equal(cancelled,1);assert.equal(stopped,1);
});
