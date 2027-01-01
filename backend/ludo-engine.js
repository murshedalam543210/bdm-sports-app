// BDM Sports Ludo Royale deterministic rules engine.
export const FINISHED = 58;
export const SAFE_SQUARES = new Set([0,8,13,21,26,34,39,47]);
const COLORS=["RED","GREEN","YELLOW","BLUE"], STARTS=[0,13,26,39];
export function createMatch({roomId,players,now=new Date().toISOString()}) {
 if(!Array.isArray(players)||![2,4].includes(players.length)) throw new Error("Ludo supports exactly 2 or 4 players");
 if(new Set(players.map(p=>p.uid)).size!==players.length||players.some(p=>typeof p.uid!=="string"||!p.uid)) throw new Error("Each player must have a unique uid");
 const seats=players.length===2?[0,2]:[0,1,2,3];
 return {roomId,status:"WAITING",mode:players.length===2?"TWO_PLAYER":"FOUR_PLAYER",
 players:players.map((p,i)=>({uid:p.uid,displayName:String(p.displayName||"Player").slice(0,32),kind:p.kind==="BOT"?"BOT":"HUMAN",color:COLORS[seats[i]],startOffset:STARTS[seats[i]],tokens:[-1,-1,-1,-1],sixesInRow:0})),
 currentPlayer:0,diceValue:null,phase:"ROLL",winnerUid:null,createdAt:now,updatedAt:now,version:1};
}
export function startMatch(match,now=new Date().toISOString()){
 if(!match||match.status!=="WAITING"||![2,4].includes(match.players?.length)) throw new Error("Room cannot be started");
 const next=structuredClone(match);next.status="ACTIVE";next.updatedAt=now;next.version++;return next;
}
export function legalMoves(match,uid){
 const i=match?.players?.findIndex(p=>p.uid===uid)??-1;
 if(i<0||i!==match.currentPlayer||match.phase!=="MOVE"||!match.diceValue)return [];
 const p=match.players[i];
 return p.tokens.flatMap((pos,t)=>{if(pos===FINISHED)return [];if(pos===-1)return match.diceValue===6?[t]:[];const target=pos+match.diceValue;if(target>FINISHED)return [];if(target<52&&crossesBlockade(match,i,pos,match.diceValue))return [];if(target<52&&opponentBlockade(match,i,target))return [];return [t];});
}
export function rollDice(match,uid,value,now=new Date().toISOString()){
 assertTurn(match,uid,"ROLL");if(!Number.isInteger(value)||value<1||value>6)throw new Error("Invalid dice value");
 const n=structuredClone(match),p=n.players[n.currentPlayer];
 if(value===6)p.sixesInRow+=1;else p.sixesInRow=0;
 if(p.sixesInRow>=3){p.sixesInRow=0;n.currentPlayer=(n.currentPlayer+1)%n.players.length;n.diceValue=null;n.phase="ROLL";}
 else {
   n.diceValue=value;
   const moves=legalMoves(n,uid);
   if(moves.length)n.phase="MOVE";
   else {n.diceValue=null;n.phase="ROLL";if(value!==6)n.currentPlayer=(n.currentPlayer+1)%n.players.length;}
 }
 n.updatedAt=now;n.version++;return n;
}
export function applyMove(match,uid,tokenIndex,now=new Date().toISOString()){
 assertTurn(match,uid,"MOVE");if(!Number.isInteger(tokenIndex)||!legalMoves(match,uid).includes(tokenIndex))throw new Error("Illegal token move");
 const n=structuredClone(match),i=n.currentPlayer,p=n.players[i],from=p.tokens[tokenIndex],to=from===-1?0:from+n.diceValue;p.tokens[tokenIndex]=to;const captured=[];
 if(to<52){const square=(p.startOffset+to)%52;if(!SAFE_SQUARES.has(square))n.players.forEach((o,oi)=>{if(oi===i)return;const hits=o.tokens.map((pos,t)=>({pos,t})).filter(x=>x.pos>=0&&x.pos<52&&(o.startOffset+x.pos)%52===square);if(hits.length===1){o.tokens[hits[0].t]=-1;o.sixesInRow=0;captured.push({uid:o.uid,tokenIndex:hits[0].t});}});}
 const won=p.tokens.every(x=>x===FINISHED);n.winnerUid=won?uid:null;n.status=won?"COMPLETED":"ACTIVE";
 if(!won&&n.diceValue!==6&&captured.length===0){n.currentPlayer=(n.currentPlayer+1)%n.players.length;n.players.forEach(x=>x.sixesInRow=0);}
 n.phase="ROLL";n.diceValue=null;n.updatedAt=now;n.version++;return {match:n,captured};
}
function crossesBlockade(m,i,pos,dice){const p=m.players[i];for(let s=1;s<=dice;s++){const sq=(p.startOffset+pos+s)%52;if(m.players.some((o,oi)=>oi!==i&&o.tokens.filter(x=>x>=0&&x<52&&(o.startOffset+x)%52===sq).length>=2))return true;}return false;}
function opponentBlockade(m,i,pos){const p=m.players[i],sq=(p.startOffset+pos)%52;return m.players.some((o,oi)=>oi!==i&&o.tokens.filter(x=>x>=0&&x<52&&(o.startOffset+x)%52===sq).length>=2);}
function assertTurn(m,uid,phase){if(!m||m.status!=="ACTIVE")throw new Error("Match is not active");if(m.players[m.currentPlayer]?.uid!==uid)throw new Error("Not your turn");if(m.phase!==phase)throw new Error("Invalid game phase");}
