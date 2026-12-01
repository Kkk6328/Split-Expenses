import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import worker from '../line-backend/worker.js';

test('itinerary uses book membership, protects private notes and checks author revisions', async t => {
 const sqlite=new DatabaseSync(':memory:');
 t.after(()=>sqlite.close());
 sqlite.exec(await readFile(new URL('../line-backend/schema.sql',import.meta.url),'utf8'));
 sqlite.exec(`INSERT INTO books VALUES ('trip','owner',1,'{}'),('deleted','owner',1,'{"deletedAt":123}');
  INSERT INTO memberships VALUES ('trip','owner'),('trip','friend'),('deleted','owner');`);
 const env={APP_ORIGIN:'https://example.test',LINE_CHANNEL_ID:'channel',DB:{
  prepare(sql){
   const stmt=sqlite.prepare(sql);
   return {bind(...values){return bind(values)},...bind([])};
   function bind(values){
    const params=sql.includes('?1')?[Object.fromEntries(values.map((value,index)=>['?'+(index+1),value]))]:values;
    return {
     first:()=>stmt.get(...params),
     all:()=>({results:stmt.all(...params)}),
     run:()=>({meta:{changes:stmt.run(...params).changes}})
    };
   }
  }
 }};
 t.mock.method(globalThis,'fetch',async (url,init)=>{
  assert.equal(url,'https://api.line.me/oauth2/v2.1/verify');
  return Response.json({sub:init.body.get('id_token')});
 });
 async function api(user,action,fields={},status=200){
  const req=new Request(env.APP_ORIGIN,{method:'POST',headers:user?{Authorization:'Bearer '+user}:{},
   body:JSON.stringify({action,groupId:'trip',...fields})});
  const response=await worker.fetch(req,env);
  const payload=await response.json();
  assert.equal(response.status,status,JSON.stringify(payload));
  return payload;
 }
 const record={id:'stop',revision:'',date:'2026-12-02',time:'16:00',place:'廣藏市場',
  note:'只有作者知道',privateNote:true};
 await api('owner','saveItinerary',{...record,date:'2026-02-30'},400);
 await api('owner','saveItinerary',record);
 await api('owner','saveItinerary',record);
 const {items:[own]}=await api('owner','listItinerary');
 assert.equal(own.personalNote,record.note);
 assert.equal(own.sharedNote,'');
 assert.equal(own.privateNote,true);
 assert.equal(own.canEdit,true);
 const {items}=await api('friend','listItinerary');
 assert.deepEqual(items,[{id:'stop',date:record.date,time:record.time,endTime:'',place:record.place,address:'',openingHours:'',transport:[],
  sharedNote:'',personalNote:'',note:'',privateNote:false,canEdit:false,revision:'',sharedRevision:own.revision}]);
 await api('outsider','listItinerary',{},403);
 await api('owner','listItinerary',{groupId:'deleted'},403);
 await api('friend','saveItinerary',{...record,revision:own.revision},409);
 await api('friend','deleteItinerary',{id:record.id,revision:own.revision},409);
 await api('friend','saveItinerary',{id:record.id,date:record.date,time:record.time,place:record.place,
  revision:own.revision,sharedOnly:true,sharedNote:'共用補充'});
 const {items:[converted]}=await api('owner','listItinerary');
 assert.equal(converted.personalNote,record.note);
 assert.equal(converted.sharedNote,'共用補充');
 await api('owner','saveItinerary',{id:record.id,date:record.date,time:record.time,place:record.place,
  revision:converted.revision,sharedNote:record.note,personalNote:record.note});
 const {items:[shared]}=await api('friend','listItinerary');
 assert.equal(shared.sharedNote,record.note);
 assert.equal(shared.personalNote,'');
 const {items:[legacy]}=await api('owner','listItinerary');
 const {note,privateNote,...stop}=record;
 const dual={...stop,revision:legacy.revision,sharedNote:'大家都看得到',personalNote:'只給自己'};
 await api('owner','saveItinerary',{...dual,personalNote:'字'.repeat(1001)},400);
 await api('owner','saveItinerary',dual);
 const {items:[updated],notesVersion}=await api('owner','listItinerary');
 assert.equal(notesVersion,2);
 assert.equal(updated.sharedNote,dual.sharedNote);
 assert.equal(updated.personalNote,dual.personalNote);
 const {items:[publicView]}=await api('friend','listItinerary');
 assert.equal(publicView.sharedNote,dual.sharedNote);
 assert.equal(publicView.personalNote,'');
 assert.equal(JSON.stringify(publicView).includes(dual.personalNote),false);
 await api('friend','saveItinerary',{...dual,revision:updated.revision},409);
 await api('owner','saveItinerary',{...record,revision:updated.revision},409);
 await api('owner','deleteItinerary',{id:record.id,revision:legacy.revision},409);
 await api('owner','saveItinerary',{...dual,revision:updated.revision,sharedNote:''});
 const {items:[privateOnly]}=await api('owner','listItinerary');
 assert.equal(privateOnly.sharedNote,'');
 assert.equal(privateOnly.personalNote,dual.personalNote);
 const range={...dual,revision:privateOnly.revision,endTime:'17:30'};
 for(const invalid of [{time:''},{endTime:'15:30'},{endTime:range.time},{endTime:'24:00'}])
  await api('owner','saveItinerary',{...range,...invalid},400);
 await api('owner','saveItinerary',range);
 const {items:[ranged],timeRangeVersion}=await api('owner','listItinerary');
 assert.equal(timeRangeVersion,1);
 assert.equal(ranged.time,range.time);
 assert.equal(ranged.endTime,range.endTime);
 const {items:[memberRange]}=await api('friend','listItinerary');
 assert.equal(memberRange.endTime,range.endTime);
 assert.equal(memberRange.personalNote,'');
 await api('owner','saveItinerary',{...dual,revision:ranged.revision},409);
 await api('owner','saveItinerary',{...range,revision:ranged.revision,endTime:''});
 const {items:[cleared]}=await api('owner','listItinerary');
 assert.equal(cleared.endTime,'');
 assert.equal(cleared.time,range.time);
 const details={...range,revision:cleared.revision,address:'  서울 종로구 율곡로1길 7  ',
  openingHours:'11:30–15:00\n17:30–21:00'};
 await api('owner','saveItinerary',{...details,address:'字'.repeat(241)},400);
 await api('owner','saveItinerary',{...details,openingHours:42},400);
 await api('owner','saveItinerary',details);
 const {items:[publicDetails],placeDetailsVersion}=await api('friend','listItinerary');
 assert.equal(placeDetailsVersion,1);
 assert.equal(publicDetails.address,details.address.trim());
 assert.equal(publicDetails.openingHours,details.openingHours);
 assert.equal(publicDetails.personalNote,'');
 const {items:[ownDetails]}=await api('owner','listItinerary');
 await api('owner','saveItinerary',{...range,revision:ownDetails.revision},409);
 await api('owner','saveItinerary',{...details,revision:ownDetails.revision,address:'',openingHours:''});
 const {items:[clearedDetails]}=await api('owner','listItinerary');
 assert.equal(clearedDetails.address,'');
 assert.equal(clearedDetails.openingHours,'');
 assert.equal(clearedDetails.personalNote,details.personalNote);
 const transport=[{method:'地鐵 4 號線 → 明洞站',duration:'19 分鐘',cost:'₩1,550／人'},
  {method:'計程車',duration:'11 分鐘',cost:'₩5,900／車'}];
 const withTransport={...details,revision:clearedDetails.revision,transport};
 await api('owner','saveItinerary',{...withTransport,transport:[{method:'步行',duration:'10 分鐘',cost:0}]},400);
 await api('owner','saveItinerary',withTransport);
 const {items:[transportItem],transportVersion}=await api('friend','listItinerary');
 assert.equal(transportVersion,1);
 assert.deepEqual(transportItem.transport,transport);
 assert.equal(transportItem.personalNote,'');
 const {items:[ownedTransport]}=await api('owner','listItinerary');
 await api('owner','saveItinerary',{...details,revision:ownedTransport.revision},409);
 await api('owner','saveItinerary',{...withTransport,revision:ownedTransport.revision,transport:[]});
 const {items:[clearedTransport]}=await api('owner','listItinerary');
 assert.deepEqual(clearedTransport.transport,[]);
 assert.equal(clearedTransport.sharedNote,details.sharedNote);
 assert.equal(clearedTransport.personalNote,details.personalNote);
 const sharedEdit={id:record.id,revision:clearedTransport.sharedRevision,date:'2026-12-03',time:'14:00',endTime:'15:00',
  place:'換到下一天',address:'新地址',openingHours:'14:00 起',transport,sharedNote:'旅伴更新',sharedOnly:true};
 await api('outsider','saveItinerary',sharedEdit,403);
 await api('friend','saveItinerary',{...sharedEdit,revision:''},400);
 await api('friend','saveItinerary',{...sharedEdit,personalNote:'嘗試修改私人備註'},400);
 await api('friend','saveItinerary',sharedEdit);
 await api('friend','saveItinerary',sharedEdit,409);
 const {items:[friendEdit]}=await api('friend','listItinerary');
 assert.equal(friendEdit.sharedNote,sharedEdit.sharedNote);
 assert.equal(friendEdit.date,sharedEdit.date);
 assert.equal(friendEdit.time,sharedEdit.time);
 assert.equal(friendEdit.endTime,sharedEdit.endTime);
 assert.equal(friendEdit.place,sharedEdit.place);
 assert.equal(friendEdit.address,sharedEdit.address);
 assert.deepEqual(friendEdit.transport,transport);
 assert.equal(friendEdit.personalNote,'');
 await api('friend','deleteItinerary',{id:record.id,revision:friendEdit.sharedRevision},409);
 const {items:[ownerAfterFriend]}=await api('owner','listItinerary');
 assert.equal(ownerAfterFriend.personalNote,details.personalNote);
 assert.equal(ownerAfterFriend.canEdit,true);
 await api('owner','saveItinerary',{...record,id:'private-stop'});
 sqlite.exec(`UPDATE books SET data='{"expenses":[{"title":"secret expense"}],"members":[{"name":"secret member"}]}' WHERE id='trip'`);
 await api('friend','saveItineraryShare',{date:''},403);
 await api(null,'saveItineraryShare',{date:''},401);
 await api(null,'list',{},401);
 await api(null,'getSharedItinerary',{token:'invalid'},404);
 const {share}=await api('owner','saveItineraryShare',{date:'2026-12-03'});
 const guestView=await api(null,'getSharedItinerary',{token:share.token});
 assert.deepEqual(guestView,{items:[{
  date:'2026-12-03',time:'14:00',endTime:'15:00',place:sharedEdit.place,
  address:sharedEdit.address,openingHours:sharedEdit.openingHours,sharedNote:sharedEdit.sharedNote,
  transport:transport.map(({method,duration})=>({method,duration}))
 }]});
 await api('friend','saveItinerary',{...sharedEdit,revision:friendEdit.sharedRevision,place:'旅伴調整'});
 assert.equal((await api(null,'getSharedItinerary',{token:share.token})).items[0].place,'旅伴調整');
 const allDays=await api('owner','saveItineraryShare',{date:''});
 assert.equal(allDays.share.token,share.token);
 const {items:guestItems}=await api(null,'getSharedItinerary',{token:share.token});
 assert.equal(guestItems.length,2);
 assert.equal(guestItems[0].sharedNote,null);
 assert.equal(Object.hasOwn(guestItems[0],'personalNote'),false);
 await api('friend','revokeItineraryShare',{},403);
 await api('owner','revokeItineraryShare');
 await api(null,'getSharedItinerary',{token:share.token},404);
 const renewed=await api('owner','saveItineraryShare',{date:''});
 const image='data:image/jpeg;base64,/9j/AA==';
 sqlite.prepare('UPDATE books SET data=? WHERE id=?').run(JSON.stringify({
  expenses:[{title:'private expense'}],members:[{name:'private member'}],
  travelPhrases:[{category:'taxi',zh:'請停車',ko:'세워 주세요.',creatorName:'private owner'}],
  bookNotes:[{id:'packing',category:'清單',title:'出發',text:'帶外套',images:[image],creatorName:'private owner'}]
 }),'trip');
 const token=renewed.share.token;
 assert.deepEqual(await api(null,'getGuestSections',{token}),{phrases:null,notes:null});
 await api(null,'getSharedNoteImages',{token,noteId:'packing'},404);
 await api('friend','saveItineraryShare',{date:'',phrases:true,notes:true},403);
 await api('owner','saveItineraryShare',{date:'',phrases:true,notes:true});
 const {share:withTabs}=await api('owner','getItineraryShare');
 assert.deepEqual(withTabs,{token,date:'',phrases:1,notes:1});
 assert.deepEqual(await api(null,'getGuestSections',{token}),{
  phrases:[{category:'taxi',zh:'請停車',ko:'세워 주세요.'}],
  notes:[{id:'packing',category:'清單',title:'出發',text:'帶外套',imageCount:1}]
 });
 assert.deepEqual(await api(null,'getSharedNoteImages',{token,noteId:'packing'}),{images:[image]});
 await api('owner','saveItineraryShare',{date:'',phrases:true,notes:false});
 await api(null,'getSharedNoteImages',{token,noteId:'packing'},404);
 assert.equal((await api(null,'getGuestSections',{token})).notes,null);
 assert.notEqual(renewed.share.token,share.token);
 sqlite.exec(`UPDATE books SET data='{"deletedAt":123}' WHERE id='trip'`);
 await api(null,'getSharedItinerary',{token:renewed.share.token},404);
 sqlite.exec(`UPDATE books SET data='{}' WHERE id='trip'`);
 const {items:liveItems}=await api('owner','listItinerary');
 for(const item of liveItems)await api('owner','deleteItinerary',{id:item.id,revision:item.revision});
 assert.deepEqual(await api('friend','listItinerary'),{items:[],notesVersion:2,timeRangeVersion:1,placeDetailsVersion:1,transportVersion:1});
});
