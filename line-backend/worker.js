const fail=(s,n=400)=>{throw Object.assign(Error(s),{status:n})};
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(x);
export function validate(g){if(!g||!validId(g.id)||typeof g.name!=='string'||!g.name.trim()||g.name.length>60||!Array.isArray(g.members)||!g.members.length||g.members.length>30||!Array.isArray(g.expenses)||g.expenses.length>1000||!Array.isArray(g.settlements)||g.settlements.length>1000)fail('帳本格式錯誤');const ids=g.members.map(m=>m.id);if(new Set(ids).size!==ids.length||g.members.some(m=>!validId(m.id)||typeof m.name!=='string'||!m.name||m.name.length>40))fail('成員格式錯誤');for(const e of g.expenses){if(!validId(e.id)||typeof e.title!=='string'||!e.title||e.title.length>80||!Number.isFinite(e.amount)||e.amount<=0||!Number.isFinite(e.rate)||e.rate<=0||!Number.isSafeInteger(e.baseCents)||e.baseCents<1||e.baseCents!==Math.round(e.amount*e.rate*100)||!ids.includes(e.payer)||!Array.isArray(e.split)||!e.split.length||new Set(e.split).size!==e.split.length||e.split.some(id=>!ids.includes(id)))fail('費用格式錯誤')}for(const s of g.settlements)if(!validId(s.id)||!ids.includes(s.from)||!ids.includes(s.to)||s.from===s.to||!Number.isSafeInteger(s.amount)||s.amount<=0)fail('還款格式錯誤');if(JSON.stringify(g).length>500000)fail('帳本容量已滿')}
function applyLineProfile(member, verified) {
 const displayName=typeof verified.name==='string'?verified.name.trim().slice(0,40):'';
 if(!displayName)return;
 member.lineName=displayName;
 const picture=typeof verified.picture==='string'?verified.picture:'';
 if(picture.length<=2048&&/^https:\/\/profile\.line-scdn\.net\/[a-zA-Z0-9_/?&=.%+~-]+$/.test(picture))member.linePicture=picture;
 else delete member.linePicture;
}
const itineraryTable=`CREATE TABLE IF NOT EXISTS book_itinerary (
  book_id TEXT NOT NULL, id TEXT NOT NULL, author TEXT NOT NULL,
  date TEXT NOT NULL, time TEXT NOT NULL, place TEXT NOT NULL,
  note TEXT NOT NULL, private_note INTEGER NOT NULL, revision TEXT NOT NULL,
  PRIMARY KEY (book_id, id)
 )`;

const itineraryShareTable=`CREATE TABLE IF NOT EXISTS itinerary_shares (
 book_id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, date TEXT NOT NULL
)`;

const guestSectionsTable=`CREATE TABLE IF NOT EXISTS itinerary_guest_sections (
 token TEXT PRIMARY KEY, phrases INTEGER NOT NULL, notes INTEGER NOT NULL
)`;

async function publicGuestSections(db,body){
 const {token}=body;
 if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))fail('行程分享連結無效',404);
 await db.prepare(itineraryShareTable).run();
 await db.prepare(guestSectionsTable).run();
 const share=await db.prepare(`SELECT b.id,b.data,c.phrases,c.notes FROM itinerary_shares s
  JOIN books b ON b.id=s.book_id LEFT JOIN itinerary_guest_sections c ON c.token=s.token
  WHERE s.token=? AND NOT COALESCE(json_extract(b.data,'$.deletedAt'),0)`).bind(token).first();
 if(!share)fail('行程分享已關閉或連結無效',404);
 const book=JSON.parse(share.data);
 const notes=share.notes?(book.bookNotes||[]):null;
 const safeImages=images=>Array.isArray(images)?images.filter(src=>typeof src==='string'&&/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(src)).slice(0,3):[];
 if(body.action==='getSharedNoteImages'){
  const note=notes?.find(item=>item.id===body.noteId);
  if(!note)fail('記事不存在或未分享',404);
  if(!note.imageCount)return {images:safeImages(note.images)};
  const row=await db.prepare("SELECT data FROM book_media WHERE book_id=? AND kind='note' AND target_id=?")
   .bind(share.id,note.id).first();
  return {images:safeImages(row?JSON.parse(row.data).images:[])};
 }
 return {
  phrases:share.phrases?(book.travelPhrases||[]).map(({category,zh,ko,phonetic})=>({category,zh,ko,phonetic})):null,
  notes:notes?.map(({id,category,title,text,address,purchaseNote,purchased,imageCount,images})=>({
   id,category,title,text,address,purchaseNote,purchased,imageCount:imageCount||safeImages(images).length
  }))??null
 };
}

