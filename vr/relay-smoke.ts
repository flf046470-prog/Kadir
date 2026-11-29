// Run only on a disposable migrated test database. Uses two real cookie sessions and a third user.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createTestUser } from "../src/db/test-helpers";
import { db } from "../src/db/client";
import { matches } from "../src/db/schema";
import { createSession } from "../src/auth/session";
import { inviteToVirtualDate, respondToInvite } from "../src/db/virtual-dates";
import { grantVrDevice } from "../src/db/vr-grants";
import { blockUser } from "../src/db/interactions";
import { virtualDateAllowance } from "../src/db/entitlements";
const WS = require("next/dist/compiled/ws");
async function main() {
  if (!process.env.DATABASE_URL?.endsWith("/fiorematch_test")) throw Error("Requires fiorematch_test");
  const [a,b,c] = await Promise.all([createTestUser(),createTestUser(),createTestUser()]);
  const [userAId,userBId] = [a,b].sort();
  const [match] = await db.insert(matches).values({userAId,userBId}).returning();
  const i=await inviteToVirtualDate(a,match.id);
  if(!i.ok) throw Error(i.reason);
  await respondToInvite(b,i.inviteId,"accept");
  for(const [idx,user] of [a,b,c].entries()) assert(await grantVrDevice(user, "test-"+i.inviteId+"-"+idx));
  assert.equal(await grantVrDevice(c,"test-"+i.inviteId+"-0"),false);
  const tokens=await Promise.all([a,b,c].map(createSession));
  const relay=spawn(process.execPath,["--import","tsx","vr/relay.ts"],{env:{...process.env,
    VR_ORIGIN:"https://alpha.test",VR_PORT:"18787",VR_TEST_MEMBERS:[a,b,c].join(","),
    FEATURE_FLAGS:JSON.stringify({virtual_dates:{rollout:100}})},stdio:"inherit"});
  const connect=(n:number)=>new Promise<any>((resolve,reject)=>{
    const s=new WS("ws://127.0.0.1:18787/vr-room/"+i.inviteId,{headers:{origin:"https://alpha.test",cookie:"fm_session="+tokens[n].token}});
    s.once("error",reject);s.once("message",(data:Buffer)=>{assert.equal(JSON.parse(data.toString()).type,"seat");resolve(s);});
  });
  try {
    let first;
    for(let n=0;n<50&&!first;n++){try{first=await connect(0);}catch{await delay(100);}}
    assert.ok(first);
    await assert.rejects(connect(2));
    first.send("ready");await delay(900);assert.equal((await virtualDateAllowance(a)).used,0);
    const second=await connect(1);
    const live=Promise.all([once(first,"message"),once(second,"message")]);second.send("ready");
    for(const [msg] of await live)assert.equal(JSON.parse(msg.toString()).type,"live");
    for(const [from,to,type,len] of [[first,second,1,641],[second,first,2,87]]){
      const packet=Buffer.alloc(len,7);packet[0]=type;const delivered=once(to,"message");from.send(packet);
      assert.deepEqual((await delivered)[0],packet);
    }
    const disconnected=once(second,"close");first.close();await disconnected;
    const left=await connect(0),right=await connect(1);
    const again=Promise.all([once(left,"message"),once(right,"message")]);left.send("ready");right.send("ready");await again;
    assert.equal((await virtualDateAllowance(a)).used,1);
    const closed=Promise.all([once(left,"close"),once(right,"close")]);await blockUser(a,b);await closed;
    await assert.rejects(connect(1));
    console.log("PASS: two sessions, rejected third party, audio and pose frames, reconnect accounting, block termination");
  } finally {relay.kill();}
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1);});
