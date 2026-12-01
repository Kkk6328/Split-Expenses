'use strict';

async function loadGuestItinerary(){
 const status=document.getElementById('guestStatus');
 const output=document.getElementById('guestItinerary');
 const token=location.hash.slice(1);
 if(!/^[a-f0-9]{64}$/.test(token)){
  status.textContent='行程分享連結無效。';
  return;
 }
 try{
  const response=await fetch(window.APP_CONFIG.lineApiBase,{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({action:'getSharedItinerary',token})
  });
  const data=await response.json();
  if(!response.ok)throw Error(data.error==='未知操作'?'訪客分享尚待啟用。':data.error);
  const page=document.createDocumentFragment();
  let date,section;
  const element=(tag,text,className='')=>{
   const node=document.createElement(tag);
   node.textContent=text;
   node.className=className;
   return node;
  };
  for(const item of data.items){
   if(item.date!==date){
    date=item.date;
    section=element('section','','itinerary-day');
    section.append(element('h2',date));
    page.append(section);
   }
   const card=element('article','','itinerary-item');
   card.append(element('strong',[item.time,item.endTime].filter(Boolean).join('–')+' '+item.place));
   if(item.address)card.append(element('span',item.address,'itinerary-place-detail'));
   const map=element('a','NAVER 地圖 ↗');
   map.href='https://map.naver.com/p/search/'+encodeURIComponent(item.address||item.place);
   map.target='_blank';
   map.rel='noopener noreferrer';
   card.append(map);
   if(item.openingHours)card.append(element('span',item.openingHours,'itinerary-place-detail'));
   if(item.sharedNote)card.append(element('p',item.sharedNote,'itinerary-item-note'));
   for(const route of item.transport){
    card.append(element('span',[route.method,route.duration].filter(Boolean).join(' · '),'itinerary-place-detail'));
   }
   section.append(card);
  }
  output.replaceChildren(page);
  status.textContent=data.items.length?'':'這個分享範圍目前沒有行程。';
 }catch(error){
  output.replaceChildren();
  status.textContent=error.message||'無法載入行程，請重新整理。';
 }
}
loadGuestItinerary();