async function publicItinerary(db, token){
 if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))fail('行程分享連結無效',404);
 await db.prepare(itineraryShareTable).run();
 const share=await db.prepare(`SELECT s.book_id,s.date FROM itinerary_shares s
  JOIN books b ON b.id=s.book_id
  WHERE s.token=? AND NOT COALESCE(json_extract(b.data,'$.deletedAt'),0)`).bind(token).first();
 if(!share)fail('行程分享已關閉或連結無效',404);
 await db.prepare(itineraryTable).run();
 const {results}=await db.prepare(`SELECT i.date,substr(i.time,1,5) AS time,substr(i.time,7) AS endTime,i.place,
  CASE WHEN i.private_note=2 THEN json_extract(i.note,'$.address') END AS address,
  CASE WHEN i.private_note=2 THEN json_extract(i.note,'$.openingHours') END AS openingHours,
  CASE i.private_note WHEN 0 THEN i.note WHEN 2 THEN json_extract(i.note,'$.shared') END AS sharedNote,
  CASE WHEN i.private_note=2 THEN json_extract(i.note,'$.transport') END AS transportJson
  FROM book_itinerary i JOIN itinerary_shares s ON s.book_id=i.book_id AND s.token=?
  JOIN books b ON b.id=s.book_id AND NOT COALESCE(json_extract(b.data,'$.deletedAt'),0)
  WHERE (s.date='' OR i.date=s.date)
  ORDER BY i.date, i.time='', i.time, i.id`).bind(token).all();
 return {items:results.map(({transportJson,...item})=>({...item,
  transport:JSON.parse(transportJson||'[]').map(({method,duration})=>({method,duration}))
 }))};
}

