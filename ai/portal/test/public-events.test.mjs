import test from 'node:test';
import assert from 'node:assert/strict';
import { publicEvent } from '../codex.mjs';
test('Private reasoning, tools and account events never reach the browser',()=>{
 for(const method of ['item/reasoning/summaryTextDelta','item/reasoning/textDelta','item/commandExecution/outputDelta','account/updated','mcpServer/oauthLogin/completed'])assert.equal(publicEvent({method,params:{delta:'private',accessToken:'secret'}}),null);
 assert.equal(publicEvent({method:'item/completed',params:{item:{type:'reasoning',text:'private'}}}),null);
});
test('Only visible assistant text is forwarded',()=>{
 assert.deepEqual(publicEvent({method:'item/agentMessage/delta',params:{threadId:'t',itemId:'i',delta:'Hei',private:'secret'}}),{type:'delta',threadId:'t',itemId:'i',text:'Hei'});
 assert.deepEqual(publicEvent({method:'item/completed',params:{threadId:'t',item:{type:'agentMessage',id:'i',text:'Hei'}}}),{type:'message',threadId:'t',itemId:'i',text:'Hei'});
});
