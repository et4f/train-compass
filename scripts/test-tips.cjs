const assert = require('node:assert/strict');
const project = require('../radar.js');
const {stationTips,matchingNotes} = project;
const pack = require('../data/app.json');
const entries = Object.entries(stationTips);
assert.equal(entries.length,100);
assert.equal(new Set(entries.map(([,v])=>v[3])).size,100);
for (const original of [pack,pack.previous].filter(Boolean)) {
  const data=project(original);
  for (const [code,[name,city,kind,text]] of entries) {
    assert.ok(['车站故事','地理冷知识','到站提醒'].includes(kind));
    assert.ok(text.length>=30 && text.length<=60,name);
    if (data.stations[code]) assert.deepEqual(data.stations[code],[name,city]);
    const forward={toCode:code,toSt:name}, reverse={fromCode:code,fromSt:name};
    assert.equal(matchingNotes([forward,forward],true,city).length,1);
    assert.equal(matchingNotes([reverse],false,city)[0].text,text);
    assert.deepEqual(matchingNotes([forward],false,city),[]);
    assert.deepEqual(matchingNotes([{...forward,toSt:name+'东'}],true,city),[]);
    assert.deepEqual(matchingNotes([{...forward,toCode:'wrong'}],true,city),[]);
    assert.deepEqual(matchingNotes([forward],true,'另一城市'),[]);
  }
}
console.log('通过百站图鉴、正反查、去重、改名和异地隔离');