async function itinerary(db, bookId, user, body){
 // Keep notes outside the shared book payload. D1 returns private notes only to their author.
 await db.prepare(itineraryTable).run();
 if(body.action==='listItinerary'){
  const {results}=await db.prepare(`SELECT id, date, substr(time,1,5) AS time, substr(time,7) AS endTime, place,
   CASE WHEN private_note=2 THEN COALESCE(json_extract(note,'$.transport'),'[]') ELSE '[]' END AS transportJson,
   CASE WHEN private_note=2 THEN COALESCE(json_extract(note,'$.address'),'') ELSE '' END AS address,
   CASE WHEN private_note=2 THEN COALESCE(json_extract(note,'$.openingHours'),'') ELSE '' END AS openingHours,
   CASE private_note WHEN 0 THEN note WHEN 2 THEN json_extract(note,'$.shared') ELSE '' END AS sharedNote,
   CASE WHEN author=?1 THEN
    CASE private_note WHEN 1 THEN note WHEN 2 THEN json_extract(note,'$.personal') ELSE '' END
    ELSE '' END AS personalNote,
   author=?1 AS canEdit, CASE WHEN author=?1 THEN revision ELSE '' END AS revision, revision AS sharedRevision
   FROM book_itinerary WHERE book_id=?2
   ORDER BY date, book_itinerary.time='', book_itinerary.time, id`).bind(user,bookId).all();
  return {notesVersion:2,timeRangeVersion:1,placeDetailsVersion:1,transportVersion:1,items:results.map(({transportJson,...item})=>({...item,transport:JSON.parse(transportJson),canEdit:!!item.canEdit,
   // Old clients can still read a note, but cannot overwrite two-field records.
   note:item.sharedNote||item.personalNote,privateNote:!item.sharedNote&&!!item.personalNote
  }))};
 }

 const {id,revision}=body;
 if(!validId(id)||typeof revision!=='string'||(revision!==''&&!validId(revision)))fail('行程編號無效');
 if(body.action==='deleteItinerary'){
  const result=await db.prepare(`DELETE FROM book_itinerary
   WHERE book_id=? AND id=? AND author=? AND revision=?`).bind(bookId,id,user,revision).run();
  if(!result.meta.changes)fail('行程已變更或無權限，請重新載入',409);
  return {ok:true};
 }

 const {date,time,endTime='',privateNote}=body;
 const sharedOnly=body.sharedOnly===true;
 if(sharedOnly&&(!revision||!Object.hasOwn(body,'sharedNote')||Object.hasOwn(body,'personalNote')))
  fail('只能更新現有行程的共用內容');
 const place=typeof body.place==='string'?body.place.trim():'';
 const dualNotes=Object.hasOwn(body,'sharedNote')||Object.hasOwn(body,'personalNote');
 const hasPlaceDetails=Object.hasOwn(body,'address')||Object.hasOwn(body,'openingHours');
 const {address,openingHours}=body;
 if(hasPlaceDetails&&(!dualNotes||typeof address!=='string'||address.trim().length>240
  ||typeof openingHours!=='string'||openingHours.trim().length>400))fail('請確認地址與營業時間的格式及長度');
 const hasTransport=Object.hasOwn(body,'transport');
 let transport;
 if(hasTransport){
  const limits={method:240,duration:80,cost:100};
  if(!dualNotes||!Array.isArray(body.transport)||body.transport.length>2)fail('最多可填兩種交通方案');
  transport=body.transport.map(option=>{
   const fields=Object.entries(limits).map(([key,max])=>{
    const value=option?.[key];
    if(typeof value!=='string'||value.trim().length>max)fail('請確認交通方式、時間與金額');
    return [key,value.trim()];
   });
   return Object.fromEntries(fields);
  }).filter(option=>Object.values(option).some(Boolean));
 }
 let note,mode;
 if(dualNotes){
  const {sharedNote}=body;
  const personalNote=sharedOnly?'':body.personalNote;
  if(typeof sharedNote!=='string'||typeof personalNote!=='string'
   ||sharedNote.trim().length>1000||personalNote.trim().length>1000)fail('每格備註最多 1000 字');
  // Mode 2 stores the notes and optional place details in the existing column.
  note=JSON.stringify({shared:sharedNote.trim(),personal:personalNote.trim(),
   ...(hasPlaceDetails?{address:address.trim(),openingHours:openingHours.trim()}:{}),
   ...(hasTransport?{transport}:{})});
  mode=2;
 }else{
  if(typeof body.note!=='string'||body.note.trim().length>1000||typeof privateNote!=='boolean')fail('備註格式錯誤');
  note=body.note.trim();
  mode=Number(privateNote);
 }
 const clock=/^([01]\d|2[0-3]):[0-5]\d$/;
 if(typeof time!=='string'||(time!==''&&!clock.test(time)))fail('請確認開始時間');
 if(typeof endTime!=='string'||(endTime!==''&&(!clock.test(endTime)||!time||endTime<=time)))
  fail('結束時間須晚於同一天的開始時間');
 // Store a range in the existing time column; single times retain their original format.
 const storedTime=endTime?time+'/'+endTime:time;
 const parsed=typeof date==='string'?new Date(date+'T00:00:00Z'):null;
 if(!parsed||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==date
  ||!place||place.length>120)fail('請確認行程的日期、時間、地點與備註');
 const nextRevision=crypto.randomUUID();
 const values=[date,storedTime,place,note,mode,nextRevision];
 if(!revision){
  const result=await db.prepare(`INSERT OR IGNORE INTO book_itinerary
   (book_id,id,author,date,time,place,note,private_note,revision) VALUES(?,?,?,?,?,?,?,?,?)`)
   .bind(bookId,id,user,...values).run();
  if(result.meta.changes)return {ok:true};
  const prior=await db.prepare(`SELECT 1 AS same FROM book_itinerary WHERE book_id=? AND id=? AND author=?
   AND date=? AND time=? AND place=? AND note=? AND private_note=?`).bind(bookId,id,user,...values.slice(0,5)).first();
  if(prior)return {ok:true};
 }else{
  const noteExpression=sharedOnly?`json_set(?, '$.personal', CASE private_note
   WHEN 1 THEN note WHEN 2 THEN COALESCE(json_extract(note,'$.personal'),'') ELSE '' END)`:'?';
  const result=await db.prepare(`UPDATE book_itinerary SET date=?,time=?,place=?,note=${noteExpression},private_note=?,revision=?
   WHERE book_id=? AND id=?${sharedOnly?'':' AND author=?'} AND revision=? AND (private_note<>2 OR ?=2) AND (length(time)<=5 OR ?=1)
    AND CASE WHEN private_note=2 AND ?=0 THEN
      COALESCE(json_extract(note,'$.address'),'')='' AND COALESCE(json_extract(note,'$.openingHours'),'')=''
     ELSE 1 END
    AND CASE WHEN private_note=2 AND ?=0 THEN COALESCE(json_array_length(note,'$.transport'),0)=0 ELSE 1 END`)
   .bind(...values,bookId,id,...(sharedOnly?[]:[user]),revision,mode,Number(Object.hasOwn(body,'endTime')),Number(hasPlaceDetails),Number(hasTransport)).run();
  if(result.meta.changes)return {ok:true};
 }
 fail('行程已變更或無權限，請重新載入',409);
}
const noteMediaTable = 'CREATE TABLE IF NOT EXISTS book_media(book_id TEXT NOT NULL,kind TEXT NOT NULL,target_id TEXT NOT NULL,data TEXT NOT NULL,revision TEXT NOT NULL,PRIMARY KEY(book_id,kind,target_id))';
const validNotePhoto = image => typeof image === 'string' && image.length <= 240000 &&
 /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(image);

