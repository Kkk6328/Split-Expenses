'use strict';

const guestStatus=document.getElementById('guestStatus');
const guestItinerary=document.getElementById('guestItinerary');
const guestElement=(tag,className='',value='')=>{
 const node=document.createElement(tag);
 node.className=className;
 node.textContent=value;
 return node;
};

function guestCard(item){
 const card=guestElement('article','itinerary-item'+(item.endTime?' has-time-range':''));
 const time=[item.time,item.endTime].filter(Boolean).join('–')||'未定時間';
 const map=guestElement('a','itinerary-map-actions','NAVER 地圖 ↗');
 map.href='https://map.naver.com/p/search/'+encodeURIComponent(item.address||item.place);
 map.target='_blank';
 map.rel='noopener noreferrer';
 card.append(guestElement('span','itinerary-clock',time),guestElement('strong','itinerary-item-name',item.place),map);
 if(item.address||item.openingHours||item.sharedNote){
  const details=guestElement('details','itinerary-item-details');
  details.append(guestElement('summary','',item.sharedNote?'地點詳情與備註':'地點詳情'));
  for(const [label,value] of [['地址',item.address],['營業時間',item.openingHours],['公開備註',item.sharedNote]]){
   if(!value)continue;
   const detail=guestElement('div','itinerary-place-detail');
   detail.append(guestElement('small','',label),document.createTextNode(value));
   details.append(detail);
  }
  card.append(details);
 }
 return card;
}

function guestRoute(item,previous,car){
 const isCar=route=>/計程車|計程|開車|自駕|機場接送|包車|搭車|taxi|uber/i.test(route.method);
 const options=item.transport||[];
 const route=options.find(option=>isCar(option)===car);
 if(!route)return null;
 const leg=guestElement('div','itinerary-leg');
 const wrapper=guestElement('div','itinerary-leg-content');
 const details=guestElement('details','itinerary-leg-details');
 const summary=guestElement('summary');
 const facts=guestElement('span','itinerary-leg-facts');
 facts.append(guestElement('strong','',route.duration||'交通時間待確認'));
 summary.append(facts,guestElement('span','itinerary-leg-toggle','路線'));
 const body=guestElement('div','itinerary-leg-body');
 body.append(guestElement('div','itinerary-leg-places',(previous?previous.place+' → ':'前往 ')+item.place));
 const method=route.method.split(/\bUber\b(?=[^\n]*[₩￦])|[₩￦]/i)[0].replace(/[\s；;，,：:]+$/u,'');
 if(method)body.append(guestElement('div','itinerary-leg-method',method));
 details.append(summary,body);
 wrapper.append(details);
 leg.append(guestElement('span','itinerary-leg-arrow','↓'),wrapper);
 return leg;
}

function renderGuestItinerary(items){
 const days=new Map();
 for(const item of items){
  if(!days.has(item.date))days.set(item.date,[]);
  days.get(item.date).push(item);
 }
 const dates=[...days.keys()];
 if(!dates.length)return;
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});
 let date=dates.includes(today)?today:dates[0],car=false;
 const dayPicker=guestElement('div','itinerary-days');
 dayPicker.setAttribute('role','group');
 dayPicker.setAttribute('aria-label','行程日期');
 const modePicker=guestElement('div','itinerary-transport-modes');
 modePicker.setAttribute('role','group');
 modePicker.setAttribute('aria-label','交通方式');
 const content=guestElement('div');
 const dayNumber=day=>1+Math.round((Date.parse(day)-Date.parse(dates[0]))/86400000);
 const button=(label,parent,onClick)=>{
  const node=guestElement('button','quiet',label);
  node.type='button';
  node.onclick=onClick;
  parent.append(node);
  return node;
 };
 const dayButtons=new Map(['',...dates].map(day=>{
  const node=button(day?'第 '+dayNumber(day)+' 天':'總覽',dayPicker,()=>{date=day;render()});
  if(day)node.append(guestElement('small','',day.slice(5).replace('-','/')));
  return [day,node];
 }));
 const transit=button('地鐵／步行',modePicker,()=>{car=false;render()});
 const driving=button('搭車',modePicker,()=>{car=true;render()});
 function render(){
  for(const [day,node] of dayButtons)node.setAttribute('aria-pressed',String(day===date));
  transit.setAttribute('aria-pressed',String(!car));
  driving.setAttribute('aria-pressed',String(car));
  const page=document.createDocumentFragment();
  for(const day of date?[date]:dates){
   const section=guestElement('section','itinerary-day');
   const heading=guestElement('h3','','第 '+dayNumber(day)+' 天');
   heading.append(guestElement('span','',day));
   const header=guestElement('div','itinerary-day-header');
   header.append(heading);
   section.append(header);
   const stops=[...days.get(day)];
   // Overnight stops explicitly marked as next-day still belong to their listed itinerary day.
   const overnight=stop=>/^0[0-5]:/.test(stop.time)&&/^(翌日|次日|隔日)/.test(stop.sharedNote||'');
   stops.sort((a,b)=>Number(overnight(a))-Number(overnight(b)));
   stops.forEach((item,index)=>{
    const route=guestRoute(item,stops[index-1],car);
    if(route)section.append(route);
    section.append(guestCard(item));
   });
   page.append(section);
  }
  content.replaceChildren(page);
 }
 guestItinerary.replaceChildren(dayPicker,modePicker,content);
 render();
}

async function loadGuestItinerary(){
 const token=location.hash.slice(1);
 if(!/^[a-f0-9]{64}$/.test(token)){
  guestStatus.textContent='行程分享連結無效。';
  return;
 }
 try{
  const response=await fetch(window.APP_CONFIG.lineApiBase,{
   method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({action:'getSharedItinerary',token})
  });
  const data=await response.json();
  if(!response.ok)throw Error(data.error);
  renderGuestItinerary(data.items);
  guestStatus.hidden=Boolean(data.items.length);
  guestStatus.textContent='這個分享範圍目前沒有行程。';
 }catch(error){
  guestStatus.textContent=error.message||'無法載入行程，請重新整理。';
 }
}

loadGuestItinerary();
