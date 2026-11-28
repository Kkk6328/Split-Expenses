const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../app.js','utf8');const c={};vm.createContext(c);vm.runInContext(source.slice(source.indexOf('const isCarTransport='),source.indexOf('function itineraryPlaceNames')),c);
test('duration ranges, waiting and clock times',()=>{assert.equal(c.itineraryMinutes('30–31分鐘'),31);assert.equal(c.itineraryMinutes('84分鐘；含候車約94分鐘'),94);assert.equal(c.itineraryMinutes('18:10出發 19分'),19);assert.equal(c.itineraryMinutes('1小時20分鐘'),80);assert.equal(c.itineraryMinutes('14:15→16:25'),null)});
test('fares include tolls, never sum alternatives',()=>{assert.equal(c.itineraryWon('₩35,720／車＋通行費₩1,000'),36720);assert.equal(c.itineraryWon('步行₩0；地鐵₩1,550／人'),0);assert.equal(c.itineraryWon('依訂單'),null)});
test('one option per leg and mode, exclude optional and flights',()=>{const rows=[[{place:'飯店'},{place:'商場',transport:[{duration:'20分',cost:'₩1,550',method:'2號線'},{duration:'10分',cost:'₩6,000',method:'一般時段估價'}]},{place:'明洞（彈性備選）',transport:[{duration:'99分',cost:'₩9,999'}]},{place:'返台航班',transport:[{duration:'14:15→16:25',cost:'依訂單'}]}]];let t=c.itineraryTransportTotal(rows,'transit');assert.equal(t.minutes,20);assert.equal(t.cost,1550);assert.equal(t.missing,0);assert.equal(c.itineraryTransportTotal(rows,'car').cost,6000)});
test('missing data stays incomplete; days do not create cross-day legs',()=>{const t=c.itineraryTransportTotal([[{place:'飯店'},{place:'目的地'}],[{place:'飯店'}]],'car');assert.equal(t.count,1);assert.equal(t.missing,1);assert.match(c.itineraryTotalLabel(t,'car'),/待補/)});

test('known times and fares are counted independently',()=>{
 const totals=c.itineraryTransportTotal([[{place:'飯店'},
  {place:'市場',transport:[{method:'計程車',duration:'20分',cost:'待確認'}]},
  {place:'商場',transport:[{method:'計程車',duration:'待確認',cost:'₩8,000'}]}
 ]],'car');
 assert.equal(totals.minutes,20);
 assert.equal(totals.cost,8000);
 assert.equal(totals.missing,2);
});