async function saveBook(db, old, group, version, separateNoteImages) {
 const prior = JSON.parse(old.data);
 if (old.version !== version) fail('帳本已更新，請同步後再試', 409);
 const statements = [];
 const priorNotes = new Map((prior.bookNotes || []).map(note => [note.id, note]));
 if (!separateNoteImages && [...priorNotes.values()].some(note => note.imageCount) &&
     JSON.stringify(prior.bookNotes) !== JSON.stringify(group.bookNotes)) {
  fail('請重新整理網站後再編輯記事', 409);
 }
 if (separateNoteImages) {
  const notes = group.bookNotes || [];
  if (!Array.isArray(notes)) fail('記事格式錯誤');
  const seen = new Set();
  group.bookNotes = notes.map(note => {
   if (!note || !validId(note.id) || seen.has(note.id)) fail('記事編號無效');
   seen.add(note.id);
   const previous = priorNotes.get(note.id);
   const {images, imageCount, ...entry} = note;
   if (images === undefined) {
    return previous?.imageCount ? {...entry, imageCount:previous.imageCount} : entry;
   }
   if (!Array.isArray(images) || images.length > 3 || images.some(image => !validNotePhoto(image))) {
    fail('記事最多可附 3 張壓縮後的 JPEG 圖片');
   }
   if (images.length) {
    statements.push(db.prepare(`INSERT OR REPLACE INTO book_media(book_id,kind,target_id,data,revision)
      SELECT id,'note',?,?,? FROM books WHERE id=? AND version=?`)
     .bind(note.id, JSON.stringify({images}), crypto.randomUUID(), group.id, version));
    return {...entry, imageCount:images.length};
   }
   return entry;
  });
  for (const [id, previous] of priorNotes) {
   if (!previous.imageCount || group.bookNotes.some(note => note.id === id && note.imageCount)) continue;
   statements.push(db.prepare(`DELETE FROM book_media WHERE book_id=? AND kind='note' AND target_id=?
     AND EXISTS (SELECT 1 FROM books WHERE id=? AND version=?)`).bind(group.id,id,group.id,version));
  }
 }
 validate(group);
 const update = db.prepare('UPDATE books SET version=version+1,data=? WHERE id=? AND version=?')
  .bind(JSON.stringify(group),group.id,version);
 if (!statements.length) return update.run();
 await db.prepare(noteMediaTable).run();
 const results = await db.batch([...statements, update]);
 return results.at(-1);
}
const sessionDay = 86400000;
const sessionIdle = 30 * sessionDay;
const sessionAbsolute = 90 * sessionDay;
const relayTable = 'CREATE TABLE IF NOT EXISTS home_login_relay (id TEXT PRIMARY KEY, code TEXT NOT NULL, expires INTEGER NOT NULL)';
const relayId = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
async function sessionHash(token) {
 const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
 return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
}
function payload(g){const {canDelete,owner,access,joinToken,...rest}=g;return rest}
export default {async fetch(req,env){const headers={'Access-Control-Allow-Origin':env.APP_ORIGIN,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin','Content-Type':'application/json','Cache-Control':'no-store'};const reply=(o,status=200)=>new Response(JSON.stringify(o),{status,headers});if(req.method==='OPTIONS')return new Response(null,{status:204,headers});if(req.method!=='POST')return reply({error:'Method not allowed'},405);try{if(req.headers.get('Origin')&&req.headers.get('Origin')!==env.APP_ORIGIN)fail('來源不允許',403);const raw=await req.text();if(raw.length>1250000)fail('資料過大',413);const b=JSON.parse(raw);if(raw.length>750000&&!(b.action==='save'&&b.separateNoteImages===true))fail('資料過大',413);if(['getGuestSections','getSharedNoteImages'].includes(b.action))return reply(await publicGuestSections(env.DB,b));
if(b.action==='getSharedItinerary')return reply(await publicItinerary(env.DB,b.token));
if(b.action==='readHomeLoginRelay'){
 if(!relayId(b.secret))fail('登入請求無效');
 await env.DB.prepare(relayTable).run();
 const row=await env.DB.prepare('SELECT code FROM home_login_relay WHERE id=? AND expires>?')
  .bind(await sessionHash(b.secret),Date.now()).first();
 return reply({code:row?.code||null});
}
const token=req.headers.get('Authorization')?.replace(/^Bearer /,'');if(!token||token.length>10000)fail('請登入 LINE',401);const db=env.DB, now=Date.now();
let v, session, hash;
if (/^SH1\.[a-f0-9]{64}$/.test(token)) {
 hash=await sessionHash(token);
 session=await db.prepare('SELECT * FROM home_sessions WHERE hash=? AND expires>?').bind(hash,now).first();
 if(!session)fail('分帳登入已過期，請重新登入',401);
 v=JSON.parse(session.profile);
 if(b.action==='endHomeSession'){
  await db.prepare('DELETE FROM home_sessions WHERE hash=?').bind(hash).run();
  return reply({ok:true});
 }
 const expires=Math.min(session.created+sessionAbsolute,now+sessionIdle);
 if(expires-session.expires>=sessionDay){
  await db.prepare('UPDATE home_sessions SET expires=MAX(expires,?) WHERE hash=?').bind(expires,hash).run();
 }
} else {
 const verification=await fetch('https://api.line.me/oauth2/v2.1/verify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({id_token:token,client_id:env.LINE_CHANNEL_ID})});v=await verification.json();if(!verification.ok||!v.sub)fail('LINE 登入已過期，請重新登入',401);
}
if(b.action==='publishHomeLoginRelay'){
 if(session||!relayId(b.relay)||typeof b.code!=='string'||b.code.length>14500||
    !/^SL1(?:\.[A-Za-z0-9_-]+){3}$/.test(b.code))fail('登入接續資料無效');
 await db.prepare(relayTable).run();
 await db.batch([
  db.prepare('DELETE FROM home_login_relay WHERE expires<=?').bind(now),
  db.prepare('INSERT OR IGNORE INTO home_login_relay(id,code,expires) VALUES(?,?,?)').bind(b.relay,b.code,now+600000)
 ]);
 return reply({ok:true});
}
if(b.action==='startHomeSession'){
 if(session)fail('請先完成 LINE 驗證',400);
 await db.prepare('CREATE TABLE IF NOT EXISTS home_sessions(hash TEXT PRIMARY KEY,profile TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL)').run();
 const raw='SH1.'+Array.from(crypto.getRandomValues(new Uint8Array(32)), byte=>byte.toString(16).padStart(2,'0')).join('');
 const profile={sub:v.sub,name:v.name,picture:v.picture};
 await db.batch([
  db.prepare('DELETE FROM home_sessions WHERE expires<=?').bind(now),
  db.prepare('INSERT INTO home_sessions(hash,profile,created,expires) VALUES(?,?,?,?)').bind(await sessionHash(raw),JSON.stringify(profile),now,now+sessionIdle)
 ]);
 return reply({session:raw,profile});
}
if(b.action==='getHomeSession'){
 if(!session)fail('請使用主畫面登入',400);
 return reply({profile:v});
}
const user=v.sub;
const output=r=>({...JSON.parse(r.data),version:r.version,cloud:true,canDelete:r.owner===user});const load=async id=>{if(!validId(id))fail('帳本編號無效');const r=await db.prepare('SELECT b.* FROM books b JOIN memberships m ON m.book_id=b.id WHERE b.id=? AND m.user_id=?').bind(id,user).first();if(!r)fail('無權存取帳本',403);return r};
if(['getItineraryShare','saveItineraryShare','revokeItineraryShare'].includes(b.action)){
 const book=await load(b.groupId);
 if(book.owner!==user||JSON.parse(book.data).deletedAt)fail('只有帳本建立者可以管理訪客連結',403);
 await db.prepare(itineraryShareTable).run();
 await db.prepare(guestSectionsTable).run();
 if(b.action==='getItineraryShare'){
  const share=await db.prepare(`SELECT s.token,s.date,COALESCE(c.phrases,0) AS phrases,COALESCE(c.notes,0) AS notes
   FROM itinerary_shares s LEFT JOIN itinerary_guest_sections c ON c.token=s.token WHERE s.book_id=?`).bind(book.id).first();
  return reply({share:share||null});
 }
 if(b.action==='revokeItineraryShare'){
  const revoked=await db.prepare('DELETE FROM itinerary_shares WHERE book_id=? RETURNING token').bind(book.id).first();
  if(revoked)await db.prepare('DELETE FROM itinerary_guest_sections WHERE token=?').bind(revoked.token).run();
  return reply({ok:true});
 }
 const date=b.date;
 if(typeof date!=='string'||(date!==''&&!/^\d{4}-\d{2}-\d{2}$/.test(date)))fail('請選擇有效日期');
 await db.prepare(itineraryTable).run();
 if(date&&!(await db.prepare('SELECT 1 FROM book_itinerary WHERE book_id=? AND date=? LIMIT 1').bind(book.id,date).first()))fail('這一天沒有行程');
 const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
 const share=await db.prepare(`INSERT INTO itinerary_shares(book_id,token,date) VALUES(?,?,?)
  ON CONFLICT(book_id) DO UPDATE SET date=excluded.date RETURNING token,date`).bind(book.id,token,date).first();
 if(typeof b.phrases==='boolean'&&typeof b.notes==='boolean'){
  await db.prepare(`INSERT INTO itinerary_guest_sections(token,phrases,notes)
   SELECT token,?,? FROM itinerary_shares WHERE token=?
   ON CONFLICT(token) DO UPDATE SET phrases=excluded.phrases,notes=excluded.notes`)
   .bind(Number(b.phrases),Number(b.notes),share.token).run();
 }
 return reply({share});
}
if(['listItinerary','saveItinerary','deleteItinerary'].includes(b.action)){
 const book=await load(b.groupId);
 if(JSON.parse(book.data).deletedAt)fail('帳本已刪除',403);
 return reply(await itinerary(db,book.id,user,b));
}
if(b.action==='capabilities')return reply({membershipVersion:3,mediaVersion:1,paymentVersion:2,noteImageVersion:1,notePhotoVersion:1});
if(['getExpenseImages','saveExpenseImages','getPayment','savePayment'].includes(b.action)){
 const r=await load(b.groupId),g=JSON.parse(r.data);if(g.deletedAt)fail('帳本已刪除',403);
 const payment=b.action.endsWith('Payment'),writing=b.action.startsWith('save');
 const target=payment?g.members.find(m=>m.id===b.memberId):g.expenses.find(e=>e.id===b.expenseId);
 if(!target)fail(payment?'成員不存在':'費用不存在',404);
 if(payment&&writing&&target.id!==user&&target.lineUserId!==user)fail('只能設定自己的收款資訊',403);
 const imageOK=x=>typeof x==='string'&&x.length<=220000&&/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(x);
 let data;
 if(writing){
  if(payment){
 if(!Array.isArray(b.accounts)||b.accounts.length>10)fail('最多可設定 10 組銀行帳號');
 const accounts=b.accounts.map(x=>{if(!x||typeof x.bankCode!=='string'||!/^\d{3}$/.test(x.bankCode)||typeof x.account!=='string'||!/^\d{5,20}$/.test(x.account)||typeof x.name!=='string'||x.name.length>40)fail('銀行碼須為 3 碼，帳號須為 5～20 位數字');return {name:x.name.trim(),bankCode:x.bankCode,account:x.account}});
 if(new Set(accounts.map(x=>x.bankCode+':'+x.account)).size!==accounts.length)fail('請勿重複新增相同帳號');
 data={accounts};
 }else{if(!Array.isArray(b.images)||b.images.length>3||b.images.some(x=>!imageOK(x)))fail('最多 3 張圖片，每張須為壓縮後的 JPEG');data={images:b.images};}
 }
 await db.prepare('CREATE TABLE IF NOT EXISTS book_media(book_id TEXT NOT NULL,kind TEXT NOT NULL,target_id TEXT NOT NULL,data TEXT NOT NULL,revision TEXT NOT NULL,PRIMARY KEY(book_id,kind,target_id))').run();
 const kind=payment?'payment':'expense',id=target.id;
 const old=await db.prepare('SELECT data,revision FROM book_media WHERE book_id=? AND kind=? AND target_id=?').bind(r.id,kind,id).first();
 if(!writing)return reply({...old?JSON.parse(old.data):payment?{link:'',qr:''}:{images:[]},revision:old?.revision||''});
 if((old?.revision||'')!==b.revision)fail('圖片或收款資訊已更新，請關閉後重新開啟',409);
 const revision=crypto.randomUUID();let result;
 if(old)result=await db.prepare('UPDATE book_media SET data=?,revision=? WHERE book_id=? AND kind=? AND target_id=? AND revision=?').bind(JSON.stringify(data),revision,r.id,kind,id,b.revision).run();
 else result=await db.prepare('INSERT OR IGNORE INTO book_media(book_id,kind,target_id,data,revision) VALUES(?,?,?,?,?)').bind(r.id,kind,id,JSON.stringify(data),revision).run();
 if(!result.meta.changes)fail('資料已更新，請重新開啟',409);
 return reply({ok:true,revision});
}
if (b.action === 'getNoteImages') {
 const book = await load(b.groupId);
 const group = JSON.parse(book.data);
 if (group.deletedAt) fail('帳本已刪除',403);
 const note = (group.bookNotes || []).find(note => note.id === b.noteId);
 if (!note) fail('記事不存在',404);
 if (!note.imageCount) return reply({images:note.images || []});
 const row = await db.prepare("SELECT data FROM book_media WHERE book_id=? AND kind='note' AND target_id=?")
  .bind(book.id,note.id).first();
 if (!row) fail('記事圖片暫時無法讀取',404);
 return reply(JSON.parse(row.data));
}
if(b.action==='list'){const r=await db.prepare('SELECT b.* FROM books b JOIN memberships m ON m.book_id=b.id WHERE m.user_id=? LIMIT 100').bind(user).all();return reply({groups:r.results.map(output)})}
if(b.action==='create'){const incoming=payload(b.group);incoming.members=incoming.members?.map(m=>({id:m.id,name:m.name}));const self={id:user,name:String(v.name||'LINE 成員').slice(0,40)};if(!incoming.expenses?.length&&!incoming.settlements?.length)incoming.members=[self];else if(!incoming.members?.some(m=>m.id===user))incoming.members=[...(incoming.members||[]),self];applyLineProfile(incoming.members.find(m=>m.id===user),v);validate(incoming);const g={...incoming,cloud:true,version:1};await db.batch([db.prepare('INSERT INTO books(id,owner,version,data) VALUES(?,?,1,?)').bind(g.id,user,JSON.stringify(g)),db.prepare('INSERT INTO memberships(book_id,user_id) VALUES(?,?)').bind(g.id,user)]);return reply({group:{...g,canDelete:true}})}
if(b.action==='save'){if(!b.group)fail('帳本格式錯誤');const old=await load(b.group.id),prior=JSON.parse(old.data);if(JSON.stringify(prior.members)!==JSON.stringify(b.group.members))fail('成員只能透過 LINE 邀請加入，請先同步帳本',403);if((prior.deletedAt||null)!==(b.group.deletedAt||null)&&old.owner!==user)fail('只有建立者可以刪除或還原',403);const g={...payload(b.group),cloud:true,version:old.version+1};const r=await saveBook(db,old,g,b.version,b.separateNoteImages===true);if(!r.meta.changes)fail('帳本已更新，請同步後再試',409);return reply({group:{...g,canDelete:old.owner===user}})}
if(b.action==='invite'){const r=await load(b.groupId);if(r.owner!==user||JSON.parse(r.data).deletedAt)fail('僅建立者可邀請成員',403);const token=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');await db.prepare('INSERT INTO invites(token,book_id) VALUES(?,?)').bind(token,r.id).run();return reply({invite:token})}
if(b.action==='revokeInvites'){const r=await load(b.groupId);if(r.owner!==user)fail('僅建立者可停用邀請',403);await db.prepare('UPDATE invites SET revoked=1 WHERE book_id=?').bind(r.id).run();return reply({ok:true})}
if(b.action==='addMember'){const r=await load(b.groupId);if(r.owner!==user)fail('只有建立者可以預設成員',403);const g=JSON.parse(r.data);if(g.deletedAt)fail('帳本已刪除');const name=typeof b.name==='string'?b.name.trim():'';if(!name||name.length>40||g.members.some(m=>m.name===name))fail('請輸入不重複的成員暱稱');g.members.push({id:crypto.randomUUID(),name});validate(g);const changed=await db.prepare('UPDATE books SET version=version+1,data=? WHERE id=? AND version=?').bind(JSON.stringify(g),r.id,r.version).run();if(!changed.meta.changes)fail('帳本已更新，請同步後重試',409);return reply({group:output(await load(r.id))})}
if(b.action==='join'||b.action==='previewInvite'){
 if(typeof b.invite!=='string'||!/^[a-f0-9]{64}$/.test(b.invite))fail('邀請無效');
 for(let attempt=0;attempt<5;attempt++){
 const r=await db.prepare('SELECT b.* FROM books b JOIN invites i ON i.book_id=b.id WHERE i.token=? AND i.revoked=0').bind(b.invite).first();
 if(!r||JSON.parse(r.data).deletedAt)fail('邀請已停用或帳本已刪除',403);
 const g=JSON.parse(r.data),existing=await db.prepare('SELECT 1 AS found FROM memberships WHERE book_id=? AND user_id=?').bind(r.id,user).first();
 const mine=g.members.find(m=>m.id===user||m.lineUserId===user);
 if(b.action==='previewInvite')return reply({name:g.name,alreadyJoined:!!existing,roles:g.members.filter(m=>!m.lineUserId&&!/^U[0-9a-f]{32}$/.test(m.id)&&m.id!==r.owner).map(m=>({id:m.id,name:m.name}))});
 if(existing&&mine){
  const before=JSON.stringify(mine);
  applyLineProfile(mine,v);
  if(JSON.stringify(mine)===before)return reply({group:output(r)});
 }else{
 if(b.memberId){const role=g.members.find(m=>m.id===b.memberId);if(!role||role.lineUserId||/^U[0-9a-f]{32}$/.test(role.id)||role.id===r.owner)fail('此角色已被認領，請重新開啟邀請',409);role.lineUserId=user}
 else if(g.members.some(m=>!m.lineUserId&&!/^U[0-9a-f]{32}$/.test(m.id)&&m.id!==r.owner))fail('請先選擇自己的角色');
 if(!g.members.some(m=>m.id===user||m.lineUserId===user)){if(g.members.length>=30)fail('帳本成員已達上限');g.members.push({id:user,name:String(v.name||'LINE 成員').slice(0,40)})}
 applyLineProfile(g.members.find(m=>m.id===user||m.lineUserId===user),v);
 }
 g.version=r.version+1;validate(g);
 const result=await db.batch([
 db.prepare('UPDATE books SET version=version+1,data=? WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM invites WHERE token=? AND book_id=? AND revoked=0)').bind(JSON.stringify(g),r.id,r.version,b.invite,r.id),
 db.prepare("INSERT OR IGNORE INTO memberships(book_id,user_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM books b,json_each(b.data,'$.members') m WHERE b.id=? AND (json_extract(m.value,'$.id')=? OR json_extract(m.value,'$.lineUserId')=?)) AND EXISTS(SELECT 1 FROM invites WHERE token=? AND book_id=? AND revoked=0)").bind(r.id,user,r.id,user,user,b.invite,r.id)
 ]);
 if(result[0].meta.changes){return reply({group:output(await load(r.id))})}
 }
 fail('帳本正在更新，請稍後再加入',409)
}fail('未知操作')
}catch(e){return reply({error:e.status?e.message:'操作失敗，請稍後再試'},e.status||500)}}};

